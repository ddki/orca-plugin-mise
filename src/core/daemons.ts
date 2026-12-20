import { existsSync } from 'node:fs'
import { realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parseToml } from './toml'
import { runProcess, locateCommand, isWindows, mergeEnv, formatCommand } from './process'
import {
  RuntimeState,
  MIN_MISE_VERSION_FOR_DAEMONS,
  cleanErrorOutput,
  type MiseExecOptions,
} from './runtime'
import type {
  DaemonGroupView,
  DaemonView,
  DaemonsState,
  PitchforkBinaryView,
  WorkspaceInfo,
} from './types'
import type { ExecResult } from './process'
import { exists, readText, expandPath } from './workspace'
import type { ToolsService } from './tools'

const GLOBAL_NAMESPACE = 'global'
const MIN_PITCHFORK_VERSION: [number, number, number] = [2, 25, 0]
const ACTIVE_STATUSES = new Set(['running', 'waiting', 'stopping', 'restarting'])
const PROJECT_CONFIG_NAMES = [
  'pitchfork.local.toml',
  'pitchfork.toml',
  path.join('.config', 'pitchfork.local.toml'),
  path.join('.config', 'pitchfork.toml'),
]

type MiseDaemonEntry = {
  id: string
  name: string
  status: string
  root?: string | null
  source?: string | null
  preset?: string | null
  pid?: number | null
  port?: number | null
  url?: string | null
  proxy?: string | null
  data_dir?: string | null
}

type PitchforkConfigEntry = { id: string; run?: string | null }
type PitchforkListEntry = {
  id: string
  namespace: string
  name: string
  status: string
  pid?: number | null
  disabled?: boolean
  url?: string | null
  error?: string | null
  active_port?: number | null
  port?: number[] | null
  oneshot?: boolean
}
type SharedServerEntry = {
  name: string
  id: string
  status: string
  source?: string | null
  preset?: string | null
  port?: number | null
  data_dir?: string | null
}
type CronStatus = { cron_schedule?: string | null; cron_last_run?: string | null; cron_next_run?: string | null }

export function isDaemonActive(daemon: { status: string }): boolean {
  return ACTIVE_STATUSES.has(daemon.status)
}

export function isDaemonFailed(daemon: { status: string }): boolean {
  return daemon.status === 'errored' || daemon.status === 'failed'
}

export function summarizeDaemons(daemons: DaemonView[]): { running: number; failed: number; text: string } {
  const running = daemons.filter(isDaemonActive).length
  const failed = daemons.filter(isDaemonFailed).length
  return {
    running,
    failed,
    text: [running ? `${running} running` : '', failed ? `${failed} failed` : ''].filter(Boolean).join(' · '),
  }
}

export function newlyFailedDaemons(previous: ReadonlyMap<string, string>, daemons: DaemonView[]): DaemonView[] {
  return daemons.filter((daemon) => isDaemonFailed(daemon) && ACTIVE_STATUSES.has(previous.get(daemon.id) ?? ''))
}

function namespaceOf(id: string): string {
  const slash = id.lastIndexOf('/')
  return slash === -1 ? GLOBAL_NAMESPACE : id.slice(0, slash)
}

function nameOf(id: string): string {
  return id.slice(id.lastIndexOf('/') + 1)
}

function portOf(entry: PitchforkListEntry | undefined): number | undefined {
  return entry?.active_port ?? entry?.port?.[0] ?? undefined
}

