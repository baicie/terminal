// The fixture's sshd must not penalise the machine it runs on.
//
// ## The defect this pins
//
// Measured with the daemon at `DEBUG3`, on a stock `sshd_config`:
//
//     debug1: srclimit_penalise: active penalty for ipv4 127.0.0.1/32
//             already exists, 19 seconds remaining
//     drop connection #0 from [127.0.0.1]:54608 on [127.0.0.1]:54599
//             penalty: connections without attempting authentication
//
// OpenSSH 9.8+ penalises a **source address** when a connection ends without
// authenticating. A host-key probe is exactly that: it completes the key exchange,
// reads the public key, and disconnects. So every probe the app performs penalises
// 127.0.0.1 for the whole machine, and the next real connection — same loopback
// address — is refused before it starts.
//
// Measured end to end: three `ssh-keyscan` runs were enough to wedge the daemon for
// roughly thirty seconds. `rc-task05` recorded the result as "the probe timed out
// before its deadline", which reads like a product defect and is not one.
//
// The line that turns this off is easy to lose in a refactor and impossible to notice
// from a passing suite — the suite is what fails. Hence a test on the generated text.

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { sshdConfig } from './seed-sftp-host.mjs'

const PATHS = {
  hostKey: '/tmp/x/host_key',
  pidFile: '/tmp/x/sshd.pid',
  authorizedKeys: '/tmp/x/authorized_keys',
}

const config = (overrides = {}) =>
  sshdConfig({ port: 2222, paths: PATHS, username: 'someone', sftpStart: null, ...overrides })

describe('the fixture sshd configuration', () => {
  it('disables per-source penalties', async () => {
    /*
     * Both halves are asserted: the directive must be **present** (so an sshd that
     * defaults it on is overridden) and it must say `no`. A line that merely mentions
     * the keyword would pass a `includes('PerSourcePenalties')` check while leaving the
     * default in force.
     */
    const text = await config()
    const line = text.split('\n').find(entry => entry.startsWith('PerSourcePenalties'))
    assert.ok(line, 'PerSourcePenalties must be stated explicitly, not left to the default')
    assert.match(line, /\bno\b/i)
  })

  it('omits the directive on a platform whose sshd rejects it', async () => {
    /*
     * Windows' OpenSSH does not know `PerSourcePenalties`, and an unknown directive is
     * fatal rather than ignored:
     *
     *     sshd_config: line 14: Bad configuration option: PerSourcePenalties
     *     sshd_config: terminating, 1 bad configuration options
     *
     * Measured on `windows-latest`: the daemon exited on its own config, the harness
     * reported "no SSH fixture", and every spec that needs a seeded host failed with an
     * empty host list. The guard is therefore asserted from both sides — present where
     * it is needed, absent where it breaks the daemon.
     */
    const text = await config({ platform: 'win32' })
    assert.doesNotMatch(
      text,
      /^PerSourcePenalties/m,
      'Windows sshd refuses to start with this directive; it must not be emitted there',
    )
  })

  it('raises the pre-auth connection budget above the stock value', async () => {
    /*
     * The suite makes a probe connection per host per attempt. The stock
     * `MaxStartups 10:30:100` is reachable within one run once a few pre-auth children
     * are still in their grace period, and the daemon then refuses its own test.
     */
    const text = await config()
    const line = text.split('\n').find(entry => entry.startsWith('MaxStartups'))
    assert.ok(line, 'MaxStartups must be stated explicitly')
    const [start, , full] = line.replace('MaxStartups', '').trim().split(':').map(Number)
    assert.ok(start >= 100, `the unthrottled budget should be generous, got ${start}`)
    assert.ok(full >= 200, `the hard limit should be generous, got ${full}`)
  })

  it('still refuses password authentication', async () => {
    /*
     * The two lines above make the daemon more permissive on *connection slots*. This
     * one guards against reading that as "less locked down overall": the daemon
     * authorises one public key and nothing else, which is what makes it safe to run as
     * the developer's own account.
     */
    const text = await config()
    assert.match(text, /^PasswordAuthentication no$/m)
    assert.match(text, /^KbdInteractiveAuthentication no$/m)
    assert.match(text, /^PubkeyAuthentication yes$/m)
  })

  it('allows password authentication only when the caller asks for it', async () => {
    // The password-auth fixture exists for one case: proving a refused credential is
    // not retried. It must stay off unless that case opts in.
    const optedIn = await config({ allowPassword: true })
    assert.match(optedIn, /^PasswordAuthentication yes$/m)
    assert.match(optedIn, /^KbdInteractiveAuthentication no$/m)
  })

  it('leaves the port and host key as given', async () => {
    // A sanity check on the generator itself: the values the caller passes must be the
    // ones in the file, or every other assertion here is about the wrong server.
    const text = await config()
    assert.match(text, /^Port 2222$/m)
    assert.match(text, /^HostKey \/tmp\/x\/host_key$/m)
    assert.match(text, /^ListenAddress 127\.0\.0\.1$/m)
  })
})
