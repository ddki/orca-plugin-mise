import os from 'node:os'
import path from 'node:path'
import { existsSync } from 'node:fs'
import { readFile, realpath } from 'node:fs/promises'
import type { JsonValue, OrcaWorkerApi } from 'orca/worker'
import {
  ExecError,
  approvalKeyFor,
  discoverMiseEnvironment,
  findMiseBinary,
  mergeEnv,
  runProcess,
  type ExecOptions,
  type ExecResult,
} from './process'
import { PluginSettings, miseDirectoryEnv } from './settings'
import {
  detectSystemLocale,
  localeFromTag,
  normalizeLanguageSetting,
  resolveLanguage,
  translate,
  translatePlural,
  translateString,
  type Locale,
} from '../i18n'
import type {
  LogLine,
  MiseBinaryInfo,
  MiseConfig,
  MiseUpdateInfo,
  MiseVersionInfo,
  WorkspaceInfo,
} from './types'
import {
  detectUpdateMethod,
  MISE_UPDATE_DOCS,
  parseInstructionsMessage,
  type SelfUpdateInstructions,
} from './update'
import { parseToml } from './toml'
import { WorkspaceService } from './workspace'

export class WorkspaceBinaryNotApprovedError extends Error {
  constructor(public readonly binary: MiseBinaryInfo) {
    super(binary.error ?? 'Workspace mise binary is not approved')
    this.name = 'WorkspaceBinaryNotApprovedError'
  }
}

type CacheEntry = { at: number; promise: Promise<ExecResult> }

export type MiseExecOptions = {
  allowFailure?: boolean
  setMiseEnv?: boolean
  cache?: boolean
  ttlSeconds?: number
  timeoutMs?: number
  env?: Record<string, string | undefined>
  maxBuffer?: number
  onOutput?: (chunk: string, stream: 'stdout' | 'stderr') => void
}

export const STORAGE_KEYS = {
  approvedBinaries: 'approvedWorkspaceBinaries',
  selectedWorkspace: 'selectedWorkspaceId',
  ignoredVersion: 'ignoreNewVersion',
  scanDirectories: 'projectScanDirectories',
  lastTask: 'lastTask',
  lastTool: 'lastTool',
  envCache: 'envCache',
} as const

export const MIN_MISE_VERSION = [2025, 1, 5] as const
export const MIN_MISE_VERSION_FOR_BOOTSTRAP = [2026, 7, 16] as const
export const MIN_MISE_VERSION_FOR_BOOTSTRAP_PLAN = [2026, 8, 2] as const
export const MIN_MISE_VERSION_FOR_UPGRADE_NO_PRUNE = [2026, 8, 1] as const
export const MIN_MISE_VERSION_FOR_TASK_CACHE = [2026, 8, 1] as const
export const MIN_MISE_VERSION_FOR_AFFECTED_TASKS = [2026, 10, 6] as const
export const MIN_MISE_VERSION_FOR_TASKS_VALIDATE = [2025, 11, 4] as const
export const MIN_MISE_VERSION_FOR_PROJECT_CHECKS = [2026, 9, 6] as const
export const MIN_MISE_VERSION_FOR_CONFIG_EXPLAIN = [2026, 10, 14] as const
export const MIN_MISE_VERSION_FOR_REGISTRY_JSON = [2025, 12, 7] as const
export const MIN_MISE_VERSION_FOR_PACKAGE_SEARCH = [2026, 9, 13] as const
export const MIN_MISE_VERSION_FOR_LOCKFILE_LENSES = [2026, 9, 16] as const
export const MIN_MISE_VERSION_FOR_DAEMONS = [2026, 9, 12] as const

export function parseMiseVersion(output: string): [number, number, number] | undefined {
  const match = output.match(/(\d{4})\.(\d+)\.(\d+)/)
  if (!match) return undefined
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

export function compareVersionTuple(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const left = a[i] ?? 0
    const right = b[i] ?? 0
    if (left !== right) return left > right ? 1 : -1
  }
  return 0
}