export function mergeDaemons(
  miseDaemons: MiseDaemonEntry[],
  configured: PitchforkConfigEntry[],
  listed: PitchforkListEntry[] | undefined
): DaemonView[] {
  const live = new Map((listed ?? []).map((entry) => [entry.id, entry]))
  const daemons = new Map<string, DaemonView>()
  for (const entry of miseDaemons) {
    const state = live.get(entry.id)
    const port = portOf(state) ?? entry.port ?? undefined
    daemons.set(entry.id, {
      id: entry.id,
      name: entry.name,
      namespace: namespaceOf(entry.id),
      kind: 'mise',
      status: state?.status ?? entry.status,
      pid: state?.pid ?? entry.pid ?? undefined,
      port,
      url: state?.url ?? (port !== undefined && entry.proxy && entry.proxy !== 'off' ? `http://localhost:${port}` : undefined),
      error: state?.error ?? undefined,
      preset: entry.preset ?? undefined,
      source: entry.source ?? undefined,
      root: entry.root ?? undefined,
      dataDir: entry.data_dir ?? undefined,
      disabled: state?.disabled ?? false,
      oneshot: state?.oneshot || undefined,
    })
  }
  const fromPitchfork = (id: string, run?: string | null): DaemonView => {
    const state = live.get(id)
    return {
      id,
      name: state?.name ?? nameOf(id),
      namespace: state?.namespace ?? namespaceOf(id),
      kind: 'pitchfork',
      status: state?.status ?? 'available',
      pid: state?.pid ?? undefined,
      port: portOf(state),
      url: state?.url ?? undefined,
      error: state?.error ?? undefined,
      run: run ?? undefined,
      disabled: state?.disabled ?? false,
      oneshot: state?.oneshot || undefined,
    }
  }
  for (const entry of configured) {
    if (!daemons.has(entry.id)) daemons.set(entry.id, fromPitchfork(entry.id, entry.run))
  }
  const namespaces = new Set([...daemons.values()].map((daemon) => daemon.namespace))
  for (const entry of listed ?? []) {
    if (!daemons.has(entry.id) && isDaemonActive(entry) && (namespaces.has(entry.namespace) || entry.namespace === GLOBAL_NAMESPACE)) {
      daemons.set(entry.id, fromPitchfork(entry.id))
    }
  }
  return [...daemons.values()].sort(
    (a, b) =>
      Number(a.namespace === GLOBAL_NAMESPACE) - Number(b.namespace === GLOBAL_NAMESPACE) ||
      a.namespace.localeCompare(b.namespace) ||
      a.name.localeCompare(b.name)
  )
}

export function parsePitchforkVersion(output: string): [number, number, number] | undefined {
  const match = output.match(/(\d+)\.(\d+)\.(\d+)/)
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined
}

export function isVersionAtLeast(version: readonly number[], minimum: readonly number[]): boolean {
  for (let i = 0; i < 3; i++) {
    const actual = version[i] ?? 0
    const expected = minimum[i] ?? 0
    if (actual !== expected) return actual > expected
  }
  return true
}

export function pitchforkUserConfig(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(env.PITCHFORK_CONFIG_DIR || path.join(os.homedir(), '.config', 'pitchfork'), 'config.toml')
}

export function pitchforkConfigCandidates(directory: string, namespace: string, env: NodeJS.ProcessEnv = process.env): string[] {
  if (namespace === GLOBAL_NAMESPACE) return [pitchforkUserConfig(env), '/etc/pitchfork/config.toml']
  const candidates: string[] = []
  for (let current = path.resolve(directory); ; current = path.dirname(current)) {
    for (const name of PROJECT_CONFIG_NAMES) candidates.push(path.join(current, name))
    if (path.dirname(current) === current) return candidates
  }
}

function isSamePath(a: string, b: string, windows = isWindows()): boolean {
  const normalize = (value: string) => (windows ? path.resolve(value).toLowerCase() : path.resolve(value))
  return normalize(a) === normalize(b)
}

export function pitchforkProjectDir(configPath: string): string {
  const directory = path.dirname(configPath)
  return path.basename(directory) === '.config' ? path.dirname(directory) : directory
}

export function pitchforkNamespace(configPath: string, config: unknown, env: NodeJS.ProcessEnv = process.env): string {
  if (isSamePath(configPath, pitchforkUserConfig(env)) || isSamePath(configPath, '/etc/pitchfork/config.toml')) return GLOBAL_NAMESPACE
  const declared = (config as { namespace?: unknown } | undefined)?.namespace
  if (typeof declared === 'string' && declared) return declared
  return path.basename(pitchforkProjectDir(configPath))
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
}

