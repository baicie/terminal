// X2 — the extension API surface contains no generic privilege.
//
// The registry is trusted code in the main WebView, so this cannot be a sandbox
// proof. What it can prove is narrower and still useful: the context handed to an
// extension has no SQL, filesystem, secret, PTY, transport or shell-write entry, and
// its only terminal capability is the two-call selected-text approval flow.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  CapabilityGateway,
  type ExtensionGrant,
  type GatewayHost,
} from './capability-gateway'
import { EXTENSION_CAPABILITIES } from './capability-types'

const directory = import.meta.dirname

function codeOf(file: string): string {
  return readFileSync(join(directory, file), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
}

describe('the extension SDK cannot reach privileged primitives', () => {
  it('has no generic SQL, filesystem, secret, PTY or transport call', () => {
    const surface = [
      'capability-types.ts',
      'capability-gateway.ts',
      'extension-registry-types.ts',
    ]
      .map(codeOf)
      .join('\n')

    for (const forbidden of [
      'invoke(',
      'executeQuery',
      'getDb(',
      'vault_read_secret',
      'privateKey',
      'password',
      'session_write',
      'session_exec',
      'session_create',
      'readFile(',
      'writeFile(',
      'watch(',
    ]) {
      expect(surface, forbidden).not.toContain(forbidden)
    }
  })

  it('declares no capability shaped like a generic primitive', () => {
    for (const capability of EXTENSION_CAPABILITIES) {
      expect(capability).not.toMatch(
        /(^|\.)(sql|db|query|fs|files?|secret|credential|pty|shell-write|invoke|ipc)($|\.)/i,
      )
    }
  })

  it('exposes exactly a selected-text read and an approval request', () => {
    const grant: ExtensionGrant = {
      extensionId: 'snippet-dock',
      capabilities: ['terminal.read-selected'],
      generation: 1,
      enabled: true,
      failed: false,
    }
    const host: GatewayHost = {
      visibleSessionId: () => 'tab-1',
      selectedText: () => ({
        text: 'ls',
        selectionId: 'sel-1',
        sessionId: 'tab-1',
      }),
    }
    const context = new CapabilityGateway(
      () => grant,
      host,
      () => 1_000,
    ).terminalContextFor('snippet-dock', 1)

    expect(Object.keys(context).sort()).toEqual([
      'readSelectedText',
      'requestSendText',
    ])
  })
})
