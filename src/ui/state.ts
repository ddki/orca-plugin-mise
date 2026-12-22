import { atom, plugin, read, set, shell } from 'orca'
import { translateString } from '../i18n'
import { localeAtom, plural, tr } from './i18n'
import type {
  PluginRequestInput,
  PluginRequestOutput,
  PluginRequests,
} from 'orca'
import type {
  AffectedTaskChoice,
  BootstrapSectionView,
  ConfigProblem,
  DaemonsState,
  DashboardData,
  EnvView,
  ExtensionConfigReport,
  LockfileReport,
  LogLine,
  MiseAffectedSelection,
  MiseBootstrapPlan,
  MiseProject,
  MiseProjectChecksReport,
  MiseProjectsData,
  MiseSettingView,
  MiseToolInfo,
  MiseToolUpdate,
  MiseVersionInfo,
  MiseUpdateInfo,
  RegistryEntry,
  TaskCacheInfo,
  TaskGraphNode,
  TaskInfo,
  TaskSummary,
  TaskTemplateInfo,
  TaskValidation,
  ToolJobView,
  ToolSearchResult,
  ToolView,
} from '../core/types'

export type TabId = 'tools' | 'tasks' | 'env' | 'daemons' | 'bootstrap' | 'projects' | 'settings'
export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

export type Notice = { text: string; tone: Tone }

export const dashboard = atom<DashboardData | null>(null)
export const dashboardLoading = atom(false)
export const activeTab = atom<TabId>('activeTab', 'tools', { persist: 'plugin' })
export const selectedWorkspaceId = atom('selectedWorkspaceId', '', { persist: 'plugin' })
export const notice = atom<Notice | null>(null)

export const tools = atom<ToolView[]>([])
export const toolsAll = atom('toolsAll', false, { persist: 'plugin' })
export const toolsGroupBySource = atom('toolsGroupBySource', true, { persist: 'plugin' })
export const toolsLoading = atom(false)
export const toolsError = atom<string | null>(null)
export const toolJobs = atom<ToolJobView[]>([])
export const toolLogId = atom<string | null>(null)
export const toolLogAnchor = atom<string | null>(null)
export const toolsSearch = atom('')
export const toolsUpdatedAt = atom(0)
export const toolSelected = atom<string | null>(null)
export const toolInfo = atom<{
  info: MiseToolInfo | null
  website?: string
  bins?: string[]
  binPaths?: string[]
  error?: string
} | null>(null)
export const toolInfoLoading = atom(false)
export const outdatedTools = atom<MiseToolUpdate[]>([])
export const outdatedLoading = atom(false)
export const outdatedLoaded = atom(false)
export const registryQuery = atom('')
export const registryEntries = atom<RegistryEntry[]>([])
export const registryTotal = atom(0)
export const registryLoading = atom(false)
export const toolFormOpen = atom(false)
export const toolFormQuery = atom('')
export const toolFormTool = atom('')
export const toolFormVersion = atom('')
export const toolFormGlobal = atom(false)
export const toolFormFile = atom('')
export const remoteVersions = atom<string[]>([])
export const remoteVersionsLoading = atom(false)
export const remoteVersionsNeedsTrust = atom(false)
export const toolSearchResults = atom<ToolSearchResult[]>([])
export const lockfileReport = atom<LockfileReport | null>(null)
export const lockfileLoading = atom(false)
export const lockfileBump = atom(false)

export const tasks = atom<TaskSummary[]>([])
export const tasksLoading = atom(false)
export const tasksError = atom<string | null>(null)
export const tasksIncludeHidden = atom('tasksIncludeHidden', true, { persist: 'plugin' })
export const tasksGroupByProject = atom('tasksGroupByProject', false, { persist: 'plugin' })
export const tasksSearch = atom('')
export const taskSelected = atom<string | null>(null)
export const taskInfo = atom<{
  info: TaskInfo | null
  cache?: TaskCacheInfo | null
  template?: TaskTemplateInfo | null
  error?: string
} | null>(null)
export const taskInfoLoading = atom(false)
export const taskFormOpen = atom(false)
export const taskFormMode = atom<'toml' | 'file'>('toml')
export const taskFormName = atom('')
export const taskFormDescription = atom('')
export const taskFormRun = atom('')
export const taskFormDepends = atom('')
export const taskFormUsage = atom('')
export const taskFormShebang = atom('#!/usr/bin/env bash')
export const taskFormFile = atom('')
export const taskArgValues = atom<Record<string, string>>({})
export const taskFlagValues = atom<Record<string, string>>({})
export const taskValidation = atom<TaskValidation | null>(null)
export const taskTemplates = atom<TaskTemplateInfo[]>([])
export const taskGraphOpen = atom(false)
export const taskGraph = atom<{ projects: MiseProject[]; tasks: TaskGraphNode[]; available: boolean } | null>(null)
export const taskGraphLoading = atom(false)
export const taskCache = atom<TaskCacheInfo[]>([])
export const taskAffected = atom<{
  selection?: MiseAffectedSelection
  choices: AffectedTaskChoice[]
  error?: string
  supported: boolean
} | null>(null)
export const taskAffectedLoading = atom(false)
export const taskExplain = atom<{ output: string; cacheKey?: string; error?: string } | null>(null)
export const taskExplainLoading = atom(false)
export const taskTemplatesOpen = atom(false)