export function declaredGroups(config: unknown, kind: 'mise' | 'pitchfork', source: string): DaemonGroupView[] {
  const table = kind === 'mise' ? (config as { daemon_groups?: unknown } | undefined)?.daemon_groups : (config as { groups?: unknown } | undefined)?.groups
  if (!table || typeof table !== 'object' || Array.isArray(table)) return []
  const namespace = kind === 'pitchfork' ? pitchforkNamespace(source, config) : undefined
  return Object.entries(table).map(([name, value]) => {
    const group = value as { daemons?: unknown; groups?: unknown } | undefined
    const members = kind === 'mise' ? strings(Array.isArray(value) ? value : group?.daemons) : [...strings(group?.daemons), ...strings(group?.groups)]
    return { name, kind, members, sources: [source], ...(namespace ? { namespace } : {}) }
  })
}

export function miseConfigProjectDir(configPath: string): string {
  let directory = path.dirname(configPath)
  while (['conf.d', 'mise', '.mise', '.config'].includes(path.basename(directory))) directory = path.dirname(directory)
  return directory
}

export function mergeGroups(groups: DaemonGroupView[]): DaemonGroupView[] {
  const merged = new Map<string, DaemonGroupView & { projects: Set<string> }>()
  for (const group of groups) {
    const key = `${group.kind}:${group.name}`
    const project = group.kind === 'mise' ? miseConfigProjectDir(group.sources[0] ?? '') : ''
    const known = merged.get(key)
    if (!known) {
      merged.set(key, { ...group, projects: new Set([project]) })
      continue
    }
    if (group.kind === 'pitchfork' || known.projects.has(project)) continue
    known.projects.add(project)
    known.members = [...new Set([...known.members, ...group.members])]
    known.sources = [...known.sources, ...group.sources]
  }
  return [...merged.values()].map(({ projects: _, ...group }) => group)
}

export function groupDaemons(group: DaemonGroupView, groups: DaemonGroupView[], daemons: DaemonView[]): DaemonView[] {
  const found = new Map<string, DaemonView>()
  const visited = new Set<string>()
  const expand = (current: DaemonGroupView) => {
    if (visited.has(current.name)) return
    visited.add(current.name)
    for (const member of current.members) {
      const nested = groups.find((candidate) => candidate.kind === group.kind && candidate.name === member)
      if (nested) {
        expand(nested)
        continue
      }
      const matches = member.includes('/')
        ? daemons.filter((candidate) => candidate.id === member)
        : daemons.filter(
            (candidate) =>
              candidate.kind === group.kind &&
              candidate.name === member &&
              (group.kind === 'mise' || candidate.namespace === current.namespace)
          )
      for (const daemon of matches) found.set(daemon.id, daemon)
    }
  }
  expand(group)
  return [...found.values()]
}

export function isResettableDataDir(dataDir: string, keep: string[] = [os.homedir()], windows = isWindows()): boolean {
  const paths = windows ? path.win32 : path.posix
  const normalize = (value: string) => {
    const resolved = paths.resolve(value.replace(/^\\\\\?\\/, ''))
    return windows ? resolved.toLowerCase() : resolved
  }
  if (!paths.isAbsolute(dataDir.replace(/^\\\\\?\\/, ''))) return false
  const resolved = normalize(dataDir)
  if (paths.dirname(resolved) === resolved) return false
  return keep.every((kept) => {
    const relative = paths.relative(resolved, normalize(kept))
    return relative === '..' || relative.startsWith(`..${paths.sep}`) || paths.isAbsolute(relative)
  })
}

export function sessionDaemons(config: unknown, names?: string[]): string[] {
  const daemons = (config as { daemons?: Record<string, unknown> } | undefined)?.daemons
  if (!daemons || typeof daemons !== 'object') return []
  return Object.entries(daemons).flatMap(([name, daemon]) => {
    if (names && !names.includes(name)) return []
    const auto = (daemon as { auto?: unknown } | undefined)?.auto
    const actions = Array.isArray(auto) ? auto.filter((action): action is string => action === 'start' || action === 'stop') : []
    return actions.length ? [`${name}:${[...actions].sort().join(',')}`] : []
  })
}