export function isNewerVersion(latest: string | null | undefined, current: string | undefined): boolean {
  const parse = (value: string | null | undefined) => {
    if (!value) return undefined
    const cleaned = value.replace(/^v/i, '')
    const parts = cleaned.split(/[.-]/).map((part) => Number.parseInt(part, 10))
    return parts.some((part) => Number.isFinite(part)) ? parts.map((part) => (Number.isFinite(part) ? part : 0)) : undefined
  }
  const left = parse(latest)
  const right = parse(current)
  if (!left || !right) return false
  return compareVersionTuple(left, right) > 0
}

/** Shared state of the worker: settings, caches, logs, approved binaries and storage helpers. */
export class RuntimeState {
  readonly settings: PluginSettings
  readonly workspaces: WorkspaceService
  readonly logs: LogLine[] = []
  readonly cache = new Map<string, CacheEntry>()
  approvedBinaries: Record<string, string> = {}
  selectedWorkspaceId?: string
  ignoredVersion?: string
  miseEnvVars: Record<string, string> = {}
  locale: Locale = 'en'
  private uiLocale: Locale | undefined
  private readonly envCache = new Map<string, { at: number; env: Record<string, string> }>()
  private envReady: Promise<void> = Promise.resolve()
  private readonly configFilesCache = new Map<string, { at: number; promise: Promise<Array<{ path: string; tools: string[] }>> }>()
  private readonly untrustedCache = new Map<string, { at: number; promise: Promise<string[]> }>()
  private readonly updateCache = new Map<string, { at: number; value: MiseUpdateInfo }>()

  constructor(readonly orca: OrcaWorkerApi) {
    this.settings = new PluginSettings(orca, () => {
      this.refreshLocale()
      void this.loadMiseEnvironment().then(() => this.invalidate()).catch(() => undefined)
    })
    this.workspaces = new WorkspaceService(orca, (message) => this.log('warn', message))
  }

  refreshLocale(): void {
    const setting = normalizeLanguageSetting(this.settings.raw('language'))
    this.locale = resolveLanguage(setting, this.uiLocale ?? detectSystemLocale())
  }

  /** Translate a worker message (English source template). */
  t(key: string, params?: Record<string, unknown>): string {
    return translate(this.locale, key, params)
  }

  /** Plural-aware translation for English; Chinese uses the plural template for all counts. */
  tp(one: string, other: string, count: number, params?: Record<string, unknown>): string {
    return translatePlural(this.locale, one, other, count, params)
  }

  /** Translate a runtime English string by exact match or template. */
  ts(text: string): string {
    return translateString(this.locale, text)
  }

  async init(): Promise<void> {
    const settingsRefresh = this.settings.refresh()
    this.envReady = settingsRefresh
      .then(() => this.loadMiseEnvironment())
      .catch(() => undefined)
    try {
      this.orca.storage.onDidChange((change) => {
        if (change.key !== 'uiLocale') return
        void this.orca.storage.get('uiLocale').then((value) => {
          if (typeof value === 'string' && value) {
            this.uiLocale = localeFromTag(value)
            this.refreshLocale()
          }
        }).catch(() => undefined)
      })
    } catch {
      // storage is optional for locale detection
    }
    const [storedLocale, approved, selected, ignored] = await Promise.all([
      Promise.resolve()
        .then(() => this.orca.storage.get('uiLocale'))
        .catch(() => undefined),
      this.storageGet<Record<string, string>>(STORAGE_KEYS.approvedBinaries, {}),
      this.storageGet<string>(STORAGE_KEYS.selectedWorkspace, ''),
      this.storageGet<string>(STORAGE_KEYS.ignoredVersion, ''),
      settingsRefresh,
    ])
    if (typeof storedLocale === 'string' && storedLocale) this.uiLocale = localeFromTag(storedLocale)
    this.approvedBinaries = approved && typeof approved === 'object' ? approved : {}
    this.selectedWorkspaceId = typeof selected === 'string' && selected ? selected : undefined
    this.ignoredVersion = typeof ignored === 'string' && ignored ? ignored : undefined
    this.refreshLocale()
  }

