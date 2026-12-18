//! Connecting to a server by name: all its addresses tried side by side, the first to answer
//! kept (Happy Eyeballs, RFC 8305). Tried one after the other, an address that never answers
//! (IPv6 handed out by a network that doesn't carry it, a firewall dropping it) held up the
//! rest until the caller's time limit, so a server that answered at once over IPv4 was never
//! reached. Every connection the core makes goes through here; SMTP's goes through lettre's
//! own, which tries the next address after its time limit (`smtp::TIMEOUT`).

use std::future::Future;
use std::io;
use std::net::SocketAddr;
use std::time::Duration;

use futures::stream::{FuturesUnordered, StreamExt};
use tokio::net::TcpStream;

/// How long an attempt has before the next address is tried as well (RFC 8305's suggestion).
const STAGGER: Duration = Duration::from_millis(250);

/// A connection to `host`:`port`, through whichever of its addresses answers first.
pub async fn connect(host: &str, port: u16) -> io::Result<TcpStream> {
    let addrs = lookup(host, port).await?;
    connect_any(host, &addrs).await
}

/// `host`'s addresses for `port`, as the system's resolver orders them.
pub async fn lookup(host: &str, port: u16) -> io::Result<Vec<SocketAddr>> {
    let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host, port))
        .await
        .map_err(|e| io::Error::new(e.kind(), format!("couldn't look up {host}: {e}")))?
        .collect();
    if addrs.is_empty() {
        return Err(io::Error::new(io::ErrorKind::NotFound, format!("{host} has no addresses")));
    }
    Ok(addrs)
}

/// A connection to one of `addrs` (`host`'s, for the error), the first to answer.
pub async fn connect_any(host: &str, addrs: &[SocketAddr]) -> io::Result<TcpStream> {
    race(&interleave(addrs), STAGGER, TcpStream::connect).await.map_err(|errors| failed(host, &errors))
}

/// The addresses with their families taking turns, the resolver's first family first, so the
/// second attempt is over the other family.
fn interleave(addrs: &[SocketAddr]) -> Vec<SocketAddr> {
    let Some(first) = addrs.first() else { return Vec::new() };
    let (mut same, mut other): (Vec<SocketAddr>, Vec<SocketAddr>) = addrs.iter().partition(|a| a.is_ipv6() == first.is_ipv6());
    same.reverse();
    other.reverse();
    let mut out = Vec::with_capacity(addrs.len());
    while !same.is_empty() || !other.is_empty() {
        out.extend(same.pop());
        out.extend(other.pop());
    }
    out
}

/// `connect` to each of `addrs` in turn, the next started `stagger` after the one before or at
/// once when one fails, all of them going on together; the first connection made, or every
/// address's error.
async fn race<T, F, Fut>(addrs: &[SocketAddr], stagger: Duration, connect: F) -> Result<T, Vec<(SocketAddr, io::Error)>>
where
    F: Fn(SocketAddr) -> Fut,
    Fut: Future<Output = io::Result<T>>,
{
    let attempt = |addr: SocketAddr| {
        let pending = connect(addr);
        async move { (addr, pending.await) }
    };
    let mut trying = FuturesUnordered::new();
    let mut next = 0;
    let mut errors = Vec::new();
    loop {
        if trying.is_empty() {
            let Some(&addr) = addrs.get(next) else { return Err(errors) };
            trying.push(attempt(addr));
            next += 1;
        }
        tokio::select! {
            Some((addr, result)) = trying.next() => match result {
                Ok(conn) => return Ok(conn),
                Err(e) => {
                    errors.push((addr, e));
                    // The next starts now, not a stagger later, even while others are pending.
                    if let Some(&addr) = addrs.get(next) {
                        trying.push(attempt(addr));
                        next += 1;
                    }
                }
            },
            _ = tokio::time::sleep(stagger), if next < addrs.len() => {
                trying.push(attempt(addrs[next]));
                next += 1;
            }
        }
    }
}