export const envs = atom<EnvView[]>([])
export const envsLoading = atom(false)
export const envsError = atom<string | null>(null)
export const envSearch = atom('')
export const showEnvValues = atom('showEnvValues', false, { persist: 'plugin' })
export const envIncludeMonorepo = atom('envIncludeMonorepo', true, { persist: 'plugin' })
export const envPath = atom<string | undefined>(undefined)
export const envProjects = atom<Array<{ root: string; label: string; envs: EnvView[] }>>([])
export const envFormOpen = atom(false)
export const envFormName = atom('')
export const envFormValue = atom('')
export const envFormFile = atom('')

export const daemonsState = atom<DaemonsState | null>(null)
export const daemonsLoading = atom(false)
export const daemonsError = atom<string | null>(null)
export const daemonConfirmReset = atom<string | null>(null)
export const daemonLogs = atom<Record<string, string>>({})

export const bootstrapData = atom<{
  supported: boolean
  planSupported: boolean
  sections: BootstrapSectionView[]
  plan?: MiseBootstrapPlan
  error?: string
} | null>(null)
export const bootstrapLoading = atom(false)
export const bootstrapError = atom<string | null>(null)
export const bootstrapShowPending = atom(false)

export const projectsData = atom<(MiseProjectsData & { error?: string }) | null>(null)
export const projectsLoading = atom(false)
export const projectsError = atom<string | null>(null)
export const projectsSearch = atom('')
export const scanDirInput = atom('')
export const projectChecks = atom<MiseProjectChecksReport | null>(null)
export const projectChecksLoading = atom(false)
export const projectChecksError = atom<string | null>(null)

export const settingsData = atom<{
  settings: MiseSettingView[]
  version?: MiseVersionInfo
  update?: MiseUpdateInfo
  dirs?: Record<string, string | undefined>
  logs: LogLine[]
  features: Record<string, boolean>
} | null>(null)
export const settingsLoading = atom(false)
export const settingsError = atom<string | null>(null)
export const settingsSearch = atom('')
export const settingsEditOpen = atom(false)
export const settingsEditKey = atom('')
export const settingsEditValue = atom('')
export const settingsEditFile = atom('mise.toml')
export const diagnostics = atom<{
  configProblems: ConfigProblem[]
  taskValidation?: TaskValidation
  unparsed: string[]
  supported: boolean
} | null>(null)
export const diagnosticsLoading = atom(false)
export const extensionReport = atom<ExtensionConfigReport | null>(null)
export const extensionLoading = atom(false)
export const settingsExpandedLogs = atom(false)

export function currentWorkspaceId(): string | undefined {
  return read(selectedWorkspaceId) || undefined
}

export function setNotice(text: string, tone: Tone = 'neutral'): void {
  set(notice, { text: translateString(read(localeAtom), text), tone })
}

export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

export async function request<K extends keyof PluginRequests>(
  name: K,
  input: PluginRequestInput<K>,
  options: { timeoutMs?: number; quiet?: boolean } = {}
): Promise<PluginRequestOutput<K>> {
  try {
    return await plugin.request(name, stripUndefined(input) as PluginRequestInput<K>, { timeoutMs: options.timeoutMs ?? 30_000 })
  } catch (error) {
    if (!options.quiet) setNotice(errorText(error), 'danger')
    throw error
  }
}

/** Orca validates request inputs strictly; omitted optional fields must not be present as undefined. */
function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) return value.map((entry) => stripUndefined(entry)) as T
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry !== undefined) result[key] = stripUndefined(entry)
    }
    return result as T
  }
  return value
}

export async function action(fn: () => Promise<void>): Promise<void> {
  try {
    await fn()
  } catch (error) {
    setNotice(errorText(error), 'danger')
  }
}