  private async loadMiseEnvironment(): Promise<void> {
    const env = await discoverMiseEnvironment()
    this.miseEnvVars = { ...env, ...miseDirectoryEnv(this.settings) }
  }

  log(level: LogLine['level'], message: string): void {
    const line: LogLine = { at: Date.now(), level, message }
    this.logs.push(line)
    if (this.logs.length > 400) this.logs.splice(0, this.logs.length - 400)
    this.orca.log(`[${level}] ${message}`)
  }

  async storageGet<T>(key: string, fallback: T): Promise<T> {
    try {
      const value = await this.orca.storage.get(key)
      return (value === null || value === undefined ? fallback : value) as T
    } catch (error) {
      this.log('warn', `storage.get ${key} failed: ${String(error)}`)
      return fallback
    }
  }

  async storageSet(key: string, value: JsonValue): Promise<void> {
    try {
      await this.orca.storage.set(key, value)
    } catch (error) {
      this.log('warn', `storage.set ${key} failed: ${String(error)}`)
    }
  }

  async selectWorkspace(workspaceId: string): Promise<void> {
    this.selectedWorkspaceId = workspaceId
    await this.storageSet(STORAGE_KEYS.selectedWorkspace, workspaceId)
  }

  async resolveWorkspace(workspaceId?: string): Promise<WorkspaceInfo | null> {
    return this.workspaces.resolve(workspaceId, this.selectedWorkspaceId)
  }

  binaryInfo(workspace: WorkspaceInfo | null): MiseBinaryInfo {
    const root = workspace?.local ? workspace.path : undefined
    return findMiseBinary(this.settings.string('binPath'), root, {
      autoDetect: this.settings.boolean('autoDetectMiseBinPath'),
      skipWorkspaceApproval: this.settings.boolean('skipWorkspaceBinaryApproval'),
      approvedBinaries: this.approvedBinaries,
    })
  }

  approveBinary(workspace: WorkspaceInfo | null, approve: boolean, binaryPath?: string): MiseBinaryInfo {
    const binary = this.binaryInfo(workspace)
    const target = binaryPath ?? binary.path
    if (target) {
      const key = approvalKeyFor(target)
      if (approve) {
        this.approvedBinaries[key] = new Date().toISOString()
        this.approvedBinaries[path.resolve(target)] = new Date().toISOString()
      } else {
        delete this.approvedBinaries[key]
        delete this.approvedBinaries[path.resolve(target)]
        for (const existing of Object.keys(this.approvedBinaries)) {
          if (existing.startsWith(path.resolve(target))) delete this.approvedBinaries[existing]
        }
      }
      this.cache.clear()
    }
    return this.binaryInfo(workspace)
  }

  private cacheKey(workspaceRoot: string, binary: MiseBinaryInfo, args: string[], opts: MiseExecOptions): string {
    return JSON.stringify([
      workspaceRoot,
      binary.path ?? '',
      (opts.setMiseEnv === false ? '' : this.settings.string('miseEnv')),
      args,
      opts.env ?? null,
    ])
  }

  async execMise(workspace: WorkspaceInfo | null, args: string[], options: MiseExecOptions = {}): Promise<ExecResult> {
    const root = this.workspaces.localPath(workspace)
    const binary = this.binaryInfo(workspace)
    if (!binary.found || !binary.path) {
      throw new Error(binary.error ?? 'mise binary not found. Install mise: https://mise.jdx.dev/getting-started.html')
    }
    if (binary.needsApproval) throw new WorkspaceBinaryNotApprovedError(binary)
    await this.envReady
    const ttl = options.ttlSeconds ?? this.settings.number('commandTTLCacheSeconds', 2)
    const useCache = options.cache !== false && ttl > 0
    const key = this.cacheKey(root, binary, args, options)
    if (useCache) {
      const cached = this.cache.get(key)
      if (cached && Date.now() - cached.at < ttl * 1000) return cached.promise
    }
    const env = mergeEnv(process.env, {
      ...this.miseEnvVars,
      ...(options.setMiseEnv === false || !this.settings.string('miseEnv')
        ? {}
        : { MISE_ENV: this.settings.string('miseEnv') }),
      ...(options.env ?? {}),
    })
    const execOptions: ExecOptions = {
      cwd: root,
      env,
      allowFailure: options.allowFailure,
      timeoutMs: options.timeoutMs ?? 120_000,
      maxBuffer: options.maxBuffer,
      onOutput: options.onOutput,
    }
    const promise = runProcess(binary.path, args, execOptions)
    if (useCache) {
      this.cache.set(key, { at: Date.now(), promise })
      promise.catch(() => {
        const current = this.cache.get(key)
        if (current?.promise === promise) this.cache.delete(key)
      })
    }
    return promise
  }

