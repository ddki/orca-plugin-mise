import path from 'node:path'
import type { MiseUpdateInfo } from './types'

export const MISE_UPDATE_DOCS = 'https://mise.jdx.dev/cli/self-update.html'

type UpdateManager = NonNullable<MiseUpdateInfo['manager']>

export type SelfUpdateInstructions = {
  text?: string
  commandText?: string
  manager?: string
}

const ANSI_PATTERN = /\u001b\[[0-9;]*m/g

function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, '')
}

/**
 * Parse the `self_update_instructions` block that `mise doctor` prints when a
 * packager disabled self-update. It contains the packager's own update
 * command (WinGet, apt, dnf, custom instructions files, ...).
 */
export function parseSelfUpdateInstructions(doctorOutput: string): SelfUpdateInstructions {
  const lines = stripAnsi(doctorOutput).replaceAll('\r\n', '\n').split('\n')
  const start = lines.findIndex((line) => line.trim() === 'self_update_instructions:')
  if (start < 0) return {}
  const block: string[] = []
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    if (line.trim() && !/^\s/.test(line)) break
    block.push(line)
  }
  while (block.length && !block[0]?.trim()) block.shift()
  while (block.length && !block[block.length - 1]?.trim()) block.pop()
  const text = block.join('\n')
  if (!text.trim()) return {}

  // `info::section` indents the packager message by two spaces; the message
  // itself indents its command lines by two more (four total).
  let commandLines = block.filter((line) => /^\s{4,}\S/.test(line)).map((line) => line.trim())
  if (commandLines.length === 0) {
    let sawBlank = false
    for (const line of block) {
      if (!line.trim()) {
        sawBlank = true
        continue
      }
      if (sawBlank && /^\s{2,}\S/.test(line)) commandLines.push(line.trim())
    }
  }
  commandLines = [...new Set(commandLines)]

  const first = block.find((line) => line.trim())?.trim() ?? ''
  const manager =
    first.match(/installed by ([^,]+)/i)?.[1]?.trim() ??
    first.match(/from (?:the )?([A-Za-z0-9.+-]+)(?: repository| repo| copr)?/i)?.[1]?.trim() ??
    first.match(/using ([A-Za-z0-9.+-]+)/i)?.[1]?.trim()

  return {
    text,
    commandText: commandLines.length ? commandLines.join(' && ') : undefined,
    manager,
  }
}

function platformPath(filePath: string, platform: NodeJS.Platform): string {
  // Normalize both Windows and POSIX separators so a path copied from the
  // other platform still matches the package manager rules in tests.
  return platform === 'win32' ? filePath.replaceAll('/', '\\') : filePath.replaceAll('\\', '/')
}

function detectManager(canonicalBinary: string, platform: NodeJS.Platform): { manager: UpdateManager; packageId?: string } {
  const normalized = platformPath(canonicalBinary, platform)
  if (platform === 'win32') {
    if (/\\microsoft\\winget\\packages\\/i.test(normalized) || /\\winget\\links\\/i.test(normalized) || /\\winget\\packages\\/i.test(normalized)) {
      const match = normalized.match(/\\winget\\packages\\([^\\]+?)_[^\\]+\\/i)
      const packageId = match?.[1] ?? 'jdx.mise'
      return { manager: 'winget', packageId }
    }
    if (/\\scoop\\(?:apps|shims)\\/i.test(normalized)) return { manager: 'scoop' }
    if (/\\chocolatey\\/i.test(normalized)) return { manager: 'chocolatey' }
    if (/\\homebrew\\|\\cellar\\mise\\/i.test(normalized)) return { manager: 'homebrew' }
    return { manager: 'unknown' }
  }
  if (/\/Cellar\/mise\//i.test(normalized) || /\/homebrew\/bin\/mise$/i.test(normalized) || /\/linuxbrew\/.*\/mise$/i.test(normalized)) {
    return { manager: 'homebrew' }
  }
  if (/\/scoop\/(?:apps|shims)\//i.test(normalized)) return { manager: 'scoop' }
  if (/\/chocolatey\//i.test(normalized)) return { manager: 'chocolatey' }
  return { manager: 'unknown' }
}

/**
 * Decide how mise can be updated on this machine. A binary installed by a
 * package manager cannot use `mise self-update`; for known managers return the
 * exact package manager command instead, and otherwise point at the docs.
 */
export function detectUpdateMethod(
  configuredBinary: string | undefined,
  selfUpdateAvailable: boolean,
  platform: NodeJS.Platform = process.platform,
  instructions: SelfUpdateInstructions = {}
): MiseUpdateInfo {
  if (selfUpdateAvailable || !configuredBinary) {
    return {
      selfUpdateAvailable: true,
      manager: 'self',
      command: ['self-update', '-y'],
      instructions: instructions.text,
      label: 'Update mise',
      helpUrl: MISE_UPDATE_DOCS,
    }
  }
  const resolver = platform === 'win32' ? path.win32 : path.posix
  const canonical = resolver.resolve(configuredBinary)
  const detected = detectManager(canonical, platform)
  switch (detected.manager) {
    case 'winget':
      return {
        selfUpdateAvailable: false,
        manager: 'winget',
        packageId: detected.packageId,
        command: ['winget', 'upgrade', detected.packageId ?? 'jdx.mise'],
        instructions: instructions.text,
        label: 'Update with winget',
        helpUrl: MISE_UPDATE_DOCS,
      }
    case 'homebrew':
      return {
        selfUpdateAvailable: false,
        manager: 'homebrew',
        command: ['brew', 'upgrade', 'mise'],
        instructions: instructions.text,
        label: 'Update with Homebrew',
        helpUrl: MISE_UPDATE_DOCS,
      }
    case 'scoop':
      return {
        selfUpdateAvailable: false,
        manager: 'scoop',
        command: ['scoop', 'update', 'mise'],
        instructions: instructions.text,
        label: 'Update with Scoop',
        helpUrl: MISE_UPDATE_DOCS,
      }
    case 'chocolatey':
      return {
        selfUpdateAvailable: false,
        manager: 'chocolatey',
        command: ['choco', 'upgrade', 'mise', '-y'],
        instructions: instructions.text,
        label: 'Update with Chocolatey',
        helpUrl: MISE_UPDATE_DOCS,
      }
    default:
      if (instructions.commandText) {
        const managerName = instructions.manager && instructions.manager.length <= 24 ? instructions.manager : undefined
        return {
          selfUpdateAvailable: false,
          manager: 'package-manager',
          commandText: instructions.commandText,
          instructions: instructions.text,
          label: managerName ? `Update with ${managerName}` : 'Update with package manager',
          helpUrl: MISE_UPDATE_DOCS,
        }
      }
      if (instructions.text) {
        return {
          selfUpdateAvailable: false,
          manager: 'unknown',
          instructions: instructions.text,
          label: 'How to update mise',
          helpUrl: MISE_UPDATE_DOCS,
        }
      }
      return {
        selfUpdateAvailable: false,
        manager: 'unknown',
        label: 'How to update mise',
        helpUrl: MISE_UPDATE_DOCS,
      }
  }
}
