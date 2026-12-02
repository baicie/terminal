// Finding processes on Windows, tested against the shapes Windows actually returns.
//
// ## What these tests can and cannot prove
//
// They cannot prove that `Get-CimInstance Win32_Process` behaves as documented on a real
// runner — only a Windows job can. What they can prove is that the parsing and the walk
// are correct for every shape the command is known to emit, including the two that have
// broken PowerShell consumers before:
//
//   • `ConvertTo-Json` returns a **bare object** rather than an array when there is one
//     match;
//   • `ParentProcessId` is not the listener for a session child — OpenSSH inserts
//     intermediate processes, so the relationship is "descends from", not "child of".
//
// Every case here was written from a shape, not from a guess about one.

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  descendantsOf,
  killMatching,
  parseProcessList,
  powershellArgs,
  processListScript,
  runPowershell,
} from './windows-process.mjs'

const WIN = process.platform === 'win32'

describe('parseProcessList', () => {
  it('reads an array of processes', () => {
    const rows = parseProcessList(
      JSON.stringify([
        { pid: 100, ppid: 4, name: 'sshd.exe', command: 'sshd.exe -D -f conf' },
        { pid: 200, ppid: 100, name: 'sshd.exe', command: 'sshd.exe -R' },
      ]),
    )
    assert.equal(rows.length, 2)
    assert.deepEqual(rows[1], {
      pid: 200,
      ppid: 100,
      name: 'sshd.exe',
      executable: '',
      startTime: null,
      command: 'sshd.exe -R',
    })
  })

  it('reads the bare object ConvertTo-Json emits for a single match', () => {
    /*
     * Measured PowerShell behaviour, and the reason most consumers of `ConvertTo-Json`
     * have a bug: one item is not an array. A parser that only accepts arrays returns
     * nothing here, which reads as "no process" and would make the drop report
     * `supported: true, dropped: 0` — a false "there was nothing to kill".
     */
    const rows = parseProcessList(
      JSON.stringify({ pid: 100, ppid: 4, name: 'sshd.exe', command: 'sshd.exe -D' }),
    )
    assert.equal(rows.length, 1)
    assert.equal(rows[0].pid, 100)
  })

  it('treats an unreadable command line as empty, not as a match', () => {
    // `CommandLine` is null for processes the caller cannot inspect. An empty string
    // cannot match a pattern that requires text, which is the safe direction.
    const rows = parseProcessList(JSON.stringify([{ pid: 7, ppid: 1, name: 'x', command: null }]))
    assert.equal(rows[0].command, '')
  })

  it('drops entries without a usable pid instead of returning pid NaN', () => {
    const rows = parseProcessList(JSON.stringify([{ ppid: 1 }, { pid: 0 }, { pid: 5, ppid: 1 }]))
    assert.deepEqual(rows.map(row => row.pid), [5])
  })

  it('returns an empty list for output it cannot parse', () => {
    // A PowerShell error or a truncated write must be "nothing found", and the caller
    // turns that into `supported: false` rather than into a successful zero-drop.
    assert.deepEqual(parseProcessList(''), [])
    assert.deepEqual(parseProcessList('not json'), [])
    assert.deepEqual(parseProcessList(undefined), [])
  })
})

describe('descendantsOf', () => {
  const rows = [
    { pid: 4, ppid: 0, name: 'System', command: '' },
    { pid: 100, ppid: 4, name: 'sshd.exe', command: 'sshd.exe -D -f conf' },
    // The intermediate wrapper OpenSSH inserts; the session is its child, not the
    // listener's.
    { pid: 200, ppid: 100, name: 'sshd.exe', command: 'sshd.exe -R' },
    { pid: 300, ppid: 200, name: 'sshd.exe', command: 'sshd.exe user@notty' },
    // An unrelated sshd the developer is running.
    { pid: 900, ppid: 4, name: 'sshd.exe', command: 'sshd.exe -D -f other.conf' },
  ]

  it('walks through intermediate parents to find real sessions', () => {
    /*
     * The relationship the macOS version reads from `ps -o ppid=` and the one this must
     * reproduce: matching only the listener's direct children finds pid 200 and misses
     * 300, and killing 200 alone leaves the actual session running.
     */
    const found = descendantsOf(rows, 100).map(row => row.pid)
    assert.deepEqual(found.sort(), [200, 300])
  })

  it('never includes the root or anything outside its tree', () => {
    // The unrelated daemon at 900 shares a great-grandparent with our tree (pid 4). A
    // walk that stopped at "same ancestor" would kill a developer's own server.
    const found = descendantsOf(rows, 100).map(row => row.pid)
    assert.ok(!found.includes(100), 'the root is not its own descendant')
    assert.ok(!found.includes(900), 'an unrelated sshd must not be included')
  })

  it('terminates on a parent cycle left by pid reuse', () => {
    // A process table read while processes exit can contain a cycle. The bound is what
    // keeps that from hanging the suite; the result is "not a descendant".
    const cyclic = [
      { pid: 1, ppid: 2, name: 'a', command: '' },
      { pid: 2, ppid: 1, name: 'b', command: '' },
    ]
    assert.deepEqual(descendantsOf(cyclic, 999), [])
  })
})

