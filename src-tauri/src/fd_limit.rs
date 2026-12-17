//! The process's open-file limit. macOS gives a Dock-launched app 256; each proxied connection
//! costs two handles and each terminal three, so a dozen agents used them all. Then every name
//! lookup failed ("nodename nor servname provided") and every `CONNECT` was a 502.

/// macOS's `OPEN_MAX`: about 5,000 proxied connections. Terminals inherit it.
pub const TARGET: libc::rlim_t = 10_240;

/// The soft limit to ask for: [`TARGET`], within the hard limit, never below what we have.
fn wanted(soft: libc::rlim_t, hard: libc::rlim_t) -> libc::rlim_t {
    soft.max(TARGET.min(hard))
}

/// Raise the soft limit to [`TARGET`]; returns the limit now in force. Call before anything
/// opens handles or spawns children.
pub fn raise() -> std::io::Result<libc::rlim_t> {
    let mut lim = libc::rlimit {
        rlim_cur: 0,
        rlim_max: 0,
    };
    // SAFETY: both calls only read or write the local `lim`.
    if unsafe { libc::getrlimit(libc::RLIMIT_NOFILE, &mut lim) } != 0 {
        return Err(std::io::Error::last_os_error());
    }
    let want = wanted(lim.rlim_cur, lim.rlim_max);
    if want != lim.rlim_cur {
        lim.rlim_cur = want;
        // SAFETY: as above.
        if unsafe { libc::setrlimit(libc::RLIMIT_NOFILE, &lim) } != 0 {
            return Err(std::io::Error::last_os_error());
        }
    }
    Ok(want)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_dock_limit_is_raised_and_a_higher_one_is_kept() {
        assert_eq!(wanted(256, libc::RLIM_INFINITY), TARGET);
        assert_eq!(wanted(1_048_576, libc::RLIM_INFINITY), 1_048_576);
        assert_eq!(wanted(256, 4_096), 4_096, "never above the hard limit");
    }
}
