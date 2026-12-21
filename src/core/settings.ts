import type { OrcaWorkerApi } from 'orca/worker'
import type { JsonValue } from 'orca/worker'

export const DEFAULT_SETTINGS: Record<string, JsonValue> = {
  enable: true,
  language: 'auto',
  binPath: 'mise',
  skipWorkspaceBinaryApproval: false,
  miseEnv: '',
  miseDataDir: '',
  miseConfigDir: '',
  miseCacheDir: '',
  miseStateDir: '',
  miseShimsDir: '',
  configureExtensionsAutomatically: false,
  configureExtensionsAutomaticallyIgnoreList: 'biomejs.biome\noxc.oxc-vscode',
  configureExtensionsAutomaticallyIncludeList: 'all',
  configureExtensionsUseShims: true,
  configureExtensionsUseSymLinks: false,
  configureExtensionsSymLinksFolder: '.vscode/mise-tools',
  configureExtensionsIncludeGlobalTools: true,
  checkForNewMiseVersion: true,
  keepReplacedVersionOnUpgrade: false,
  showToolVersionsDecorations: true,
  showToolEnvVarsDecorations: true,
  enableCodeLens: true,
  enableBootstrapCodeLens: true,
  autoStartStopDaemons: false,
  notifyDaemonFailures: true,
  showDaemonsInStatusBar: true,
  mcpServers: 'mise\npitchfork',
  enableToolLinks: true,
  enableTaskSymbolProvider: false,
  enableConfigDiagnostics: true,
  enableLanguageServer: false,
  enableTaskDiagnostics: true,
  showNotificationIfMissingTools: true,
  resolveMonorepoProjectConfigs: true,
  affectedBase: '',
  updateEnvAutomatically: true,
  updateEnvAutomaticallyIncludePath: true,
  updateOpenTerminalsEnvAutomatically: false,
  teraAutoCompletion: true,
  enableSnippets: true,
  automaticallyTrustMiseConfigFiles: false,
  trustOwnEditsInParanoidMode: false,
  commandTTLCacheSeconds: 2,
  showOutdatedToolGutterDecorations: true,
  autoDetectMiseBinPath: true,
  customBinaryExtensions: '[]',
  customFolderExtensions: '[]',
  showCustomExtensionConfigWarnings: true,
}

export function parseList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((entry): entry is string => typeof entry === 'string').map((entry) => entry.trim()).filter(Boolean)
  }
  if (typeof value !== 'string') return []
  return value
    .split(/[\n,]/)
    .map((entry) => entry.trim())
    .filter(Boolean)
}

export function parseJsonSetting<T>(value: unknown, fallback: T): T {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'string') return value as T
  const text = value.trim()
  if (!text) return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

/** A snapshot of the plugin settings, refreshed whenever Orca reports a change. */
export class PluginSettings {
  private values: Record<string, JsonValue> = { ...DEFAULT_SETTINGS }

  constructor(private readonly orca?: OrcaWorkerApi, private readonly onChange?: () => void) {
    if (orca) {
      orca.settings.onDidChange(() => {
        void this.refresh().then(() => this.onChange?.())
      })
    }
  }

  async refresh(): Promise<Record<string, JsonValue>> {
    if (!this.orca) return this.values
    try {
      const settings = await this.orca.settings.get()
      this.values = { ...DEFAULT_SETTINGS, ...settings }
    } catch (error) {
      this.orca?.log(`Could not read settings: ${String(error)}`)
    }
    this.onChange?.()
    return this.values
  }

  all(): Record<string, JsonValue> {
    return this.values
  }

  raw(key: string): JsonValue {
    return this.values[key] ?? DEFAULT_SETTINGS[key] ?? null
  }

  boolean(key: string): boolean {
    const value = this.raw(key)
    return typeof value === 'boolean' ? value : Boolean(DEFAULT_SETTINGS[key])
  }

  string(key: string): string {
    const value = this.raw(key)
    return typeof value === 'string' ? value : String(DEFAULT_SETTINGS[key] ?? '')
  }

  number(key: string, fallback?: number): number {
    const value = this.raw(key)
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value)
    return fallback ?? Number(DEFAULT_SETTINGS[key] ?? 0)
  }

  list(key: string): string[] {
    return parseList(this.raw(key))
  }

  json<T>(key: string, fallback: T): T {
    return parseJsonSetting(this.raw(key), fallback)
  }
}

export const MISE_DIRECTORY_SETTINGS = [
  ['miseDataDir', 'MISE_DATA_DIR'],
  ['miseConfigDir', 'MISE_CONFIG_DIR'],
  ['miseCacheDir', 'MISE_CACHE_DIR'],
  ['miseStateDir', 'MISE_STATE_DIR'],
  ['miseShimsDir', 'MISE_SHIMS_DIR'],
] as const

/** Explicit directory overrides for mise; empty settings are left unset. */
export function miseDirectoryEnv(settings: Pick<PluginSettings, 'string'>): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [settingKey, envKey] of MISE_DIRECTORY_SETTINGS) {
    const value = settings.string(settingKey).trim()
    if (value) env[envKey] = value
  }
  return env
}
