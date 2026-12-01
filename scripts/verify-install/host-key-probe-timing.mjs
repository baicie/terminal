#!/usr/bin/env node
// Time the product's own host-key probe against a real OpenSSH server.
//
// ## The question this answers
//
// The GUI recorded `Checking SSH host key` for **8 001 ms** on every connect, against a
// daemon whose banner arrives in ~20 ms. `SSH_HOST_KEY_PROBE_TIMEOUT` is exactly 8 s, so
// from outside the two explanations look identical:
//
//   * the probe does real work for 8 s, or
//   * the probe waits out its own timeout.
//
// Those need different fixes, and reading the client code does not distinguish them.
// This runner starts a real sshd and times `ssh_host_key_probe` directly through the
// ignored test in `src-tauri/src/ssh_host_key_timing_tests.rs`.
//
//   node scripts/verify-install/host-key-probe-timing.mjs
//
// ## What it does not prove
//
// That the GUI's 8 s came from the probe. If the probe measures ~20 ms, the next suspect
// is the frontend's own budget arithmetic — and the printed number says so instead of
// leaving a reader to infer it.

import { execFile } from 'node:child_process'
import { access, chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { connect, createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'
import { launchProcess, stopProcess } from './process-lifecycle.mjs'

const execFileAsync = promisify(execFile)
const PROJECT_ROOT = path.resolve(import.meta.dirname, '..', '..')
const SSHD = '/usr/sbin/sshd'
const SSH_KEYGEN = '/usr/bin/ssh-keygen'
const READY_TIMEOUT_MS = 15_000

function reservePort() {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.unref()
    server.once('error', reject)
    server.listen({ host: '127.0.0.1', port: 0, exclusive: true }, () => {
      const address = server.address()
      if (address === null || typeof address === 'string') {
        server.close()
        reject(new Error('could not reserve a loopback port'))
        return
      }
      server.close(error => (error ? reject(error) : resolve(address.port)))
    })
  })
}

async function waitForPort(port, deadline) {
  while (Date.now() < deadline) {
    const reachable = await new Promise(resolve => {
      const socket = connect({ host: '127.0.0.1', port })
      socket.setTimeout(500)
      socket.once('connect', () => {
        socket.destroy()
        resolve(true)
      })
      socket.once('error', () => resolve(false))
      socket.once('timeout', () => {
        socket.destroy()
        resolve(false)
      })
    })
    if (reachable) return true
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  return false
}

async function generateKey(file) {
  await execFileAsync(SSH_KEYGEN, ['-q', '-t', 'ed25519', '-N', '', '-f', file])
  await chmod(file, 0o600)
}

/**
 * A daemon that can actually serve the probe.
 *
 * `PerSourcePenalties no` is the line this runner needs and a production daemon does
 * not: a host-key probe ends without authenticating, and OpenSSH 9.8+ penalises that by
 * source address. Measured in the GUI suite: without it, the third probe onward is
 * refused and the product's own connection is dropped with no explanation.
 */
function sshdConfig({ port, paths }) {
  return [
    `Port ${port}`,
    'ListenAddress 127.0.0.1',
    `HostKey ${paths.hostKey}`,
    `PidFile ${paths.pid}`,
    `AuthorizedKeysFile ${paths.authorizedKeys}`,
    'PasswordAuthentication no',
    'KbdInteractiveAuthentication no',
    'PubkeyAuthentication yes',
    'PermitRootLogin no',
    'UsePAM no',
    'StrictModes no',
    'LogLevel ERROR',
    'PerSourcePenalties no',
    'MaxStartups 200:30:400',
    'LoginGraceTime 15',
    `AllowUsers ${os.userInfo().username}`,
  ].join('\n')
}

async function main() {
  if (process.platform !== 'darwin' && process.platform !== 'linux') {
    console.log('SKIP: host-key probe timing runs on macOS and Linux only')
    return 0
  }
  await access(SSHD).catch(() => {
    throw new Error(`missing ${SSHD}`)
  })

  const workDirectory = await mkdtemp(path.join(PROJECT_ROOT, '.tmp-probe-timing-'))
  const paths = {
    hostKey: path.join(workDirectory, 'host_key'),
    userKey: path.join(workDirectory, 'user_key'),
    authorizedKeys: path.join(workDirectory, 'authorized_keys'),
    config: path.join(workDirectory, 'sshd_config'),
    pid: path.join(workDirectory, 'sshd.pid'),
  }
  let daemon = null
  let exitCode = 1

  try {
    await generateKey(paths.hostKey)
    await generateKey(paths.userKey)
    await writeFile(paths.authorizedKeys, await readFile(`${paths.userKey}.pub`, 'utf8'), {
      mode: 0o600,
    })

    const port = await reservePort()
    await writeFile(paths.config, sshdConfig({ port, paths }), { mode: 0o600 })

    /*
     * `detached: true` so one signal reaches the session children too. `sshd -D` forks
     * one per accepted connection, and a plain kill leaves them reparented to init.
     */
    daemon = launchProcess(SSHD, ['-D', '-e', '-f', paths.config], {
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    })
    let diagnostics = ''
    daemon.stdout?.setEncoding('utf8')
    daemon.stderr?.setEncoding('utf8')
    daemon.stdout?.on('data', chunk => (diagnostics += chunk))
    daemon.stderr?.on('data', chunk => (diagnostics += chunk))

    const ready = await waitForPort(port, Date.now() + READY_TIMEOUT_MS)
    if (!ready) throw new Error(`sshd did not listen on ${port}:\n${diagnostics}`)

    console.log(`sshd listening on 127.0.0.1:${port}; timing ssh_host_key_probe`)
    const { stdout, stderr } = await execFileAsync(
      'cargo',
      ['test', '--lib', 'timing_tests', '--', '--ignored', '--nocapture'],
      {
        cwd: path.join(PROJECT_ROOT, 'src-tauri'),
        env: { ...process.env, SFTP_E2E_PORT: String(port) },
        maxBuffer: 16 * 1024 * 1024,
      },
    )
    process.stdout.write(stdout)
    process.stderr.write(stderr)
    exitCode = 0
  } finally {
    if (daemon !== null) {
      await stopProcess(daemon, { waitMs: 5_000, killWaitMs: 5_000 }).catch(() => undefined)
    }
    await rm(workDirectory, { recursive: true, force: true }).catch(() => undefined)
  }
  return exitCode
}

main().then(
  code => process.exit(code),
  error => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  },
)
