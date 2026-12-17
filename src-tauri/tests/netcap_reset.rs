//! Settings ▸ Reset network connections: every connection through the proxy is dropped, its row
//! ends, and the next request dials afresh. Hermetic: loopback only.

use std::sync::Arc;
use std::time::Duration;

use agent_studio_scaffold_lib::netcap::{FlowSink, FlowState, FlowSummary, Netcap, NetcapConfig};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc;

const SOON: Duration = Duration::from_secs(10);

struct NullSink;
impl FlowSink for NullSink {
    fn emit(&self, _: &[FlowSummary]) {}
}

fn proxy() -> Netcap {
    Netcap::start(
        NetcapConfig {
            dir: None,
            trust_anchors: Some(Vec::new()),
            user_env: Vec::new(),
            preferred_port: None,
        },
        Arc::new(NullSink),
    )
    .expect("proxy starts")
}

/// An upstream handing each accepted socket to the test.
async fn upstream() -> (u16, mpsc::UnboundedReceiver<TcpStream>) {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = l.local_addr().unwrap().port();
    let (tx, rx) = mpsc::unbounded_channel();
    tokio::spawn(async move {
        while let Ok((s, _)) = l.accept().await {
            if tx.send(s).is_err() {
                return;
            }
        }
    });
    (port, rx)
}

async fn soon<T>(what: &str, f: impl std::future::Future<Output = T>) -> T {
    tokio::time::timeout(SOON, f)
        .await
        .unwrap_or_else(|_| panic!("{what}: nothing in {SOON:?}"))
}

async fn read_some(s: &mut TcpStream, what: &str) -> String {
    let mut buf = vec![0u8; 4096];
    let n = soon(what, s.read(&mut buf)).await.unwrap();
    String::from_utf8_lossy(&buf[..n]).into_owned()
}

/// EOF or a reset: either way the far side is gone.
async fn assert_closed(s: &mut TcpStream, what: &str) {
    let mut buf = [0u8; 64];
    match soon(what, s.read(&mut buf)).await {
        Ok(0) | Err(_) => {}
        Ok(n) => panic!("{what}: {n} bytes instead of a close"),
    }
}

async fn open_tunnel(nc: &Netcap, up: u16) -> TcpStream {
    let mut s = TcpStream::connect(("127.0.0.1", nc.port())).await.unwrap();
    s.write_all(format!("CONNECT 127.0.0.1:{up} HTTP/1.1\r\nHost: x\r\n\r\n").as_bytes())
        .await
        .unwrap();
    let head = read_some(&mut s, "the CONNECT answer").await;
    assert!(head.starts_with("HTTP/1.1 200"), "{head}");
    s
}

async fn send_get(nc: &Netcap, up: u16, path: &str) -> TcpStream {
    let mut s = TcpStream::connect(("127.0.0.1", nc.port())).await.unwrap();
    s.write_all(format!("GET http://127.0.0.1:{up}{path} HTTP/1.1\r\nHost: x\r\n\r\n").as_bytes())
        .await
        .unwrap();
    s
}

async fn row(nc: &Netcap, what: &str, pred: impl Fn(&FlowSummary) -> bool) -> FlowSummary {
    soon(what, async {
        loop {
            if let Some(f) = nc.snapshot().into_iter().find(|f| pred(f)) {
                return f;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
}

#[tokio::test]
async fn a_reset_drops_tunnels_waiting_requests_and_idle_connections_then_serves_again() {
    let nc = proxy();
    let (up, mut accepted) = upstream().await;

    // A tunnel with traffic both ways.
    let mut tunnel = open_tunnel(&nc, up).await;
    let mut tunnel_up = soon("tunnel upstream", accepted.recv()).await.unwrap();
    tunnel.write_all(b"ping").await.unwrap();
    assert_eq!(read_some(&mut tunnel_up, "ping").await, "ping");

    // A request whose server never answers: an agent stuck after a sleep.
    let mut stuck = send_get(&nc, up, "/stuck").await;
    let mut stuck_up = soon("stuck upstream", accepted.recv()).await.unwrap();
    assert!(read_some(&mut stuck_up, "request")
        .await
        .starts_with("GET /stuck"));

    // A finished request whose upstream connection waits in the pool, its client gone.
    let mut done = send_get(&nc, up, "/done").await;
    let mut idle_up = soon("idle upstream", accepted.recv()).await.unwrap();
    read_some(&mut idle_up, "request").await;
    idle_up
        .write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok")
        .await
        .unwrap();
    assert!(read_some(&mut done, "answer").await.contains("200 OK"));
    row(&nc, "/done finished", |f| {
        f.path == "/done" && f.state == FlowState::Done
    })
    .await;

    assert_eq!(nc.reset_connections(), 3);

    assert_closed(&mut tunnel, "the tunnel's client").await;
    assert_closed(&mut tunnel_up, "the tunnel's server").await;
    assert_closed(&mut stuck, "the stuck client").await;
    assert_closed(&mut stuck_up, "the stuck server").await;
    assert_closed(&mut done, "the idle client").await;
    assert_closed(&mut idle_up, "the pooled server").await;

    for path in ["", "/stuck"] {
        let f = row(&nc, "the row ended", |f| {
            f.path == path && f.state != FlowState::Pending
        })
        .await;
        assert_eq!(f.state, FlowState::Error, "{path:?}");
        assert_eq!(
            f.error.as_deref(),
            Some("connection closed before it finished"),
            "{path:?}"
        );
    }

    // The proxy still serves, on new connections, and counts only those.
    let mut again = open_tunnel(&nc, up).await;
    let mut again_up = soon("new upstream", accepted.recv()).await.unwrap();
    again.write_all(b"back").await.unwrap();
    assert_eq!(read_some(&mut again_up, "back").await, "back");
    assert_eq!(nc.reset_connections(), 1);
}

#[tokio::test]
async fn a_reset_with_nothing_open_closes_nothing() {
    assert_eq!(proxy().reset_connections(), 0);
}