function cronScheduleOf(config: unknown, name: string): string | undefined {
  const daemon = (config as { daemons?: Record<string, unknown> } | undefined)?.daemons?.[name]
  const cron = (daemon as { cron?: unknown } | undefined)?.cron
  const schedule = typeof cron === 'string' ? cron : (cron as { schedule?: unknown } | undefined)?.schedule
  return typeof schedule === 'string' && schedule ? schedule : undefined
}

export function pitchforkEnv(autoStart: boolean, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(env)) {
    if (!/^(VSCODE_|ELECTRON_)/.test(key)) result[key] = value
  }
  if (!autoStart) result.PITCHFORK_SUPERVISOR_AUTO_START = 'false'
  return result
}

export class DaemonsService {
  private pitchforkLookup = new Map<string, Promise<PitchforkBinaryView | undefined>>()
  private lastGroups = new Map<string, DaemonGroupView[]>()
  private lastReported = new Map<string, { configured: PitchforkConfigEntry[]; listed?: PitchforkListEntry[] }>()

  constructor(
    private readonly runtime: RuntimeState,
    private readonly tools: ToolsService,
    private readonly workspaceRootProvider: (workspaceId?: string) => Promise<{ workspace: WorkspaceInfo | null; root: string }>
  ) {}

  private async context(workspaceId?: string) {
    const { workspace, root } = await this.workspaceRootProvider(workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    return { workspace, root }
  }

  async supportsMiseDaemons(workspace: WorkspaceInfo): Promise<boolean> {
    if (!(await this.runtime.supports(workspace, MIN_MISE_VERSION_FOR_DAEMONS))) return false
    const experimental = await this.runtime.miseSetting(workspace, 'experimental')
    return experimental?.trim() === 'true'
  }

  async load(workspaceId?: string): Promise<DaemonsState> {
    const { workspace, root } = await this.context(workspaceId)
    const [miseDaemons, pitchfork, miseGroups, sharedServers] = await Promise.all([
      this.listMiseDaemons(workspace),
      this.findPitchfork(workspace, workspaceId),
      this.listMiseGroups(workspace),
      this.listSharedServers(workspace),
    ])
    const miseSupported = await this.supportsMiseDaemons(workspace)
    const state: DaemonsState = {
      daemons: [],
      groups: miseGroups,
      sharedServers: [],
      pitchfork,
      supervisor: 'unknown',
      miseDaemonsSupported: miseSupported,
    }
    if (!pitchfork?.supported) {
      state.daemons = mergeDaemons(miseDaemons, [], undefined)
      await this.addCronSchedules(workspace, root, state.daemons, undefined)
      return state
    }
    const previous = this.lastReported.get(root)
    const [configured, status] = await Promise.all([
      this.pitchforkJson<PitchforkConfigEntry[]>(workspace, pitchfork, ['daemons', '--json']).catch(() => previous?.configured ?? []),
      this.pitchforkJson<{ status?: string; web_ui?: string | null }>(workspace, pitchfork, ['supervisor', 'status', '--json']).catch(() => undefined),
    ])
    const supervisor = status?.status === 'up' || status?.status === 'down' ? status.status : 'unknown'
    const listed = supervisor === 'up'
      ? await this.pitchforkJson<PitchforkListEntry[]>(workspace, pitchfork, ['list', '--json']).catch(() => previous?.listed)
      : undefined
    this.lastReported.set(root, { configured, listed })
    state.daemons = mergeDaemons(miseDaemons, configured, listed)
    state.supervisor = supervisor
    state.webUi = status?.web_ui ?? undefined
    state.groups = [...miseGroups, ...(await this.listPitchforkGroups(workspace, root))]
    state.sharedServers = toSharedServers(sharedServers, listed)
    await this.addCronSchedules(workspace, root, state.daemons, supervisor === 'up' ? pitchfork : undefined)
    return state
  }

  private async listMiseDaemons(workspace: WorkspaceInfo): Promise<MiseDaemonEntry[]> {
    if (!(await this.supportsMiseDaemons(workspace))) return []
    try {
      return await this.runtime.execMiseJson<MiseDaemonEntry[]>(workspace, ['daemons', 'ls', '--json'])
    } catch (error) {
      this.runtime.log('warn', `mise daemons ls failed: ${String(error)}`)
      return []
    }
  }

  private async listSharedServers(workspace: WorkspaceInfo): Promise<SharedServerEntry[]> {
    if (isWindows() || !(await this.supportsMiseDaemons(workspace))) return []
    try {
      return await this.runtime.execMiseJson<SharedServerEntry[]>(workspace, ['daemons', 'providers', 'ls', '--json'])
    } catch {
      return []
    }
  }

  private async addCronSchedules(workspace: WorkspaceInfo, root: string, daemons: DaemonView[], pitchfork: PitchforkBinaryView | undefined): Promise<void> {
    const parsed = new Map<string, Promise<unknown>>()
    const read = (file: string) => {
      let promise = parsed.get(file)
      if (!promise) {
        promise = readText(file).then((text) => parseToml(text)).catch(() => undefined)
        parsed.set(file, promise)
      }
      return promise
    }
    const candidates = new Map<string, string[]>()
    const configsOf = (namespace: string) => {
      let files = candidates.get(namespace)
      if (!files) {
        files = root ? pitchforkConfigCandidates(root, namespace).filter((file) => existsSync(file)) : []
        candidates.set(namespace, files)
      }
      return files
    }
    await Promise.all(
      daemons.map(async (daemon) => {
        const files = daemon.kind === 'mise' ? (daemon.source ? [expandPath(daemon.source)] : []) : configsOf(daemon.namespace)
        let schedule: string | undefined
        for (const file of files) {
          const config = await read(file)
          if (daemon.kind === 'pitchfork' && pitchforkNamespace(file, config) !== daemon.namespace) continue
          schedule = cronScheduleOf(config, daemon.name)
          if (schedule) break
        }
        if (!schedule) return
        daemon.cron = { schedule }
        if (!pitchfork) return
        try {
          const status = await this.pitchforkJson<CronStatus>(workspace, pitchfork, ['status', '--json', daemon.id])
          daemon.cron = {
            schedule: status?.cron_schedule ?? schedule,
            lastRun: status?.cron_last_run ?? undefined,
            nextRun: status?.cron_next_run ?? undefined,
          }
        } catch {
          // supervisor may be down
        }
      })
    )
  }

  private async listMiseGroups(workspace: WorkspaceInfo): Promise<DaemonGroupView[]> {
    if (!(await this.supportsMiseDaemons(workspace))) return []
    const files = (await this.runtime.configFiles(workspace).catch(() => []))
      .map((file) => expandPath(file.path))
      .filter((file) => file.endsWith('.toml'))
    return mergeGroups(await this.groupsOf(files, 'mise'))
  }

  private async listPitchforkGroups(workspace: WorkspaceInfo, root: string): Promise<DaemonGroupView[]> {
    const files = [
      ...pitchforkConfigCandidates(root, ''),
      ...pitchforkConfigCandidates(root, GLOBAL_NAMESPACE),
    ].filter((file) => existsSync(file))
    return mergeGroups(await this.groupsOf(files, 'pitchfork'))
  }

  private async groupsOf(files: string[], kind: 'mise' | 'pitchfork'): Promise<DaemonGroupView[]> {
    const groups = await Promise.all(
      files.map(async (file) => {
        try {
          const config = parseToml(await readText(file))
          const declared = declaredGroups(config, kind, file)
          this.lastGroups.set(file, declared)
          return declared
        } catch {
          return this.lastGroups.get(file) ?? []
        }
      })
    )
    return groups.flat()
  }

  private findPitchfork(workspace: WorkspaceInfo, workspaceId?: string): Promise<PitchforkBinaryView | undefined> {
    const key = workspace.path
    let lookup = this.pitchforkLookup.get(key)
    if (!lookup) {
      lookup = this.lookUpPitchfork(workspace, workspaceId)
      this.pitchforkLookup.set(key, lookup)
    }
    return lookup
  }

  forgetPitchfork(): void {
    this.pitchforkLookup.clear()
  }

  private async lookUpPitchfork(workspace: WorkspaceInfo, workspaceId?: string): Promise<PitchforkBinaryView | undefined> {
    const candidates = new Set<string>()
    try {
      const viaMise = await this.tools.which(workspaceId, 'pitchfork')
      if (viaMise) candidates.add(viaMise)
    } catch {
      // not a mise tool
    }
    const onPath = locateCommand('pitchfork')
    if (onPath) candidates.add(onPath)
    for (const candidate of candidates) {
      try {
        const result = await runProcess(candidate, ['--version'], { timeoutMs: 5000, env: mergeEnv(process.env) })
        const version = parsePitchforkVersion(result.stdout || result.stderr)
        if (version) {
          return {
            path: candidate,
            version: version.join('.'),
            supported: isVersionAtLeast(version, MIN_PITCHFORK_VERSION),
          }
        }
      } catch {
        // try the next candidate
      }
    }
    return undefined
  }

  private async execPitchfork(
    workspace: WorkspaceInfo,
    pitchfork: PitchforkBinaryView,
    args: string[],
    options: { cwd?: string; autoStart?: boolean } = {}
  ): Promise<string> {
    const cwd = options.cwd ?? this.runtime.workspaces.localPath(workspace)
    const env = mergeEnv(process.env, { ...pitchforkEnv(options.autoStart ?? false) })
    const result = await runProcess(pitchfork.path, args, { cwd, env, timeoutMs: 60_000 })
    return result.stdout
  }

  private async pitchforkJson<T>(workspace: WorkspaceInfo, pitchfork: PitchforkBinaryView, args: string[]): Promise<T> {
    return JSON.parse(await this.execPitchfork(workspace, pitchfork, args)) as T
  }

  private async execMiseDaemons(workspace: WorkspaceInfo, args: string[], autoStart = false): Promise<string> {
    const result = await this.runtime.execMise(workspace, ['daemons', ...args], {
      env: { ...pitchforkEnv(autoStart) },
      cache: false,
      ttlSeconds: 0,
    })
    return result.stdout
  }

  async run(workspaceId: string | undefined, action: 'start' | 'stop' | 'restart', daemon: DaemonView, pitchfork: PitchforkBinaryView | undefined): Promise<string> {
    const { workspace, root } = await this.context(workspaceId)
    const autoStart = action !== 'stop'
    try {
      if (daemon.kind === 'mise') {
        await this.execMiseDaemons(workspace, [action, daemon.id], autoStart)
        return `mise daemons ${action} ${daemon.id}`
      }
      if (daemon.kind === 'provider') {
        await this.execMiseDaemons(workspace, ['providers', action, daemon.name], autoStart)
        return `mise daemons providers ${action} ${daemon.name}`
      }
      if (!pitchfork) throw new Error('pitchfork is not installed')
      await this.execPitchfork(workspace, pitchfork, [action, daemon.id], { autoStart, cwd: root })
      return `pitchfork ${action} ${daemon.id}`
    } catch (error) {
      throw new Error(cleanErrorOutput(error instanceof Error ? error.message : String(error)))
    }
  }

  async setEnabled(workspaceId: string | undefined, daemon: DaemonView, enabled: boolean, pitchfork: PitchforkBinaryView | undefined): Promise<string> {
    const { workspace } = await this.context(workspaceId)
    if (!pitchfork) throw new Error('pitchfork is not installed')
    try {
      await this.execPitchfork(workspace, pitchfork, [enabled ? 'enable' : 'disable', daemon.id])
      return `pitchfork ${enabled ? 'enable' : 'disable'} ${daemon.id}`
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (/not found/i.test(message)) throw new Error('The supervisor does not know this daemon yet: start it once first')
      throw error
    }
  }

  async runGroup(workspaceId: string | undefined, action: 'start' | 'stop' | 'restart', group: DaemonGroupView, members: DaemonView[], pitchfork: PitchforkBinaryView | undefined): Promise<string> {
    const { workspace, root } = await this.context(workspaceId)
    const autoStart = action !== 'stop'
    if (group.kind === 'mise') {
      await this.execMiseDaemons(workspace, [action, '--group', group.name], autoStart)
      return `mise daemons ${action} --group ${group.name}`
    }
    if (!pitchfork) throw new Error('pitchfork is not installed')
    if (!members.length) throw new Error(`No daemon of ${group.name} is known`)
    await this.execPitchfork(workspace, pitchfork, [action, ...members.map((daemon) => daemon.id)], { autoStart, cwd: root })
    return `pitchfork ${action} ${members.map((daemon) => daemon.id).join(' ')}`
  }

  async resetData(workspaceId: string | undefined, daemon: DaemonView, workspaceFolders: string[]): Promise<string> {
    const { workspace } = await this.context(workspaceId)
    if (daemon.kind !== 'mise' || !daemon.dataDir) throw new Error(`${daemon.name} has no data directory that can be reset`)
    const real = (file: string) => realpath(file).catch(() => path.resolve(file))
    const dataDir = await real(daemon.dataDir)
    const keep = await Promise.all([os.homedir(), ...workspaceFolders, ...(daemon.root ? [daemon.root] : [])].map(real))
    if (!isResettableDataDir(dataDir, keep, isWindows())) throw new Error(`${daemon.name} has no data directory that can be reset`)
    await this.execMiseDaemons(workspace, ['stop', daemon.id], false)
    await rm(dataDir, { recursive: true, force: true })
    await this.execMiseDaemons(workspace, ['start', daemon.id], true)
    return `Reset data of ${daemon.id} and started it again`
  }

  async runAll(workspaceId: string | undefined, action: 'start' | 'stop', state: DaemonsState): Promise<string> {
    const { workspace, root } = await this.context(workspaceId)
    const project = state.daemons.filter((daemon) => daemon.namespace !== GLOBAL_NAMESPACE)
    const pitchforkIds = project
      .filter((daemon) => daemon.kind === 'pitchfork' && isDaemonActive(daemon) === (action === 'stop'))
      .map((daemon) => daemon.id)
    const errors: string[] = []
    const attempt = async (run: () => Promise<unknown>) => {
      try {
        await run()
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error))
      }
    }
    const autoStart = action === 'start'
    if (project.some((daemon) => daemon.kind === 'mise')) await attempt(() => this.execMiseDaemons(workspace, [action], autoStart))
    if (pitchforkIds.length && state.pitchfork) await attempt(() => this.execPitchfork(workspace, state.pitchfork as PitchforkBinaryView, [action, ...pitchforkIds], { autoStart, cwd: root }))
    if (errors.length) throw new Error(errors.join(' '))
    return `mise daemons ${action}`
  }

  logsCommand(workspace: WorkspaceInfo, daemon: DaemonView, pitchfork: PitchforkBinaryView | undefined): { program: string; args: string[]; display: string } | undefined {
    if (pitchfork?.supported) {
      const args = ['logs', daemon.id, '-n', '200', '--tail']
      return { program: pitchfork.path, args, display: formatCommand(pitchfork.path, args) }
    }
    const binary = this.runtime.binaryInfo(workspace)
    if (daemon.kind !== 'mise' || !binary.path) return undefined
    const args = ['daemons', 'logs', daemon.id, '-n', '200', '--tail']
    return { program: binary.path, args, display: formatCommand(binary.path, args) }
  }

  tuiCommand(workspace: WorkspaceInfo, pitchfork: PitchforkBinaryView | undefined): { program: string; args: string[]; display: string } | undefined {
    if (pitchfork?.supported) {
      const args = ['tui']
      return { program: pitchfork.path, args, display: formatCommand(pitchfork.path, args) }
    }
    const binary = this.runtime.binaryInfo(workspace)
    if (!binary.path) return undefined
    const args = ['daemons', 'tui']
    return { program: binary.path, args, display: formatCommand(binary.path, args) }
  }

  async sessionRoots(workspaceId: string | undefined): Promise<Map<string, { daemons: string[]; register: boolean }> | undefined> {
    const { workspace, root } = await this.context(workspaceId)
    const roots = new Map<string, { daemons: string[]; register: boolean }>()
    const add = (projectRoot: string, daemons: string[], register: boolean) => {
      if (!daemons.length) return
      const entry = roots.get(projectRoot) ?? { daemons: [], register: false }
      entry.daemons.push(...daemons)
      entry.register ||= register
      roots.set(projectRoot, entry)
    }
    try {
      if (await this.supportsMiseDaemons(workspace)) {
        const entries = await this.runtime.execMiseJson<MiseDaemonEntry[]>(workspace, ['-C', root, 'daemons', 'ls', '--json'])
        const bySource = new Map<string, { root: string; source: string; names: string[] }>()
        for (const daemon of entries) {
          if (!daemon.root || !daemon.source) continue
          const key = JSON.stringify([daemon.root, daemon.source])
          const existing = bySource.get(key) ?? { root: expandPath(daemon.root), source: expandPath(daemon.source), names: [] }
          existing.names.push(daemon.name)
          bySource.set(key, existing)
        }
        for (const entry of bySource.values()) {
          const config = parseToml(await readText(entry.source))
          const declared = sessionDaemons(config, entry.names).map((name) => `${entry.source}#${name}`)
          add(entry.root, declared, declared.some((name) => /:start(,stop)?$/.test(name)))
        }
      }
      for (const file of pitchforkConfigCandidates(root, '').filter((candidate) => existsSync(candidate))) {
        const config = parseToml(await readText(file))
        add(pitchforkProjectDir(file), sessionDaemons(config).map((name) => `${file}#${name}`), false)
      }
    } catch (error) {
      this.runtime.log('warn', `Could not read session daemons: ${String(error)}`)
      return undefined
    }
    return roots
  }

  async enterSession(workspaceId: string | undefined, root: string, pitchfork: PitchforkBinaryView, options: { register: boolean }): Promise<void> {
    const { workspace } = await this.context(workspaceId)
    if (options.register) {
      try {
        await this.runtime.execMise(workspace, ['-C', root, 'daemons', 'register'], { env: { ...pitchforkEnv(true) }, cache: false })
      } catch (error) {
        this.runtime.log('warn', `Could not register daemons of ${root}: ${String(error)}`)
      }
    }
    await this.execPitchfork(workspace, pitchfork, ['project', 'enter', '--pid', String(process.pid), '--directory', root], { cwd: root, autoStart: true })
  }

  async leaveSession(workspaceId: string | undefined, root: string, pitchfork: PitchforkBinaryView): Promise<void> {
    const { workspace } = await this.context(workspaceId)
    await this.execPitchfork(workspace, pitchfork, ['project', 'leave', '--pid', String(process.pid), '--directory', root], { cwd: root })
  }
}

function toSharedServers(entries: SharedServerEntry[], listed: PitchforkListEntry[] | undefined): DaemonView[] {
  const live = new Map((listed ?? []).map((entry) => [entry.id, entry]))
  return entries.map((entry) => {
    const state = live.get(entry.id)
    return {
      id: entry.id,
      name: entry.name,
      namespace: namespaceOf(entry.id),
      kind: 'provider',
      status: state?.status ?? entry.status,
      pid: state?.pid ?? undefined,
      port: portOf(state) ?? entry.port ?? undefined,
      error: state?.error ?? undefined,
      preset: entry.preset ?? undefined,
      source: entry.source ?? undefined,
      dataDir: entry.data_dir ?? undefined,
      disabled: state?.disabled ?? false,
    }
  })
}