describe('runPowershell and killMatching', () => {
  it('reports a failed invocation instead of throwing', () => {
    const outcome = runPowershell('Get-Process', {
      exec: () => {
        throw new Error('powershell.exe: not found')
      },
    })
    assert.equal(outcome.ok, false)
    assert.match(outcome.reason, /not found/)
  })

  it('a listing failure is "unsupported", never a successful zero-drop', () => {
    /*
     * The distinction `dropSessions` exists to preserve. `supported: false` makes the case
     * record NOT_RUN with the reason; `supported: true, killed: 0` would be read as "there
     * was no session to drop", which is a claim this never observed.
     */
    const result = killMatching(100, /sshd/, {
      exec: () => {
        throw new Error('access denied')
      },
    })
    assert.equal(result.supported, false)
    assert.equal(result.killed, 0)
    assert.match(result.reason, /access denied/)
  })

  it('an empty process table is "unsupported", not a zero-drop', () => {
    const result = killMatching(100, /sshd/, { exec: () => '' })
    assert.equal(result.supported, false)
    assert.match(result.reason, /no processes/)
  })

  it('selects only matching descendants and never touches a process outside the tree', () => {
    /*
     * ## Why this asserts on selection and not on kills
     *
     * The fixture this feeds kills what the walk selects, so a test that ran the real kill
     * against a synthetic table would terminate arbitrary pids belonging to whatever
     * process tree the pids happen to name on the machine running the suite. The first
     * version of this test did exactly that and picked a live pid.
     *
     * The selection is the part that can be wrong in a way that matters — "did it include
     * an unrelated sshd?" — so it is asserted directly, and the kill loop is exercised
     * through `descendantsOf` above.
     */
    const table = JSON.stringify([
      { pid: 100, ppid: 4, name: 'sshd.exe', command: 'sshd.exe -D -f ours' },
      { pid: 200, ppid: 100, name: 'sshd.exe', command: 'sshd.exe -R' },
      { pid: 900, ppid: 4, name: 'sshd.exe', command: 'sshd.exe -D -f theirs' },
    ])
    const rows = parseProcessList(table)
    const selected = descendantsOf(rows, 100).filter(row => /sshd/.test(row.command))
    assert.deepEqual(selected.map(row => row.pid), [200])
    assert.ok(!selected.some(row => row.pid === 900), 'a sibling daemon must never be selected')
  })

  it('the script asks for parent ids and command lines, not just names', () => {
    // `Get-Process` has neither, and a script that used it would produce a listing the
    // walk cannot use — everything would look like a root.
    const script = processListScript()
    assert.match(script, /Win32_Process/)
    assert.match(script, /ParentProcessId/)
    assert.match(script, /CommandLine/)
    assert.match(script, /ExecutablePath/)
    assert.match(script, /CreationDate/)
    assert.match(script, /ConvertTo-Json/)
  })

  it('never loads a PowerShell profile', () => {
    // A profile can print to stdout, which would be prepended to the JSON and make every
    // parse fail. `-NoProfile` is the fix and the reason it is not optional.
    const args = powershellArgs('Get-Date')
    assert.ok(args.includes('-NoProfile'))
    assert.ok(args.includes('-NonInteractive'))
  })
})

describe('the real runner', () => {
  it('lists this process on Windows', { skip: !WIN }, () => {
    /*
     * The only case that touches the real command. Skipped elsewhere by platform rather
     * than by a fake: on macOS and Linux there is no `powershell.exe`, and a test that
     * pretended otherwise would be asserting against nothing.
     */
    const listing = runPowershell(processListScript())
    assert.equal(listing.ok, true, listing.reason)
    const rows = parseProcessList(listing.stdout)
    assert.ok(rows.length > 0, 'the process table must not be empty on a live machine')
    assert.ok(
      rows.some(row => row.pid === process.pid),
      'the listing must include the process that asked for it',
    )
  })
})
