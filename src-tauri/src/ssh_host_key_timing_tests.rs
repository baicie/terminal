// How long does `ssh_host_key_probe` actually take against a real sshd?
//
// ## The measurement this exists for
//
// The GUI recorded `Checking SSH host key` for **8 001 ms** on every connect, against a
// daemon whose banner arrives in ~20 ms. The constant `SSH_HOST_KEY_PROBE_TIMEOUT` is
// exactly 8 s, which makes "it waits out its own timeout" and "it does real work for
// 8 s" indistinguishable from the outside.
//
// The frontend's whole connection budget is 10 s, so the difference matters: a probe
// that consumes 8 s of it leaves nothing for the session that follows, and the user
// sees "the connection deadline passed before the host key could be checked".
//
// ## Why it is `#[ignore]`d
//
// It needs a real sshd. `scripts/verify-install/host-key-probe-timing.mjs` starts one
// and sets `SFTP_E2E_PORT`, the same variable the SFTP command suite already uses.
//
//     node scripts/verify-install/host-key-probe-timing.mjs

use std::time::{Duration, Instant};

/// The fixture's port, when one was started for this run.
fn fixture_port() -> Option<u16> {
    std::env::var("SFTP_E2E_PORT").ok()?.parse::<u16>().ok()
}

#[tokio::test]
#[ignore = "needs a real sshd; run scripts/verify-install/host-key-probe-timing.mjs"]
async fn probe_against_a_real_server_is_fast() {
    let Some(port) = fixture_port() else {
        eprintln!("SFTP_E2E_PORT is unset; start the fixture first");
        return;
    };

    /*
     * Warmed once before measuring.
     *
     * The first probe of a process pays for cold key-exchange tables and the
     * `getaddrinfo` path. Measuring that together with the steady state is how "the
     * first connect is slower" becomes "every connect is slow" in a report.
     */
    let _ = crate::ssh_host_key::ssh_host_key_probe("127.0.0.1".to_string(), port, None).await;

    let mut samples = Vec::new();
    for _ in 0..3 {
        let started = Instant::now();
        let result =
            crate::ssh_host_key::ssh_host_key_probe("127.0.0.1".to_string(), port, None).await;
        let elapsed = started.elapsed();
        assert!(
            result.is_ok(),
            "the probe must reach the fixture: {result:?}"
        );
        samples.push(elapsed);
    }
    samples.sort();
    let median = samples[samples.len() / 2];
    eprintln!("probe samples (no explicit timeout): {samples:?}; median {median:?}");

    /*
     * ## The same call with the timeout the product actually passes
     *
     * The GUI measures the gate as `Checking SSH host key` for 8 000 ms every time,
     * while the call above finishes in ~17 ms. The one difference between the two is
     * the `timeoutMs` argument: the frontend passes the remainder of its own 10 s
     * budget, which is ~8 000 ms on a fresh connect.
     *
     * `bounded_probe_timeout` feeds that value into **both** `inactivity_timeout` and
     * the deadline, so if a phase waits on the session's inactivity timer rather than
     * completing, the call takes exactly as long as the timeout it was given — which is
     * the shape the GUI shows. This second series distinguishes that from "the call is
     * slow for some other reason".
     */
    let mut explicit = Vec::new();
    for _ in 0..3 {
        let started = Instant::now();
        let result =
            crate::ssh_host_key::ssh_host_key_probe("127.0.0.1".to_string(), port, Some(8_000))
                .await;
        let elapsed = started.elapsed();
        assert!(
            result.is_ok(),
            "the probe must reach the fixture: {result:?}"
        );
        explicit.push(elapsed);
    }
    explicit.sort();
    let explicit_median = explicit[explicit.len() / 2];
    eprintln!("probe samples (timeout_ms = 8000): {explicit:?}; median {explicit_median:?}");

    assert!(
        explicit_median < Duration::from_secs(1),
        "with an 8 s timeout the probe took {explicit_median:?}. That is the GUI's 8 000 ms \
         reproduced at the Rust layer: a phase is waiting for the inactivity timer instead of \
         finishing. `bounded_probe_timeout` feeds the caller's timeout into both \
         `inactivity_timeout` and the deadline, so the sleep is exactly as long as the \
         argument."
    );

    /*
     * ## The bound, and why it is one second
     *
     * A loopback probe that completes its key exchange in ~20 ms has no business taking
     * more than a second unless a phase is waiting for something. One second is far
     * above any plausible steady-state cost on a loaded machine and far below the 8 s
     * the GUI measured, so a regression to "it waits out the timeout" fails here
     * instead of only in a GUI run.
     */
    assert!(
        median < Duration::from_secs(1),
        "a loopback host-key probe took {median:?}; a phase is waiting rather than working \
         (samples {samples:?})"
    );
}

/*
 * ## Why there is no per-phase test
 *
 * The phases live inside `ssh_host_key_probe` and the handler that captures the key is
 * private to the module. Splitting them would mean either exporting internals for a
 * test or copying the body here, and a copy measures the copy.
 *
 * The whole-call number is enough to decide what to do next: at ~20 ms the probe is
 * fine and the GUI's 8 s is something else; at ~8 s the probe is waiting, and the
 * fix belongs in the probe (stop waiting on a server that has already presented its
 * key) rather than in the timeout.
 */