/** Explicitly trust the workspace's mise config files, then refresh the active tab. */
export async function trustWorkspaceConfigs(): Promise<void> {
  const result = await request('mise.workspace.trust', { workspaceId: currentWorkspaceId() }, { timeoutMs: 120_000 })
  setNotice(result.message, result.errors.length ? 'warning' : 'success')
  await loadDashboardAndActiveTab()
}

export async function openExternal(url: string): Promise<void> {
  try {
    await shell.openExternal(url)
  } catch (error) {
    setNotice(errorText(error), 'danger')
  }
}

export async function loadDashboard(): Promise<void> {
  set(dashboardLoading, true)
  try {
    const data = await request('mise.dashboard', { workspaceId: currentWorkspaceId() }, { timeoutMs: 60_000 })
    set(dashboard, data)
    if (!read(selectedWorkspaceId) && data.workspace) set(selectedWorkspaceId, data.workspace.id)
  } catch {
    // notice already set
  } finally {
    set(dashboardLoading, false)
  }
}

let countsInFlight: { workspaceId: string; promise: Promise<void> } | undefined

export async function loadDashboardCounts(): Promise<void> {
  const current = read(dashboard)
  if (!current?.summaryPending || !current.workspace || !current.enabled || !current.mise.found || current.mise.needsApproval) return
  const workspaceId = current.workspace.id
  if (countsInFlight?.workspaceId === workspaceId) return countsInFlight.promise
  const promise = (async () => {
    try {
      const result = await request('mise.dashboard.counts', { workspaceId }, { timeoutMs: 120_000, quiet: true })
      const latest = read(dashboard)
      if (!latest || latest.workspace?.id !== workspaceId) return
      set(dashboard, { ...latest, counts: result.counts, summaryPending: false })
    } catch {
      // counts are non-critical; tabs still load their own data
    }
  })()
  countsInFlight = { workspaceId, promise }
  try {
    await promise
  } finally {
    if (countsInFlight?.promise === promise) countsInFlight = undefined
  }
}

export async function loadDashboardAndCounts(): Promise<void> {
  await loadDashboard()
  await loadDashboardCounts()
}

export async function loadDashboardAndActiveTab(): Promise<void> {
  await loadDashboard()
  const data = read(dashboard)
  if (data?.enabled && data.workspace && data.mise.found && !data.mise.needsApproval) {
    await loadTab(read(activeTab))
    await loadDashboardCounts()
  }
}

export async function loadTools(): Promise<void> {
  set(toolsLoading, true)
  set(toolsError, null)
  try {
    const result = await request(
      'mise.tools.list',
      { workspaceId: currentWorkspaceId(), all: read(toolsAll), includeMonorepo: true },
      { timeoutMs: 120_000 }
    )
    set(tools, result.tools)
    set(toolsUpdatedAt, result.updatedAt)
  } catch (error) {
    set(toolsError, errorText(error))
  } finally {
    set(toolsLoading, false)
  }
}

export async function loadLockfile(bump = false): Promise<void> {
  set(lockfileLoading, true)
  set(lockfileBump, bump)
  try {
    set(lockfileReport, await request('mise.tools.lockfile', { workspaceId: currentWorkspaceId(), bump }, { timeoutMs: 120_000 }))
  } catch {
    set(lockfileReport, null)
  } finally {
    set(lockfileLoading, false)
  }
}

export function upsertToolJob(job: ToolJobView): void {
  const current = read(toolJobs)
  const index = current.findIndex((entry) => entry.id === job.id)
  const previous = index >= 0 ? current[index] : undefined
  const next = index >= 0 ? current.map((entry) => (entry.id === job.id ? job : entry)) : [job, ...current]
  set(toolJobs, next.slice(0, 30))
  if (
    previous?.status === 'running' &&
    job.status !== 'running' &&
    (job.action === 'lock' || job.action === 'lockBump' || job.action === 'lockUpgrade')
  ) {
    void loadLockfile(false)
  }
}

export async function loadToolJobs(): Promise<void> {
  try {
    const result = await request('mise.tools.jobs', { workspaceId: currentWorkspaceId() }, { quiet: true })
    set(toolJobs, result.jobs)
    const logId = read(toolLogId)
    if (logId && !result.jobs.some((job) => job.id === logId)) {
      set(toolLogId, null)
      set(toolLogAnchor, null)
    }
  } catch {
    // background jobs are best-effort state
  }
}

