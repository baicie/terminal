import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import process from 'node:process'

import {
  findOwnedAppProcesses,
  ownerArgument,
  parseUnixProcessList,
  selectOwnedProcesses,
  verifyOwnedProcess,
} from './app-process.mjs'

const UNIX = process.platform !== 'win32'

const ROWS = [
  {
    pid: 101,
    ppid: 1,
    startTime: 'Thu Dec  3 01:00:00 2026',
    executable: '/tmp/Terminal',
    command: '/tmp/Terminal --gui-e2e-owner=run-a',
  },
  {
    pid: 202,
    ppid: 1,
    startTime: 'Thu Dec  3 01:01:00 2026',
    executable: '/tmp/Terminal',
    command: '/tmp/Terminal',
  },
  {
    pid: 303,
    ppid: 1,
    startTime: 'Thu Dec  3 01:02:00 2026',
    executable: '/tmp/Terminal',
    command: '/tmp/Terminal --gui-e2e-owner=run-b',
  },
]

describe('process ownership is an explicit marker, not a binary path', () => {
  it('selects only the process carrying this run’s owner argument', () => {
    const selected = selectOwnedProcesses(ROWS, {
      binaryPath: '/tmp/Terminal',
      ownerId: 'run-a',
    })
    assert.deepEqual(
      selected.map(row => row.pid),
      [101],
    )
  })

  it('never treats another harness run on the same binary as ours', () => {
    const selected = selectOwnedProcesses(ROWS, {
      binaryPath: '/tmp/Terminal',
      ownerId: 'run-c',
    })
    assert.deepEqual(selected, [])
  })

  it('refuses discovery without an owner id', () => {
    const result = findOwnedAppProcesses({ binaryPath: '/bin/sh' })
    assert.equal(result.supported, false)
    assert.match(result.reason, /OWNER_ID/)
  })

  it('records pid, start time, executable, binary hash, profile and owner', () => {
    const result = findOwnedAppProcesses({
      binaryPath: '/bin/sh',
      ownerId: 'run-a',
      profileId: 'profile-1',
      exec: () => {
        const rows = [
          {
            ...ROWS[0],
            executable: '/bin/sh',
            command: `/bin/sh ${ownerArgument('run-a')}`,
          },
        ]
        return rows
          .map(
            row =>
              `${row.pid} ${row.ppid} ${row.startTime} ${row.executable} ${row.command}`,
          )
          .join('\n')
      },
    })
    assert.equal(result.supported, true)
    assert.equal(result.processes.length, 1)
    assert.match(result.processes[0].binarySha256, /^[0-9a-f]{64}$/)
    assert.deepEqual(
      {
        pid: result.processes[0].pid,
        processStartTime: result.processes[0].processStartTime,
        executablePath: result.processes[0].executablePath,
        profileId: result.processes[0].profileId,
        ownerRunId: result.processes[0].ownerRunId,
      },
      {
        pid: 101,
        processStartTime: 'Thu Dec  3 01:00:00 2026',
        executablePath: '/bin/sh',
        profileId: 'profile-1',
        ownerRunId: 'run-a',
      },
    )
  })
})

describe('identity is revalidated before a signal', () => {
  const identity = {
    pid: 101,
    processStartTime: 'Thu Dec  3 01:00:00 2026',
    executablePath: '/tmp/Terminal',
    ownerRunId: 'run-a',
  }

  const fakeExec = rows => () =>
    rows
      .map(
        row =>
          `${row.pid} ${row.ppid} ${row.startTime} ${row.executable} ${row.command}`,
      )
      .join('\n')

  it('accepts the same pid with the same start time and marker', () => {
    assert.equal(
      verifyOwnedProcess(identity, { exec: fakeExec(ROWS) }).same,
      true,
    )
  })

  it('refuses a reused pid whose start time changed', () => {
    const reused = [{ ...ROWS[0], startTime: 'Thu Dec  3 02:00:00 2026' }]
    const result = verifyOwnedProcess(identity, { exec: fakeExec(reused) })
    assert.equal(result.same, false)
    assert.match(result.reason, /start time/)
  })

  it('refuses a process that lost the owner marker', () => {
    const withoutMarker = [{ ...ROWS[0], command: '/tmp/Terminal' }]
    const result = verifyOwnedProcess(identity, {
      exec: fakeExec(withoutMarker),
    })
    assert.equal(result.same, false)
    assert.match(result.reason, /marker/)
  })

  it('missing identity fields fail closed rather than matching anything', () => {
    assert.equal(
      verifyOwnedProcess({ pid: 101, ownerRunId: 'run-a' }).same,
      false,
    )
  })
})

describe('the ps shape', () => {
  it(
    'parses the fixed-width lstart field without losing the command',
    {
      skip: !UNIX,
    },
    () => {
      const parsed = parseUnixProcessList(
        '101 1 Thu Dec  3 01:00:00 2026 /tmp/Terminal /tmp/Terminal --gui-e2e-owner=run-a',
      )
      assert.deepEqual(parsed, [
        {
          pid: 101,
          ppid: 1,
          startTime: 'Thu Dec  3 01:00:00 2026',
          executable: '/tmp/Terminal',
          command: '/tmp/Terminal --gui-e2e-owner=run-a',
        },
      ])
    },
  )
})