  async execMiseJson<T>(workspace: WorkspaceInfo | null, args: string[], options: MiseExecOptions = {}): Promise<T> {
    const { stdout } = await this.execMise(workspace, args, options)
    const text = stdout.trim()
    if (!text) return undefined as T
    return JSON.parse(text) as T
  }

  async execMiseText(workspace: WorkspaceInfo | null, args: string[], options: MiseExecOptions = {}): Promise<string> {
    const { stdout, stderr } = await this.execMise(workspace, args, options)
    return `${stdout}${stderr ? `\n${stderr}` : ''}`.trim()
  }

  invalidate(): void {
    this.cache.clear()
    for (const entry of this.envCache.values()) entry.at = 0
    this.configFilesCache.clear()
    this.untrustedCache.clear()
    this.updateCache.clear()
    this.workspaces.invalidate()
  }

  async version(workspace: WorkspaceInfo | null, options: MiseExecOptions = {}): Promise<MiseVersionInfo> {
    try {
      const raw = await this.execMiseJson<{
        version?: string
        latest?: string | null
        os?: string
        arch?: string
        build_time?: string
      }>(workspace, ['version', '--json'], { setMiseEnv: false, ttlSeconds: 30, ...options })
      const current = (raw?.version ?? '').split(' ')[0] ?? ''
      const latest = raw?.latest ?? null
      return { current, latest, newVersionAvailable: isNewerVersion(latest, current), raw }
    } catch (error) {
      // Older mise versions do not support `version --json`.
      try {
        const text = (await this.execMiseText(workspace, ['--version'], { setMiseEnv: false, ...options })).trim()
        const current = text.split(/\s+/)[0] ?? text
        return { current, latest: null, newVersionAvailable: false }
      } catch {
        throw error
      }
    }
  }

  async versionTuple(workspace: WorkspaceInfo | null): Promise<[number, number, number] | undefined> {
    try {
      const info = await this.version(workspace)
      return parseMiseVersion(info.current)
    } catch {
      return undefined
    }
  }

  private async readUpdateInstructionsFile(filePath: string): Promise<SelfUpdateInstructions | undefined> {
    let raw: string
    try {
      raw = await readFile(filePath, 'utf8')
    } catch {
      return undefined
    }
    try {
      const parsed = parseToml(raw)
      const message =
        typeof parsed.message === 'string'
          ? parsed.message
          : Object.keys(parsed)
              .sort()
              .map((key) => parsed[key])
              .find((value): value is string => typeof value === 'string')
      if (message?.trim()) return parseInstructionsMessage(message)
    } catch {
      // not TOML: treat the file as a plain message
    }
    const fallback = parseInstructionsMessage(raw)
    return fallback.text ? fallback : undefined
  }

