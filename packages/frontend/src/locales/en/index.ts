import ai from './ai'
import app from './app'
import inspector from './inspector'
import common from './common'
import cmdPalette from './cmdPalette'
import credentialStorage from './credentialStorage'
import explorer from './explorer'
import extensions from './extensions'
import home from './home'
import hosts from './hosts'
import keychain from './keychain'
import knownHosts from './knownHosts'
import logs from './logs'
import portForward from './portForward'
import serial from './serial'
import settings from './settings'
import providerSettings from './providerSettings'
import settingsSections from './settingsSections'
import sftp from './sftp'
import snippets from './snippets'
import startup from './startup'
import teams from './teams'
import terminalHostKey from './terminalHostKey'
import terminalStatus from './terminalStatus'
import terminalDiagnostic from './terminalDiagnostic'
import vaults from './vaults'
import workspace from './workspace'
import backup from './backup'
import { chatEn } from '../chat-messages'

export default {
  ...Object.fromEntries(
    Object.entries(chatEn).map(([key, value]) => [`ai.chat.${key}`, value]),
  ),
  ...ai,
  ...app,
  ...inspector,
  ...common,
  ...cmdPalette,
  ...credentialStorage,
  ...explorer,
  ...extensions,
  ...home,
  ...hosts,
  ...keychain,
  ...knownHosts,
  ...logs,
  ...portForward,
  ...serial,
  ...settings,
  ...providerSettings,
  ...settingsSections,
  ...sftp,
  ...snippets,
  ...startup,
  ...teams,
  ...terminalHostKey,
  ...terminalStatus,
  ...terminalDiagnostic,
  ...vaults,
  ...workspace,
  ...backup,
}
