import path from 'node:path'
import type { MiseUpdateInfo } from './types'

export const MISE_UPDATE_DOCS = 'https://mise.jdx.dev/cli/self-update.html'

type UpdateManager = NonNullable<MiseUpdateInfo['manager']>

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
  platform: NodeJS.Platform = process.platform
): MiseUpdateInfo {
  if (selfUpdateAvailable || !configuredBinary) {
    return {
      selfUpdateAvailable: true,
      manager: 'self',
      command: ['self-update', '-y'],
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
        label: 'Update with winget',
        helpUrl: MISE_UPDATE_DOCS,
      }
    case 'homebrew':
      return {
        selfUpdateAvailable: false,
        manager: 'homebrew',
        command: ['brew', 'upgrade', 'mise'],
        label: 'Update with Homebrew',
        helpUrl: MISE_UPDATE_DOCS,
      }
    case 'scoop':
      return {
        selfUpdateAvailable: false,
        manager: 'scoop',
        command: ['scoop', 'update', 'mise'],
        label: 'Update with Scoop',
        helpUrl: MISE_UPDATE_DOCS,
      }
    case 'chocolatey':
      return {
        selfUpdateAvailable: false,
        manager: 'chocolatey',
        command: ['choco', 'upgrade', 'mise', '-y'],
        label: 'Update with Chocolatey',
        helpUrl: MISE_UPDATE_DOCS,
      }
    default:
      return {
        selfUpdateAvailable: false,
        manager: 'unknown',
        label: 'How to update mise',
        helpUrl: MISE_UPDATE_DOCS,
      }
  }
}