  /**
   * How this mise can be updated. This mirrors mise's own cheap checks
   * (env overrides, marker/instructions files next to the binary, WinGet and
   * package manager paths) and avoids spawning the slow `mise doctor` process
   * on every dashboard load.
   */
  async updateInfo(workspace: WorkspaceInfo | null): Promise<MiseUpdateInfo> {
    const binary = this.binaryInfo(workspace)
    if (!binary.found || !binary.path) {
      return { selfUpdateAvailable: false, manager: 'unknown', label: 'How to update mise', helpUrl: MISE_UPDATE_DOCS }
    }
    let canonical = binary.path
    try {
      canonical = await realpath(binary.path)
    } catch {
      canonical = path.resolve(binary.path)
    }
    const cached = this.updateCache.get(canonical)
    if (cached && Date.now() - cached.at < 5 * 60_000) return cached.value

    const envAvailable = process.env.MISE_SELF_UPDATE_AVAILABLE?.trim().toLowerCase()
    let info: MiseUpdateInfo
    if (envAvailable === 'true') {
      info = detectUpdateMethod(canonical, true)
    } else {
      let instructions: SelfUpdateInstructions = {}
      let instructionsFound = false
      const envInstructions = process.env.MISE_SELF_UPDATE_INSTRUCTIONS
      if (envInstructions) {
        const parsed = await this.readUpdateInstructionsFile(path.resolve(envInstructions))
        if (parsed) {
          instructions = parsed
          instructionsFound = true
        }
      }
      const prefix = path.dirname(path.dirname(canonical))
      if (!instructionsFound) {
        for (const candidate of [
          path.join(prefix, 'lib', 'mise-self-update-instructions.toml'),
          path.join(prefix, 'lib', 'mise', 'mise-self-update-instructions.toml'),
          path.join(prefix, 'lib64', 'mise', 'mise-self-update-instructions.toml'),
        ]) {
          const parsed = await this.readUpdateInstructionsFile(candidate)
          if (parsed) {
            instructions = parsed
            instructionsFound = true
            break
          }
        }
      }
      const markerFound = [
        path.join(prefix, 'lib', '.disable-self-update'),
        path.join(prefix, 'lib', 'mise', '.disable-self-update'),
        path.join(prefix, 'lib64', 'mise', '.disable-self-update'),
      ].some((candidate) => existsSync(candidate))
      const disabled =
        envAvailable === 'false' ||
        Boolean(process.env.MISE_SELF_UPDATE_DISABLED_PATH) ||
        instructionsFound ||
        markerFound
      if (disabled) {
        info = detectUpdateMethod(canonical, false, process.platform, instructions)
      } else {
        const known = detectUpdateMethod(canonical, false, process.platform, instructions)
        info = known.manager === 'unknown' ? detectUpdateMethod(canonical, true) : known
      }
    }
    this.updateCache.set(canonical, { at: Date.now(), value: info })
    return info
  }

  async supports(workspace: WorkspaceInfo | null, minimum: readonly [number, number, number]): Promise<boolean> {
    const version = await this.versionTuple(workspace)
    return version !== undefined && compareVersionTuple(version, minimum) >= 0
  }

  async miseSetting(workspace: WorkspaceInfo | null, key: string): Promise<string | undefined> {
    try {
      const { stdout } = await this.execMise(workspace, ['settings', 'get', '--quiet', '--silent', key], { ttlSeconds: 30 })
      return stdout
    } catch {
      return undefined
    }
  }

  async miseDirs(workspace: WorkspaceInfo | null): Promise<MiseConfig['dirs']> {
    await this.envReady
    const env = { ...process.env, ...this.miseEnvVars }
    const home = os.homedir()
    const envDir = (key: string, fallback: string) => env[key] || fallback
    // mise's dirs are derived from these environment variables; this avoids
    // spawning the expensive `mise doctor --json` just to show the Settings tab.
    const data = env.MISE_DATA_DIR || path.join(envDir('XDG_DATA_HOME', path.join(home, '.local', 'share')), 'mise')
    return {
      data,
      config: env.MISE_CONFIG_DIR || path.join(envDir('XDG_CONFIG_HOME', path.join(home, '.config')), 'mise'),
      cache: env.MISE_CACHE_DIR || path.join(envDir('XDG_CACHE_HOME', path.join(home, '.cache')), 'mise'),
      state: env.MISE_STATE_DIR || path.join(envDir('XDG_STATE_HOME', path.join(home, '.local', 'state')), 'mise'),
      shims: env.MISE_SHIMS_DIR || path.join(data, 'shims'),
    }
  }