export async function loadOutdated(bump = false): Promise<void> {
  set(outdatedLoading, true)
  try {
    const result = await request('mise.tools.outdated', { workspaceId: currentWorkspaceId(), bump }, { timeoutMs: 120_000 })
    set(outdatedTools, result.tools)
    set(outdatedLoaded, true)
    setNotice(
      result.tools.length
        ? plural('{count} update available', '{count} updates available', result.tools.length)
        : tr(bump ? 'No newer allowed versions found' : 'All tools are up to date'),
      result.tools.length ? 'warning' : 'success'
    )
  } catch {
    // notice set
  } finally {
    set(outdatedLoading, false)
  }
}

export async function loadTasks(): Promise<void> {
  set(tasksLoading, true)
  set(tasksError, null)
  try {
    const result = await request(
      'mise.tasks.list',
      {
        workspaceId: currentWorkspaceId(),
        includeHidden: read(tasksIncludeHidden),
        includeTemplates: true,
        includeValidation: true,
      },
      { timeoutMs: 120_000 }
    )
    set(tasks, result.tasks)
    set(tasksError, result.error ?? null)
    set(taskValidation, result.validation ?? null)
    set(taskTemplates, result.templates ?? [])
    if (read(taskSelected) && !result.tasks.some((task) => task.name === read(taskSelected))) set(taskSelected, null)
  } catch (error) {
    set(tasksError, errorText(error))
  } finally {
    set(tasksLoading, false)
  }
}

export async function loadEnvs(): Promise<void> {
  set(envsLoading, true)
  set(envsError, null)
  try {
    const result = await request(
      'mise.env.list',
      { workspaceId: currentWorkspaceId(), includeMonorepo: read(envIncludeMonorepo) },
      { timeoutMs: 120_000 }
    )
    set(envs, result.envs)
    set(envPath, result.pathValue)
    set(envProjects, result.projects ?? [])
  } catch (error) {
    set(envsError, errorText(error))
  } finally {
    set(envsLoading, false)
  }
}

export async function loadDaemons(): Promise<void> {
  set(daemonsLoading, true)
  set(daemonsError, null)
  try {
    set(daemonsState, await request('mise.daemons.list', { workspaceId: currentWorkspaceId() }, { timeoutMs: 120_000 }))
  } catch (error) {
    set(daemonsError, errorText(error))
  } finally {
    set(daemonsLoading, false)
  }
}

export async function loadBootstrap(): Promise<void> {
  set(bootstrapLoading, true)
  set(bootstrapError, null)
  try {
    set(bootstrapData, await request('mise.bootstrap.status', { workspaceId: currentWorkspaceId() }, { timeoutMs: 120_000 }))
  } catch (error) {
    set(bootstrapError, errorText(error))
  } finally {
    set(bootstrapLoading, false)
  }
}

export async function loadProjects(): Promise<void> {
  set(projectsLoading, true)
  set(projectsError, null)
  try {
    set(projectsData, await request('mise.projects.list', { workspaceId: currentWorkspaceId() }, { timeoutMs: 120_000 }))
  } catch (error) {
    set(projectsError, errorText(error))
  } finally {
    set(projectsLoading, false)
  }
}

export async function loadSettings(): Promise<void> {
  set(settingsLoading, true)
  set(settingsError, null)
  try {
    set(settingsData, await request('mise.settings.list', { workspaceId: currentWorkspaceId() }, { timeoutMs: 120_000 }))
  } catch (error) {
    set(settingsError, errorText(error))
  } finally {
    set(settingsLoading, false)
  }
}

export async function loadDiagnostics(): Promise<void> {
  set(diagnosticsLoading, true)
  try {
    set(diagnostics, await request('mise.settings.diagnostics', { workspaceId: currentWorkspaceId() }, { timeoutMs: 120_000 }))
  } catch {
    set(diagnostics, null)
  } finally {
    set(diagnosticsLoading, false)
  }
}

export async function loadTab(tab: TabId): Promise<void> {
  switch (tab) {
    case 'tools':
      await loadTools()
      void loadToolJobs()
      if (!read(lockfileReport)) void loadLockfile(false)
      break
    case 'tasks':
      await loadTasks()
      break
    case 'env':
      await loadEnvs()
      break
    case 'daemons':
      await loadDaemons()
      break
    case 'bootstrap':
      await loadBootstrap()
      break
    case 'projects':
      await loadProjects()
      break
    case 'settings':
      await loadSettings()
      void loadDiagnostics()
      break
  }
}

export function refreshCurrentTab(): void {
  const tab = read(activeTab)
  void (async () => {
    await loadDashboard()
    await loadTab(tab)
    await loadDashboardCounts()
  })()
}
