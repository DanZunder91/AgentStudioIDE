//! The 2026-12-16 outage: a Dock-launched macOS app may open 256 files, a dozen agents' proxied
//! connections used them all, and every later request failed with a 502. One test in its own
//! binary, because it lowers the limit of the whole process.

#![cfg(unix)]

use std::sync::Arc;
use std::time::Duration;

use agent_studio_scaffold_lib::fd_limit;
use agent_studio_scaffold_lib::netcap::{FlowSink, FlowSummary, Netcap, NetcapConfig};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

/// What launchd gives an app opened from the Dock (`launchctl limit maxfiles`).
const DOCK_LIMIT: libc::rlim_t = 256;
/// Each tunnel is four sockets here: the client's, the proxy's two, and the upstream's.
const TUNNELS: usize = 150;

struct NullSink;
impl FlowSink for NullSink {
    fn emit(&self, _: &[FlowSummary]) {}
}

fn lower_to_the_dock_limit() {
    let mut lim = libc::rlimit {
        rlim_cur: 0,
        rlim_max: 0,
    };
    // SAFETY: both calls only read or write the local `lim`.
    unsafe {
        assert_eq!(libc::getrlimit(libc::RLIMIT_NOFILE, &mut lim), 0);
        lim.rlim_cur = DOCK_LIMIT;
        assert_eq!(libc::setrlimit(libc::RLIMIT_NOFILE, &lim), 0);
    }
}

/// `CONNECT` through the proxy and echo one byte; the open tunnel, or what went wrong.
async fn tunnel(proxy: u16, upstream: u16) -> Result<TcpStream, String> {
    let mut s = TcpStream::connect(("127.0.0.1", proxy))
        .await
        .map_err(|e| format!("dial the proxy: {e}"))?;
    let head = format!("CONNECT localhost:{upstream} HTTP/1.1\r\nHost: localhost\r\n\r\n");
    s.write_all(head.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; 1024];
    let n = s.read(&mut buf).await.map_err(|e| e.to_string())?;
    let answer = String::from_utf8_lossy(&buf[..n]).into_owned();
    if !answer.starts_with("HTTP/1.1 200") {
        return Err(answer);
    }
    s.write_all(b"x").await.map_err(|e| e.to_string())?;
    s.read_exact(&mut buf[..1])
        .await
        .map_err(|e| e.to_string())?;
    Ok(s)
}

#[tokio::test]
async fn more_agents_than_the_dock_limit_allows_keep_their_connections() {
    lower_to_the_dock_limit();
    let now = fd_limit::raise().expect("the limit can be raised");
    assert!(now > DOCK_LIMIT, "still {now}");

    let nc = Netcap::start(
        NetcapConfig {
            dir: None,
            trust_anchors: Some(Vec::new()),
            user_env: Vec::new(),
            preferred_port: None,
        },
        Arc::new(NullSink),
    )
    .expect("proxy starts");
    let echo = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let upstream = echo.local_addr().unwrap().port();
    tokio::spawn(async move {
        while let Ok((mut s, _)) = echo.accept().await {
            tokio::spawn(async move {
                let (mut r, mut w) = s.split();
                let _ = tokio::io::copy(&mut r, &mut w).await;
            });
        }
    });

    let mut open = Vec::new();
    for i in 0..TUNNELS {
        let t = tokio::time::timeout(Duration::from_secs(20), tunnel(nc.port(), upstream)).await;
        match t {
            Ok(Ok(s)) => open.push(s),
            Ok(Err(e)) => panic!("tunnel {i} of {TUNNELS}: {e}"),
            Err(_) => panic!("tunnel {i} of {TUNNELS}: no answer in 20 s"),
        }
    }
    assert_eq!(open.len(), TUNNELS);
}
