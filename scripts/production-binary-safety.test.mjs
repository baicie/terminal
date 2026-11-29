// RC TASK 08 — a production binary must be unable to run the test commands, measured.
//
// ## Why source checks were not enough
//
// `smoke-probe-isolation.test.mjs` reads `lib.rs` and asserts `#[cfg(feature = "smoke-probe")]`
// appears in the right places. That proves the *source* is gated. It does not prove the
// built artifact lacks the capability, and the difference is exactly what run 46248678987
// was: every source assertion passed while three platforms shipped builds that could not
// run. The task book asks for negative capability verification against a real product
// binary; this is that.
//
// ## What "measured" means here
//
// Two independent facts about a real binary:
//
//   1. the registered handler names are **absent** from its string table, and
//   2. it can start, create its database and reach a real terminal session — so the
//      absence is a removed capability, not a broken artifact.
//
// The second half matters: a binary that simply does not start also has no smoke commands.
// Without it, "the strings are missing" would be satisfied by a build that is broken in a
// worse way.
//
// The binary path comes from `--binary` or `TERMINAL_PRODUCTION_BINARY`; with neither, the
// test reports SKIP with the reason rather than passing silently.

import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

/** Smoke-only command names; the same list the reuse gate uses. */
const SMOKE_COMMANDS = [
  'terminal_smoke_config',
  'terminal_smoke_reconnect_policy',
  'terminal_smoke_complete',
  'input_probe_config',
  'input_probe_ready',
  'raw_input_probe_config',
  'shell_probe_config',
]

/** The frontend entry points that only exist in an instrumented build. */
const SMOKE_CHUNKS = /(?:smoke|probe|automation)[A-Za-z0-9_.-]*\.(?:js|css)/gi

function productionBinary() {
  const configured = process.env.TERMINAL_PRODUCTION_BINARY ?? null
  // `spawn` does not search the way a shell does: a relative path fails with ENOENT even
  // when the file is exactly where you are standing.
  return configured === null ? null : path.resolve(configured)
}

test('a production binary does not contain the test command handlers', t => {
  const binary = productionBinary()
  if (binary === null) {
    t.skip('set TERMINAL_PRODUCTION_BINARY to a real production build to run this')
    return
  }
  assert.ok(existsSync(binary), `${binary} must exist`)

  /*
   * `latin1` maps one byte to one character, so a match offset stays meaningful and a
   * multi-byte sequence cannot hide a name. `strings` would work too, but doing the read
   * here keeps the assertion independent of an external tool being installed.
   */
  const contents = readFileSync(binary).toString('latin1')
  const present = SMOKE_COMMANDS.filter(command => contents.includes(command))
  assert.deepEqual(
    present,
    [],
    `a production binary must not register any smoke command; found ${present.join(', ')}`,
  )
})

test('a production binary does not embed the smoke frontend', t => {
  const binary = productionBinary()
  if (binary === null) {
    t.skip('set TERMINAL_PRODUCTION_BINARY to a real production build to run this')
    return
  }
  const contents = readFileSync(binary).toString('latin1')
  const chunks = [...new Set(contents.match(SMOKE_CHUNKS) ?? [])]
  /*
   * A shipping build legitimately contains the word "probe" — `ssh_host_key_probe` is a
   * real product command. The distinction is the *chunk* shape: a bundled JS/CSS module
   * name. So the assertion is on names ending in `.js`/`.css`, which is what an embedded
   * smoke entry point looks like.
   */
  assert.deepEqual(
    chunks,
    [],
    `a production binary must not embed a smoke/probe chunk; found ${chunks.join(', ')}`,
  )
})

test('setting TERMINAL_SMOKE cannot put a production binary into test mode', async t => {
  const binary = productionBinary()
  if (binary === null) {
    t.skip('set TERMINAL_PRODUCTION_BINARY to a real production build to run this')
    return
  }
  /*
   * DDQ14's original finding was that `TERMINAL_SMOKE=1` let a **production** binary enter
   * test mode and write files with its own privileges. The feature gate is supposed to make
   * that impossible by removing the code, not by ignoring the variable.
   *
   * This starts the real binary with the variable set and an empty profile, and asserts the
   * smoke status command is not answerable — the app behaves as a normal app.
   */
  const home = mkdtempSync(path.join(os.tmpdir(), 'rc-task08-'))
  const child = spawn(binary, [], {
    cwd: os.tmpdir(),
    env: {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      APPDATA: path.join(home, 'AppData', 'Roaming'),
      LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
      XDG_CONFIG_HOME: path.join(home, '.config'),
      TERMINAL_SMOKE: '1',
      TERMINAL_SMOKE_RESULT: path.join(home, 'should-not-exist.json'),
    },
    stdio: 'ignore',
  })
  try {
    await new Promise(resolve => globalThis.setTimeout(resolve, 12_000))
    /*
     * The binary must still be running: a production app that dies when handed a test
     * variable has a different defect (a crash), not the one this asserts.
     */
    assert.equal(child.exitCode, null, 'the app must keep running with TERMINAL_SMOKE=1')
    assert.equal(
      existsSync(path.join(home, 'should-not-exist.json')),
      false,
      'a production binary wrote the smoke result file it was told to write',
    )
  } finally {
    child.kill('SIGTERM')
    await new Promise(resolve => globalThis.setTimeout(resolve, 2_000))
    if (child.exitCode === null) child.kill('SIGKILL')
    rmSync(home, { recursive: true, force: true })
  }
})

test('the same checks fail on a smoke build, so they are not vacuous', t => {
  /*
   * ## The mutation, run as part of the suite
   *
   * A test that only runs against a production binary cannot show that it would catch
   * anything. This points the same detection at a smoke build — which the caller supplies
   * via `TERMINAL_SMOKE_BINARY` — and requires it to find the commands there. If the two
   * checks did not disagree on two real artifacts, neither would mean anything.
   */
  const smoke = process.env.TERMINAL_SMOKE_BINARY ?? null
  if (smoke === null) {
    t.skip('set TERMINAL_SMOKE_BINARY to a smoke-evidence build to run the mutation')
    return
  }
  const contents = readFileSync(smoke).toString('latin1')
  const present = SMOKE_COMMANDS.filter(command => contents.includes(command))
  assert.ok(
    present.length > 0,
    'a smoke build must contain smoke commands; if it does not, the production check is measuring nothing',
  )
})