  async configFiles(workspace: WorkspaceInfo | null): Promise<Array<{ path: string; tools: string[] }>> {
    if (!workspace?.local) return []
    const key = path.resolve(workspace.path)
    const cached = this.configFilesCache.get(key)
    if (cached && Date.now() - cached.at < 5000) return cached.promise
    const promise = this.execMiseJson<Array<{ path: string; tools: string[] }>>(workspace, ['config', 'ls', '--json'], { ttlSeconds: 10 }).catch(
      () => []
    )
    this.configFilesCache.set(key, { at: Date.now(), promise })
    return promise
  }

  /** Config files mise reports as not trusted in this workspace. */
  async untrustedConfigs(workspace: WorkspaceInfo | null): Promise<string[]> {
    if (!workspace?.local) return []
    const key = path.resolve(workspace.path)
    const cached = this.untrustedCache.get(key)
    if (cached && Date.now() - cached.at < 3000) return cached.promise
    const promise = this.execMise(workspace, ['trust', '--show'], { setMiseEnv: false, cache: false, allowFailure: true })
      .then((result) =>
        result.stdout
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line.endsWith(': untrusted'))
          .map((line) => line.slice(0, -': untrusted'.length).trim())
          .filter(Boolean)
      )
      .catch(() => [])
    this.untrustedCache.set(key, { at: Date.now(), promise })
    return promise
  }

  /** Whether mise paranoid mode asks for explicit trust (any category). */
  async isParanoid(workspace: WorkspaceInfo | null): Promise<boolean> {
    const value = await this.miseSetting(workspace, 'paranoid').catch(() => undefined)
    const trimmed = value?.trim()
    return Boolean(trimmed && trimmed !== 'false' && trimmed !== '[]')
  }

  /**
   * Environment of the workspace, cached per workspace for the agent launch hook.
   * Refreshed on demand by `loadEnv`.
   */
  async envForWorkspace(workspace: WorkspaceInfo | null, options: { includePath?: boolean; refresh?: boolean } = {}): Promise<Record<string, string>> {
    if (!workspace) return {}
    const cached = this.envCache.get(workspace.id)
    if (!options.refresh && cached && Date.now() - cached.at < 5000) {
      return options.includePath === false ? omitPath(cached.env) : cached.env
    }
    try {
      const env = await this.execMiseJson<Record<string, string>>(workspace, ['env', '--json'], { cache: false, timeoutMs: 10_000 })
      const result: Record<string, string> = {}
      for (const [key, value] of Object.entries(env ?? {})) {
        if (typeof value === 'string') result[key] = value
      }
      this.envCache.set(workspace.id, { at: Date.now(), env: result })
      return options.includePath === false ? omitPath(result) : result
    } catch (error) {
      this.log('warn', `Could not load mise env: ${String(error)}`)
      return {}
    }
  }

  cachedEnv(workspaceId: string | undefined): Record<string, string> | undefined {
    if (!workspaceId) return undefined
    return this.envCache.get(workspaceId)?.env
  }
}

function omitPath(env: Record<string, string>): Record<string, string> {
  const result = { ...env }
  for (const key of Object.keys(result)) {
    if (key.toLowerCase() === 'path') delete result[key]
  }
  return result
}

export function errorMessage(error: unknown): string {
  if (error instanceof ExecError) return cleanErrorOutput(error.stderr || error.stdout || error.message)
  if (error instanceof Error) return error.message
  return String(error)
}

export function cleanErrorOutput(output: string): string {
  const ansi = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, 'g')
  const lines = output
    .replace(ansi, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !line.startsWith('mise WARN') && !line.startsWith('Command failed:'))
  const miseErrors = lines
    .filter((line) => line.startsWith('mise ERROR'))
    .map((line) => line.replace(/^mise ERROR\s*/, ''))
    .filter((line) => !line.startsWith('Version:') && !line.startsWith('Run with'))
  return (miseErrors.length ? miseErrors : lines.slice(-4)).join(' ').replace(/^(Error:\s*)?×\s*/, '') || output.trim()
}