/// Every address's error, and what usually causes it.
fn failed(host: &str, errors: &[(SocketAddr, io::Error)]) -> io::Error {
    let each: Vec<String> = errors.iter().map(|(a, e)| format!("{} ({e})", a.ip())).collect();
    io::Error::new(
        errors.first().map_or(io::ErrorKind::Other, |(_, e)| e.kind()),
        format!(
            "couldn't connect to {host} at {}: no connection to the internet, a firewall or proxy in the way, \
             or a network that hands out addresses it doesn't carry (IPv6 without a working route)",
            each.join(", ")
        ),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    fn a(s: &str) -> SocketAddr {
        s.parse().unwrap()
    }

    #[test]
    fn families_take_turns_the_first_one_first() {
        let v6 = [a("[2001:db8::1]:443"), a("[2001:db8::2]:443")];
        let v4 = [a("192.0.2.1:443"), a("192.0.2.2:443"), a("192.0.2.3:443")];
        assert_eq!(interleave(&[v6[0], v6[1], v4[0], v4[1], v4[2]]), [v6[0], v4[0], v6[1], v4[1], v4[2]]);
        assert_eq!(interleave(&[v4[0], v6[0], v4[1]]), [v4[0], v6[0], v4[1]]);
        assert_eq!(interleave(&[v4[0], v4[1]]), [v4[0], v4[1]]);
        assert!(interleave(&[]).is_empty());
    }

    /// The case that hung: the first address (IPv6) never answers, the second does at once.
    #[tokio::test]
    async fn an_address_that_never_answers_doesnt_hold_up_the_next() {
        let silent = a("[2001:db8::1]:443");
        let answers = a("192.0.2.1:443");
        let started = Instant::now();
        let got = tokio::time::timeout(
            Duration::from_secs(5),
            race(&[silent, answers], Duration::from_millis(50), |addr| async move {
                if addr == silent {
                    std::future::pending::<io::Result<SocketAddr>>().await
                } else {
                    Ok(addr)
                }
            }),
        )
        .await
        .expect("held up by the address that never answers");
        assert_eq!(got.unwrap(), answers);
        assert!(started.elapsed() < Duration::from_secs(1));
    }

    #[tokio::test]
    async fn a_failure_moves_on_at_once_and_every_error_is_kept() {
        let addrs = [a("[2001:db8::1]:443"), a("192.0.2.1:443"), a("192.0.2.2:443")];
        let refused = |addr: SocketAddr| async move { Err::<(), _>(io::Error::new(io::ErrorKind::ConnectionRefused, format!("refused {addr}"))) };
        let started = Instant::now();
        // A long stagger: only moving on at a failure finishes this quickly.
        let errors = race(&addrs, Duration::from_secs(30), refused).await.unwrap_err();
        assert!(started.elapsed() < Duration::from_secs(1));
        assert_eq!(errors.iter().map(|(a, _)| *a).collect::<Vec<_>>(), addrs);
        let e = failed("imap.example.com", &errors);
        assert_eq!(e.kind(), io::ErrorKind::ConnectionRefused);
        let text = e.to_string();
        for want in ["imap.example.com", "2001:db8::1", "192.0.2.2", "IPv6", "firewall"] {
            assert!(text.contains(want), "{want} in {text}");
        }
    }

    /// A failure while another attempt is still pending starts the next at once too.
    #[tokio::test]
    async fn a_failure_moves_on_at_once_while_another_is_pending() {
        let silent = a("[2001:db8::1]:443");
        let refused = a("192.0.2.1:443");
        let answers = a("[2001:db8::2]:443");
        let started = Instant::now();
        let got = race(&[silent, refused, answers], Duration::from_millis(500), |addr| async move {
            if addr == silent {
                std::future::pending::<io::Result<SocketAddr>>().await
            } else if addr == refused {
                Err(io::Error::new(io::ErrorKind::ConnectionRefused, "refused"))
            } else {
                Ok(addr)
            }
        })
        .await;
        assert_eq!(got.unwrap(), answers);
        // One stagger (500 ms) to start the second; waiting another for the third would be 1 s.
        let took = started.elapsed();
        assert!(took < Duration::from_millis(750), "took {took:?}");
    }

    #[tokio::test]
    async fn the_first_to_answer_wins_and_the_slower_is_dropped() {
        let slow = a("[2001:db8::1]:443");
        let fast = a("192.0.2.1:443");
        let got = race(&[slow, fast], Duration::from_millis(10), |addr| async move {
            tokio::time::sleep(if addr == slow { Duration::from_secs(10) } else { Duration::from_millis(20) }).await;
            Ok(addr)
        })
        .await;
        assert_eq!(got.unwrap(), fast);
    }
}
