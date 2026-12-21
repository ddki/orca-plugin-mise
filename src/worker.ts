// The mise plugin worker. It runs on the local machine, shells out to the mise
// (and pitchfork) CLI, and serves the panel through typed plugin requests.
import { watch, type FSWatcher } from 'node:fs'
import path from 'node:path'
import type { OrcaWorkerApi, PanelRequestContext } from 'orca/worker'
import type { PluginRequestInput, PluginRequestOutput, PluginRequests } from 'orca'
import { BootstrapService } from './core/bootstrap'
import { DaemonsService, groupDaemons, isDaemonActive, isDaemonFailed, newlyFailedDaemons, summarizeDaemons } from './core/daemons'
import { configFileCandidates, explainConfigProblems, findMisercFiles, findUnparsedConfigs } from './core/diagnostics'
import { EnvService, findEnvVarLine } from './core/env'
import { configureExtensions } from './core/extensions'
import { formatCommand, isWindows, stopMiseMcpServers } from './core/process'
import { ProjectsService } from './core/projects'
import {
  RuntimeState,
  STORAGE_KEYS,
  cleanErrorOutput,
  compareVersionTuple,
  errorMessage,
  isNewerVersion,
  parseMiseVersion,
  MIN_MISE_VERSION,
  MIN_MISE_VERSION_FOR_AFFECTED_TASKS,
  MIN_MISE_VERSION_FOR_BOOTSTRAP,
  MIN_MISE_VERSION_FOR_BOOTSTRAP_PLAN,
  MIN_MISE_VERSION_FOR_CONFIG_EXPLAIN,
  MIN_MISE_VERSION_FOR_LOCKFILE_LENSES,
  MIN_MISE_VERSION_FOR_PROJECT_CHECKS,
  MIN_MISE_VERSION_FOR_TASK_CACHE,
  MIN_MISE_VERSION_FOR_TASKS_VALIDATE,
  MIN_MISE_VERSION_FOR_UPGRADE_NO_PRUNE,
  WorkspaceBinaryNotApprovedError,
} from './core/runtime'
import { TasksService, buildAffectedRunFlags } from './core/tasks'
import { ToolsService, getMissingTools } from './core/tools'
import { openTerminal, openTerminalProgram } from './core/terminal'
import type {
  ConfigProblem,
  DaemonView,
  DashboardData,
  MiseBinaryInfo,
  MiseSettingView,
  MiseTask,
  MiseVersionInfo,
  TaskValidation,
  ToolAction,
  ToolJobView,
  WorkspaceInfo,
} from './core/types'
import { displayPath, exists, expandPath, isMiseConfigPath, readText, toWebUrl } from './core/workspace'
import { openExternal as openExternalFromWorker } from './core/terminal'
import { localizeMessageFields, translateString } from './i18n'
import './protocol'

type HandlerMap = Map<string, (input: unknown, context?: PanelRequestContext) => Promise<unknown>>

const statusIntervalMs = 20_000

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  const runtime = new RuntimeState(orca)
  await runtime.init()
  const tools = new ToolsService(runtime, (workspaceId) => workspaceAndRoot(workspaceId))
  const tasks = new TasksService(runtime, (workspaceId) => workspaceAndRoot(workspaceId))
  const envs = new EnvService(runtime, (workspaceId) => workspaceAndRoot(workspaceId))
  const daemons = new DaemonsService(runtime, tools, (workspaceId) => workspaceAndRoot(workspaceId))
  const bootstrap = new BootstrapService(runtime, (workspaceId) => workspaceAndRoot(workspaceId))
  const projects = new ProjectsService(runtime, (workspaceId) => workspaceAndRoot(workspaceId))
  const handlers: HandlerMap = new Map()
  const lastDaemonStatus = new Map<string, Map<string, string>>()
  const daemonStates = new Map<string, import('./core/types').DaemonsState>()
  const activeSessions = new Set<string>()
  let timer: ReturnType<typeof setInterval> | undefined
  let envRefresh: ReturnType<typeof setInterval> | undefined
  let lastPendingToolsNotice = ''
  let watchers: FSWatcher[] = []
  let watchedWorkspace = ''
  let watchDebounce: ReturnType<typeof setTimeout> | undefined
  let autoConfiguredWorkspaces = new Set<string>()
  let disposed = false

  const register = <K extends keyof PluginRequests>(
    name: K,
    fn: (input: PluginRequestInput<K>, context: PanelRequestContext) => Promise<PluginRequestOutput<K>>
  ): void => {
    const wrapped = async (input: PluginRequestInput<K>, context: PanelRequestContext): Promise<PluginRequestOutput<K>> => {
      try {
        const answer = await fn(input, context)
        return localizeMessageFields(stripUndefined(answer), runtime.locale) as PluginRequestOutput<K>
      } catch (error) {
        if (error instanceof Error) error.message = translateString(runtime.locale, error.message)
        throw error
      }
    }
    handlers.set(name, wrapped as (input: unknown, context?: PanelRequestContext) => Promise<unknown>)
    orca.panels.handle(name, wrapped)
  }
  const call = async <K extends keyof PluginRequests>(
    name: K,
    input: PluginRequestInput<K>
  ): Promise<PluginRequestOutput<K>> => {
    const fn = handlers.get(name)
    if (!fn) throw new Error(`Unknown handler ${String(name)}`)
    return (await fn(input)) as PluginRequestOutput<K>
  }

  async function workspaceAndRoot(workspaceId?: string): Promise<{ workspace: WorkspaceInfo | null; root: string }> {
    const workspace = await runtime.resolveWorkspace(workspaceId)
    if (!workspace) return { workspace: null, root: '' }
    if (!workspace.local) throw new Error(`Workspace "${workspace.name}" is on ${workspace.hostId ?? 'another host'}; mise can only run on the local machine`)
    return { workspace, root: path.resolve(workspace.path) }
  }

  function postEvent(event: string, payload: unknown): void {
    try {
      orca.panels.post(event as never, localizeMessageFields(stripUndefined(payload), runtime.locale) as never)
    } catch (error) {
      runtime.log('warn', `Could not post ${event}: ${String(error)}`)
    }
  }

  async function miseCommand(workspace: WorkspaceInfo, args: string[]): Promise<string> {
    const binary = runtime.binaryInfo(workspace)
    if (!binary.found || !binary.path) throw new Error(binary.error ?? 'mise binary not found')
    if (binary.needsApproval) throw new WorkspaceBinaryNotApprovedError(binary)
    return formatCommand(binary.path, args)
  }

  async function runInTerminal(
    workspace: WorkspaceInfo,
    title: string,
    args: string[],
    options: { program?: string; displayArgs?: string[]; cwd?: string } = {}
  ): Promise<{ terminalId: string; command: string; message: string }> {
    let handle: { terminalId: string; command: string }
    if (options.program) {
      handle = await openTerminalProgram(runtime.orca, workspace, title, options.program, options.displayArgs ?? [])
    } else {
      const binary = runtime.binaryInfo(workspace)
      if (!binary.found || !binary.path) throw new Error(binary.error ?? 'mise binary not found')
      if (binary.needsApproval) throw new WorkspaceBinaryNotApprovedError(binary)
      const display = formatCommand(binary.path, args)
      handle = await openTerminal(runtime.orca, workspace, title, display)
    }
    return { ...handle, message: `Running: ${handle.command}` }
  }

  async function openPath(workspace: WorkspaceInfo, filePath: string, line?: number): Promise<{ opened: boolean; message: string }> {
    if (!runtime.orca.host.has('editor.open')) return { opened: false, message: 'This Orca version cannot open editor tabs from a plugin' }
    const expanded = expandPath(filePath)
    const absolute = path.isAbsolute(expanded) ? expanded : path.resolve(workspace.path, expanded)
    const relative = path.relative(path.resolve(workspace.path), absolute)
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      return { opened: false, message: `File is outside the workspace: ${absolute}` }
    }
    try {
      await runtime.orca.host.call('editor.open', { workspaceId: workspace.id, path: relative })
      return { opened: true, message: `Opened ${displayPath(absolute, workspace.path)}${line ? `:${line}` : ''}` }
    } catch (error) {
      return { opened: false, message: errorMessage(error) }
    }
  }

  async function runUpdateInTerminal(workspace: WorkspaceInfo): Promise<{
    terminalId?: string
    command: string
    message: string
    helpUrl?: string
  }> {
    const update = await runtime.updateInfo(workspace).catch(() => undefined)
    const stopped = await stopMiseMcpServers().catch(() => 0)
    if (stopped > 0) runtime.log('info', `Stopped ${stopped} mise MCP server process(es) so the update can replace the binary`)
    if (!update || update.selfUpdateAvailable) {
      const handle = await runInTerminal(workspace, 'mise self-update', update?.command ?? ['self-update', '-y'])
      runtime.invalidate()
      return { terminalId: handle.terminalId, command: handle.command, message: handle.message }
    }
    if (update.commandText) {
      const handle = await openTerminal(runtime.orca, workspace, update.label ?? 'Update mise', update.commandText)
      runtime.invalidate()
      return {
        terminalId: handle.terminalId,
        command: handle.command,
        message: runtime.t('Running: {command}', { command: handle.command }),
      }
    }
    if (update.command?.length) {
      const [program, ...args] = update.command
      const command = formatCommand(program as string, args)
      const handle = await openTerminal(runtime.orca, workspace, update.label ?? 'Update mise', command)
      runtime.invalidate()
      return {
        terminalId: handle.terminalId,
        command: handle.command,
        message: runtime.t('Running: {command}', { command: handle.command }),
      }
    }
    return {
      command: '',
      message: runtime.t('mise cannot self-update here. Update it with your package manager (see {url}).', { url: update.helpUrl }),
      helpUrl: update.helpUrl,
    }
  }

  // --- dashboard -----------------------------------------------------------

  async function buildDashboard(workspaceId?: string): Promise<DashboardData> {
    const enabled = runtime.settings.boolean('enable')
    const workspaces = await runtime.workspaces.list()
    const workspace = await runtime.resolveWorkspace(workspaceId)
    const mise = runtime.binaryInfo(workspace)
    const result: DashboardData = {
      enabled,
      workspace,
      workspaces,
      mise,
      counts: {
        tools: 0,
        missingTools: 0,
        tasks: 0,
        env: 0,
        daemonsRunning: 0,
        daemonsFailed: 0,
        bootstrapPending: 0,
      },
      flags: { hasMiseToml: false, hasTasks: false, hasDaemons: false, hasBootstrap: false, misercFound: false },
      problems: { unparsedConfigs: [], untrustedConfigs: [], taskErrors: 0 },
      ignoredVersion: runtime.ignoredVersion,
    }
    if (!enabled || !workspace || !mise.found || mise.needsApproval) {
      if (workspace?.local) {
        const [unparsedConfigs, misercFiles, miseToml] = await Promise.all([
          findUnparsedConfigs(runtime, workspace).catch(() => []),
          findMisercFiles(workspace.path).catch(() => []),
          hasMiseToml(workspace.path),
        ])
        result.problems.unparsedConfigs = unparsedConfigs
        result.flags.misercFound = misercFiles.length > 0
        result.flags.hasMiseToml = miseToml
      }
      if (mise.needsApproval) result.message = 'Approve the mise binary inside this workspace before running it.'
      else if (!mise.found) result.message = mise.error ?? 'mise binary not found'
      return result
    }
    if (!workspace.local) {
      result.message = `Workspace "${workspace.name}" is on ${workspace.hostId ?? 'another host'}; running mise requires a local workspace.`
      return result
    }
    // Fast dashboard path: only the data needed to paint the header, warnings
    // and tabs. Slow overview counts load in a separate request once the panel
    // has painted (and the active tab request can run alongside it).
    const [untrustedResult, versionResult, updateInfo, flagResults, unparsedResult] = await Promise.all([
      runtime.untrustedConfigs(workspace).catch(() => [] as string[]),
      runtime.version(workspace).catch((error) => {
        result.mise.error = errorMessage(error)
        return undefined
      }),
      runtime.updateInfo(workspace).catch(() => undefined),
      Promise.all([findMisercFiles(workspace.path).catch(() => []), hasMiseToml(workspace.path), configDeclaresBootstrap(workspace.path)]),
      findUnparsedConfigs(runtime, workspace).catch(() => [] as string[]),
    ])
    const [misercFiles, miseToml, declaresBootstrap] = flagResults
    let untrusted = untrustedResult
    if (untrusted.length && runtime.settings.boolean('automaticallyTrustMiseConfigFiles') && !(await runtime.isParanoid(workspace))) {
      try {
        for (const file of untrusted) {
          await runtime.execMise(workspace, ['trust', file], { setMiseEnv: false, cache: false })
        }
        untrusted = []
        runtime.invalidate()
      } catch (error) {
        runtime.log('warn', `Could not auto-trust config files: ${errorMessage(error)}`)
      }
    }
    result.problems.untrustedConfigs = untrusted
    result.problems.unparsedConfigs = unparsedResult
    if (versionResult) {
      result.version = versionResult
      if (versionResult.newVersionAvailable) result.update = updateInfo
    }
    result.flags.misercFound = misercFiles.length > 0
    result.flags.hasMiseToml = miseToml
    result.flags.hasBootstrap = declaresBootstrap
    result.summaryPending = true
    return result
  }

  async function buildCounts(workspaceId?: string): Promise<DashboardData['counts']> {
    const counts: DashboardData['counts'] = {
      tools: 0,
      missingTools: 0,
      tasks: 0,
      env: 0,
      daemonsRunning: 0,
      daemonsFailed: 0,
      bootstrapPending: 0,
    }
    if (!runtime.settings.boolean('enable')) return counts
    const workspace = await runtime.resolveWorkspace(workspaceId)
    const mise = runtime.binaryInfo(workspace)
    if (!workspace?.local || !mise.found || mise.needsApproval) return counts
    const [toolList, taskList, envList, daemonState] = await Promise.allSettled([
      tools.list(workspaceId, { all: false, includeMonorepo: false }),
      tasks.list(workspaceId, { includeHidden: true, includeDetails: false }),
      envs.list(workspaceId, false),
      daemons.load(workspaceId),
    ])
    if (toolList.status === 'fulfilled') {
      counts.tools = toolList.value.length
      counts.missingTools = getMissingTools(toolList.value).length
    }
    if (taskList.status === 'fulfilled') {
      counts.tasks = taskList.value.tasks.length
    }
    if (envList.status === 'fulfilled') {
      counts.env = envList.value.envs.length
    }
    if (daemonState.status === 'fulfilled') {
      daemonStates.set(workspace.id, daemonState.value)
      const summary = summarizeDaemons(daemonState.value.daemons)
      counts.daemonsRunning = summary.running
      counts.daemonsFailed = summary.failed
    }
    return counts
  }

  async function hasMiseToml(root: string): Promise<boolean> {
    const candidates = ['mise.toml', '.mise.toml', 'mise.local.toml', 'mise/config.toml', '.mise/config.toml', '.config/mise/config.toml', 'pitchfork.toml']
    const present = await Promise.all(candidates.map((name) => exists(path.join(root, name))))
    return present.some(Boolean)
  }

  async function configDeclaresBootstrap(root: string): Promise<boolean> {
    const names = ['mise.toml', '.mise.toml', 'mise.local.toml', 'mise/config.toml', '.mise/config.toml', '.config/mise/config.toml']
    const results = await Promise.all(
      names.map(async (name) => {
        const candidate = path.join(root, name)
        if (!(await exists(candidate))) return false
        try {
          const text = await readText(candidate)
          return /^\s*\[(?:bootstrap|dotfiles)\b/m.test(text) || /\bbootstrap\./.test(text)
        } catch {
          // unreadable files are reported elsewhere
          return false
        }
      })
    )
    return results.some(Boolean)
  }

  function closeWatchers(): void {
    for (const watcher of watchers) {
      try {
        watcher.close()
      } catch {
        // already closed
      }
    }
    watchers = []
    watchedWorkspace = ''
    if (watchDebounce) {
      clearTimeout(watchDebounce)
      watchDebounce = undefined
    }
  }

  /**
   * Watch the config files mise reads (and file task folders) so panels reload
   * when a user edits mise.toml, .tool-versions, a file task or an env file,
   * like mise-vscode's file watcher. Only relevant paths trigger a reload.
   */
  async function setupFileWatcher(workspace: WorkspaceInfo | null): Promise<void> {
    if (!workspace?.local || disposed) {
      closeWatchers()
      return
    }
    if (watchedWorkspace === workspace.path && watchers.length) return
    closeWatchers()
    watchedWorkspace = workspace.path
    const root = path.resolve(workspace.path)
    const configFiles = await configFileCandidates(runtime, workspace).catch(() => [] as string[])
    const misercFiles = await findMisercFiles(root).catch(() => [] as string[])
    if (disposed) {
      closeWatchers()
      return
    }
    const rootRelevant = /(?:^\.?mise(?:\.[\w-]+)*\.toml$|^\.tool-versions$|^mise(?:\.[\w-]+)*\.lock$|^pitchfork(?:\.local)?\.toml$|^\.miserc|^\.env(?:\.|$)|^\.(?:nvmrc|node-version|python-version|python-versions|ruby-version|java-version|go-version|terraform-version|packer-version|crystal-version|exenv-version|sdkmanrc|yarnrc)$|^go\.mod$|^Gemfile$|^main\.tf$|^mise-tasks$|^\.mise-tasks$|^mise$|^\.mise$|^\.config$|^config\.[\w-]+\.toml$)/i
    const taskDirs = ['mise-tasks', '.mise-tasks', 'mise/tasks', '.mise/tasks', '.config/mise/tasks', '.config/mise/conf.d', 'mise/conf.d']
    const trigger = (reason: string) => {
      if (watchDebounce) clearTimeout(watchDebounce)
      watchDebounce = setTimeout(() => {
        watchDebounce = undefined
        runtime.invalidate()
        daemons.forgetPitchfork()
        void (async () => {
          const current = await runtime.resolveWorkspace(workspace.id)
          if (current?.local) await runtime.envForWorkspace(current, { refresh: true }).catch(() => undefined)
          postEvent('mise.changed', { reason, workspaceId: workspace.id })
          await updateStatusBar()
        })()
      }, 350)
    }
    const addWatch = (target: string, recursive: boolean, filter: (filename: string | null) => boolean) => {
      if (disposed) return
      try {
        const watcher = watch(target, { recursive, persistent: false }, (_event, filename) => {
          if (disposed) return
          const name = typeof filename === 'string' ? filename : filename ? String(filename) : null
          if (filter(name)) trigger('config changed')
        })
        watcher.on('error', () => {
          // a watched file may be deleted/replaced; the next save recreates the watcher on refresh
        })
        watchers.push(watcher)
      } catch {
        // watching is best effort (permissions, network drives)
      }
    }
    for (const file of [...new Set([...configFiles, ...misercFiles])]) {
      if (!(await exists(file))) continue
      addWatch(file, false, () => true)
    }
    addWatch(root, false, (name) => name === null || rootRelevant.test(name))
    for (const dir of taskDirs) {
      const full = path.join(root, dir)
      if (await exists(full)) addWatch(full, true, () => true)
    }
  }

  async function onWorkspaceSideEffects(workspace: WorkspaceInfo | null, reason: string): Promise<void> {
    if (!workspace?.local || disposed) return
    void setupFileWatcher(workspace)
    if (runtime.settings.boolean('updateOpenTerminalsEnvAutomatically') && workspace.id) {
      void envs.applyToTerminals(workspace.id).catch(() => undefined)
    }
    if (runtime.settings.boolean('configureExtensionsAutomatically') && !autoConfiguredWorkspaces.has(workspace.id)) {
      autoConfiguredWorkspaces.add(workspace.id)
      try {
        const report = await configureExtensions(runtime, tools, workspace, workspace.id, { write: true })
        if (report.error) runtime.log('warn', `Automatic extension configuration failed: ${report.error}`)
      } catch (error) {
        runtime.log('warn', `Automatic extension configuration failed (${reason}): ${String(error)}`)
      }
    }
  }

  register('mise.dashboard', async ({ workspaceId }) => buildDashboard(workspaceId))
  register('mise.dashboard.counts', async ({ workspaceId }) => ({ counts: await buildCounts(workspaceId) }))

  register('mise.binary.approve', async ({ workspaceId, approve, binaryPath }) => {
    const workspace = await runtime.resolveWorkspace(workspaceId)
    const mise = runtime.approveBinary(workspace, approve, binaryPath)
    await runtime.storageSet(STORAGE_KEYS.approvedBinaries, runtime.approvedBinaries)
    runtime.log('info', approve ? `Approved workspace mise binary ${mise.path ?? ''}` : `Revoked workspace mise binary approval`)
    return { ok: true, mise }
  })

  register('mise.workspace.trust', async ({ workspaceId }) => {
    const { workspace, root } = await workspaceAndRoot(workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    const untrusted = await runtime.untrustedConfigs(workspace).catch(() => [] as string[])
    const files = [...new Set([...untrusted, ...(await configFileCandidates(runtime, workspace)), ...(await findMisercFiles(root))])]
    const trusted: string[] = []
    const errors: string[] = []
    for (const file of [...new Set(files)]) {
      try {
        await runtime.execMise(workspace, ['trust', file], { setMiseEnv: false, cache: false })
        trusted.push(file)
      } catch (error) {
        errors.push(`${displayPath(file, root)}: ${errorMessage(error)}`)
      }
    }
    runtime.invalidate()
    return {
      trusted,
      errors,
      message: trusted.length ? `Trusted ${trusted.length} config file${trusted.length === 1 ? '' : 's'}` : errors[0] ?? 'No mise config files found',
    }
  })

  register('mise.open', async ({ workspaceId, path: filePath, line }) => {
    const { workspace } = await workspaceAndRoot(workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    return openPath(workspace, filePath, line)
  })

  register('mise.refresh', async () => {
    runtime.invalidate()
    return { ok: true as const }
  })

  // --- tools -----------------------------------------------------------------

  register('mise.tools.list', async ({ workspaceId, all, includeMonorepo }) => ({
    tools: await tools.list(workspaceId, { all, includeMonorepo }),
    updatedAt: Date.now(),
  }))

  register('mise.tools.info', async ({ workspaceId, name }) => tools.info(workspaceId, name))

  register('mise.tools.registry', async ({ workspaceId, query, limit }) => tools.registry(workspaceId, query, limit))

  register('mise.tools.search', async ({ workspaceId, query }) => ({ results: await tools.search(workspaceId, query) }))

  register('mise.tools.remoteVersions', async ({ workspaceId, tool, yes }) => tools.remoteVersions(workspaceId, tool, yes))

  register('mise.tools.outdated', async ({ workspaceId, bump }) => ({ tools: await tools.outdated(workspaceId, bump) }))

  const toolJobs = new Map<string, ToolJobView>()
  let toolJobSeq = 0
  const MAX_TOOL_JOB_OUTPUT = 200_000

  function cloneToolJob(job: ToolJobView): ToolJobView {
    return { ...job }
  }

  function pruneToolJobs(): void {
    const finished = [...toolJobs.values()]
      .filter((job) => job.status !== 'running')
      .sort((a, b) => a.startedAt - b.startedAt)
    while (toolJobs.size > 25 && finished.length) {
      const oldest = finished.shift()
      if (oldest) toolJobs.delete(oldest.id)
    }
  }

  function appendToolJobOutput(job: ToolJobView, chunk: string): void {
    if (!chunk) return
    job.output += chunk
    if (job.output.length > MAX_TOOL_JOB_OUTPUT) {
      job.output = `…\n${job.output.slice(-MAX_TOOL_JOB_OUTPUT)}`
    }
  }

  async function startToolJob(input: PluginRequestInput<'mise.tools.jobStart'>): Promise<ToolJobView> {
    const { workspace, root } = await workspaceAndRoot(input.workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    const action = input.action as ToolAction
    if (action === 'selfUpdate') throw new Error('Use the mise update action in Settings to update mise')
    const supportsNoPrune = await runtime.supports(workspace, MIN_MISE_VERSION_FOR_UPGRADE_NO_PRUNE)
    const args = tools.buildActionArgs(action, input, root, runtime.settings.boolean('keepReplacedVersionOnUpgrade'), supportsNoPrune)
    const command = await miseCommand(workspace, args)
    pruneToolJobs()
    const job: ToolJobView = {
      id: `tool-job-${++toolJobSeq}-${Date.now()}`,
      workspaceId: workspace.id,
      action,
      tool: input.tool,
      label: action === 'installAll' ? 'mise install' : `mise ${action}${input.tool ? ` ${input.tool}` : ''}`,
      command,
      status: 'running',
      output: '',
      startedAt: Date.now(),
    }
    toolJobs.set(job.id, job)
    postEvent('mise.toolJob', { job: cloneToolJob(job) })
    let lastOutputEvent = 0
    const emit = (force = false) => {
      const now = Date.now()
      if (!force && now - lastOutputEvent < 250) return
      lastOutputEvent = now
      postEvent('mise.toolJob', { job: cloneToolJob(job) })
    }
    void (async () => {
      try {
        const result = await runtime.execMise(workspace, args, {
          cache: false,
          allowFailure: true,
          timeoutMs: 30 * 60 * 1000,
          onOutput: (chunk) => {
            appendToolJobOutput(job, chunk)
            emit(false)
          },
        })
        if (!job.output.trim()) appendToolJobOutput(job, `${result.stdout ?? ''}${result.stderr ?? ''}`)
        job.exitCode = result.code
        if (result.code === 0) {
          job.status = 'success'
          job.message = `Completed: ${job.command}`
        } else {
          job.status = 'error'
          job.message = cleanErrorOutput(result.stderr || result.stdout || `mise exited with code ${result.code}`)
        }
      } catch (error) {
        job.status = 'error'
        job.exitCode = job.exitCode ?? -1
        job.message = errorMessage(error)
        if (!job.output.trim()) appendToolJobOutput(job, job.message)
      } finally {
        job.endedAt = Date.now()
        runtime.invalidate()
        emit(true)
        postEvent('mise.notice', {
          text: job.message ?? (job.status === 'success' ? 'Done' : 'Failed'),
          tone: job.status === 'success' ? 'success' : 'danger',
        })
        postEvent('mise.changed', { reason: 'tool job finished', workspaceId: workspace.id })
      }
    })()
    return cloneToolJob(job)
  }

  register('mise.tools.jobStart', async (input) => ({ job: await startToolJob(input) }))
  register('mise.tools.jobs', async ({ workspaceId }) => ({
    jobs: [...toolJobs.values()]
      .filter((job) => !workspaceId || job.workspaceId === workspaceId)
      .sort((a, b) => b.startedAt - a.startedAt)
      .map(cloneToolJob),
  }))

  register('mise.tools.action', async (input) => {
    const { workspace, root } = await workspaceAndRoot(input.workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    const action = input.action as ToolAction
    if (action === 'selfUpdate') {
      const updated = await runUpdateInTerminal(workspace)
      return {
        ok: Boolean(updated.terminalId),
        terminalId: updated.terminalId,
        command: updated.command,
        message: updated.message,
      }
    }
    const supportsNoPrune = await runtime.supports(workspace, MIN_MISE_VERSION_FOR_UPGRADE_NO_PRUNE)
    const args = tools.buildActionArgs(action, input, root, runtime.settings.boolean('keepReplacedVersionOnUpgrade'), supportsNoPrune)
    if (action === 'fmt') {
      await runtime.execMise(workspace, args, { setMiseEnv: false, cache: false })
      runtime.invalidate()
      return { ok: true, message: 'Formatted mise config files' }
    }
    if (action === 'reshim') {
      await runtime.execMise(workspace, args, { setMiseEnv: false, cache: false })
      runtime.invalidate()
      return { ok: true, message: 'Rebuilt mise shims' }
    }
    if (action === 'doctor') {
      const output = await runtime.execMiseText(workspace, ['doctor'], { setMiseEnv: false, cache: false })
      return { ok: true, message: output || 'mise doctor finished' }
    }
    if (input.tool) await runtime.storageSet(STORAGE_KEYS.lastTool, input.tool)
    const title = action === 'installAll' ? 'mise install' : `mise ${action}${input.tool ? ` ${input.tool}` : ''}`
    const handle = await openTerminal(runtime.orca, workspace, title, await miseCommand(workspace, args))
    runtime.invalidate()
    return { ok: true, terminalId: handle.terminalId, command: handle.command, message: `Running: ${handle.command}` }
  })

  register('mise.tools.lockfile', async ({ workspaceId, bump }) => tools.lockfileReport(workspaceId, bump))

  // --- tasks -----------------------------------------------------------------

  register('mise.tasks.list', async ({ workspaceId, includeHidden, includeTemplates, includeValidation }) =>
    tasks.list(workspaceId, { includeHidden, includeTemplates, includeValidation })
  )

  register('mise.tasks.info', async ({ workspaceId, name }) => tasks.info(workspaceId, name))

  const runTaskRequest = async (input: {
    workspaceId?: string
    name: string
    args?: string[]
    runFlags?: string[]
    watch?: boolean
    cache?: 'default' | 'off' | 'force'
  }): Promise<{ terminalId?: string; command: string; message: string }> => {
    const { workspace } = await workspaceAndRoot(input.workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    const unparsed = await findUnparsedConfigs(runtime, workspace).catch(() => [])
    if (unparsed.length) {
      throw new Error(`Cannot ${input.watch ? 'watch' : 'run'} "${input.name}": a mise config file does not parse (${unparsed.map((file) => displayPath(file, workspace.path)).join(', ')})`)
    }
    const args = tasks.buildRunArgs(input)
    await runtime.storageSet(STORAGE_KEYS.lastTask, input.name)
    const handle = await runInTerminal(workspace, input.watch ? `watch ${input.name}` : `run ${input.name}`, args)
    runtime.invalidate()
    return { terminalId: handle.terminalId, command: handle.command, message: handle.message }
  }
  register('mise.tasks.run', async (input) => runTaskRequest(input))

  register('mise.tasks.explainCache', async ({ workspaceId, name }) => tasks.explainCache(workspaceId, name))

  register('mise.tasks.cache', async ({ workspaceId }) => ({ tasks: await tasks.cache(workspaceId) }))

  register('mise.tasks.clearCache', async ({ workspaceId, name }) => {
    const { workspace } = await workspaceAndRoot(workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    const handle = await runInTerminal(workspace, `clear cache ${name}`, ['cache', 'clear', '--task', name])
    runtime.invalidate()
    return { terminalId: handle.terminalId, command: handle.command, message: handle.message }
  })

  register('mise.tasks.createToml', async (input) => {
    const created = await tasks.createTomlTask(input.workspaceId, input)
    postEvent('mise.notice', { text: created.message, tone: 'success' })
    return created
  })

  register('mise.tasks.createFile', async (input) => {
    const created = await tasks.createFileTask(input.workspaceId, input)
    postEvent('mise.notice', { text: created.message, tone: 'success' })
    return created
  })

  register('mise.tasks.graph', async ({ workspaceId, includeHidden }) => tasks.graph(workspaceId, includeHidden ?? true))

  register('mise.tasks.affected', async ({ workspaceId, base }) => tasks.affected(workspaceId, base))

  register('mise.tasks.runAffected', async ({ workspaceId, task, base }) => {
    const { workspace } = await workspaceAndRoot(workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    if (!(await runtime.supports(workspace, MIN_MISE_VERSION_FOR_AFFECTED_TASKS))) throw new Error('Running affected tasks requires mise 2026.10.6 or later')
    const effectiveBase = base ?? runtime.settings.string('affectedBase')
    const args = ['run', ...buildAffectedRunFlags(effectiveBase), task]
    const handle = await runInTerminal(workspace, `affected ${task}`, args)
    runtime.invalidate()
    return { terminalId: handle.terminalId, command: handle.command, message: handle.message }
  })

  register('mise.tasks.validate', async ({ workspaceId }) => {
    const { workspace } = await workspaceAndRoot(workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    const supported = await runtime.supports(workspace, MIN_MISE_VERSION_FOR_TASKS_VALIDATE)
    if (!supported) return { supported: false, error: 'Requires mise 2025.11.4 or later' }
    return { supported: true, validation: await tasks.validate(workspaceId) }
  })

  register('mise.tasks.templateRefs', async ({ workspaceId, name }) => tasks.templateRefs(workspaceId, name))

  // --- environment -----------------------------------------------------------

  register('mise.env.list', async ({ workspaceId, includeMonorepo }) => envs.list(workspaceId, includeMonorepo))

  register('mise.env.definition', async ({ workspaceId, name, source }) => {
    const { workspace, root } = await workspaceAndRoot(workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    let target = source ? expandPath(source, root) : undefined
    let line: number | undefined
    if (target) {
      try {
        line = findEnvVarLine(await readText(target), name)
      } catch {
        // the file may be gone; still try opening it below
      }
    } else {
      const list = await envs.list(workspaceId, true, { includeUnparsed: false })
      const entry = list.envs.find((env) => env.name === name && env.source)
      if (entry?.source) {
        target = entry.source
        line = entry.line
      } else {
        const files = await configFileCandidates(runtime, workspace).catch(() => [] as string[])
        for (const file of files) {
          if (!/\.toml$/i.test(file)) continue
          try {
            const found = findEnvVarLine(await readText(file), name)
            if (found) {
              target = file
              line = found
              break
            }
          } catch {
            // try the next config
          }
        }
      }
    }
    if (!target) return { opened: false, message: `No definition found for ${name}` }
    return openPath(workspace, target, line)
  })

  register('mise.env.set', async (input) => {
    const { workspace } = await workspaceAndRoot(input.workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    const { args } = await envs.buildSetCommand(input.workspaceId, input)
    const handle = await runInTerminal(workspace, `set ${input.name}`, args)
    runtime.invalidate()
    return { terminalId: handle.terminalId, command: handle.command, message: handle.message }
  })

  register('mise.env.applyToTerminals', async ({ workspaceId }) => envs.applyToTerminals(workspaceId))

  register('mise.env.openTerminal', async ({ workspaceId }) => {
    const handle = await envs.openTerminalWithEnv(workspaceId)
    return { terminalId: handle.terminalId, command: handle.command, message: handle.message }
  })

  // --- daemons ---------------------------------------------------------------

  async function loadDaemons(workspaceId?: string): Promise<import('./core/types').DaemonsState> {
    const state = await daemons.load(workspaceId)
    const workspace = await runtime.resolveWorkspace(workspaceId)
    if (workspace) daemonStates.set(workspace.id, state)
    return state
  }

  register('mise.daemons.list', async ({ workspaceId }) => loadDaemons(workspaceId))

  register('mise.daemons.action', async ({ workspaceId, action, daemonId }) => {
    const { workspace, root } = await workspaceAndRoot(workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    if (action === 'tui') {
      const state = await loadDaemons(workspaceId)
      const command = daemons.tuiCommand(workspace, state.pitchfork)
      if (!command) throw new Error('mise binary not found')
      const handle = await openTerminal(runtime.orca, workspace, 'pitchfork', command.display)
      return { terminalId: handle.terminalId, command: handle.command, message: `Opened ${command.display}`, state }
    }
    const state = await loadDaemons(workspaceId)
    if (action === 'webUi') {
      const url = toWebUrl(state.webUi)
      if (!url) throw new Error('The pitchfork web UI is not served by the supervisor')
      return { message: `Open ${url}`, url, state }
    }
    const daemon = daemonId ? state.daemons.find((entry) => entry.id === daemonId) ?? state.sharedServers.find((entry) => entry.id === daemonId) : undefined
    if (!daemon) throw new Error('Choose a daemon first')
    if (action === 'start' || action === 'stop' || action === 'restart') {
      const command = await daemons.run(workspaceId, action, daemon, state.pitchfork)
      const nextState = await loadDaemons(workspaceId)
      return { message: `Running: ${command}`, command, state: nextState }
    }
    if (action === 'logs') {
      const command = daemons.logsCommand(workspace, daemon, state.pitchfork)
      if (!command) throw new Error('No logs command is available for this daemon')
      const handle = await openTerminal(runtime.orca, workspace, `logs ${daemon.name}`, command.display)
      return { terminalId: handle.terminalId, command: handle.command, message: `Following logs: ${command.display}`, state }
    }
    if (action === 'openUrl') {
      const url = toWebUrl(daemon.url)
      if (!url) throw new Error(`${daemon.name} has no URL`)
      return { message: `Open ${url}`, url, state }
    }
    if (action === 'revealData') {
      if (!daemon.dataDir) throw new Error(`${daemon.name} has no data directory`)
      return { message: `Data directory: ${daemon.dataDir}`, state }
    }
    if (action === 'resetData') {
      const folders = (await runtime.workspaces.list()).filter((entry) => entry.local).map((entry) => entry.path)
      const message = await daemons.resetData(workspaceId, daemon, folders)
      const nextState = await loadDaemons(workspaceId)
      return { message, state: nextState }
    }
    if (action === 'enable' || action === 'disable') {
      const message = await daemons.setEnabled(workspaceId, daemon, action === 'enable', state.pitchfork)
      const nextState = await loadDaemons(workspaceId)
      return { message: `Running: ${message}`, command: message, state: nextState }
    }
    throw new Error(`Unknown daemon action: ${String(action)}`)
  })

  register('mise.daemons.groupAction', async ({ workspaceId, action, name, kind }) => {
    const state = await loadDaemons(workspaceId)
    const group = state.groups.find((entry) => entry.name === name && entry.kind === kind)
    if (!group) throw new Error(`Unknown daemon group ${name}`)
    const members = groupDaemons(group, state.groups, state.daemons)
    const mapped = action === 'startGroup' ? 'start' : action === 'stopGroup' ? 'stop' : 'restart'
    const command = await daemons.runGroup(workspaceId, mapped, group, members, state.pitchfork)
    const nextState = await loadDaemons(workspaceId)
    return { message: `Running: ${command}`, command, state: nextState }
  })

  register('mise.daemons.all', async ({ workspaceId, action }) => {
    const state = await loadDaemons(workspaceId)
    const command = await daemons.runAll(workspaceId, action, state)
    const nextState = await loadDaemons(workspaceId)
    return { message: `Running: ${command}`, command, state: nextState }
  })

  // --- bootstrap -------------------------------------------------------------

  register('mise.bootstrap.status', async ({ workspaceId }) => bootstrap.status(workspaceId))

  register('mise.bootstrap.action', async ({ workspaceId, action }) => {
    const { workspace } = await workspaceAndRoot(workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    const args = bootstrap.actionArgs(action)
    const title = action === 'plan' ? 'mise bootstrap plan' : action === 'dryRun' ? 'mise bootstrap (dry run)' : 'mise bootstrap'
    const handle = await runInTerminal(workspace, title, args)
    return { terminalId: handle.terminalId, command: handle.command, message: handle.message }
  })

  // --- projects --------------------------------------------------------------

  register('mise.projects.list', async ({ workspaceId }) => projects.list(workspaceId))

  register('mise.projects.addScanDir', async ({ workspaceId, path: dir }) => {
    const { root } = await workspaceAndRoot(workspaceId)
    const expanded = expandPath(dir, root || undefined)
    if (!(await exists(expanded))) throw new Error(`Folder not found: ${expanded}`)
    const scanDirectories = await projects.addScanDirectory(expanded)
    return { scanDirectories, message: `Added scan folder ${expanded}` }
  })

  register('mise.projects.removeScanDir', async (_input) => {
    const scanDirectories = await projects.removeScanDirectory(_input.path)
    return { scanDirectories, message: `Removed scan folder ${_input.path}` }
  })

  register('mise.projects.checks', async ({ workspaceId }) => bootstrap.runProjectChecks(workspaceId))

  // --- settings / diagnostics ------------------------------------------------

  register('mise.settings.list', async ({ workspaceId }) => {
    const { workspace } = await workspaceAndRoot(workspaceId)
    let settings: MiseSettingView[] = []
    let version: MiseVersionInfo | undefined
    let update: import('./core/types').MiseUpdateInfo | undefined
    let dirs: Record<string, string | undefined> | undefined
    const usable = Boolean(workspace && runtime.binaryInfo(workspace).found && !runtime.binaryInfo(workspace).needsApproval)
    if (workspace && usable) {
      const [versionResult, updateResult, dirsResult, settingsResult] = await Promise.all([
        runtime.version(workspace).catch(() => undefined),
        runtime.updateInfo(workspace).catch(() => undefined),
        runtime.miseDirs(workspace).catch(() => undefined),
        runtime
          .execMiseJson<Record<string, unknown>>(workspace, ['settings', '--all', '--json-extended'])
          .catch((error) => {
            runtime.log('warn', `mise settings failed: ${String(error)}`)
            return undefined
          }),
      ])
      version = versionResult
      dirs = dirsResult
      if (settingsResult) settings = flattenSettings(settingsResult)
      if (version?.newVersionAvailable) update = updateResult
    }
    const features: Record<string, boolean> = {}
    if (workspace) {
      const tuple = version ? parseMiseVersion(version.current) : undefined
      for (const [name, minimum] of Object.entries({
        bootstrap: MIN_MISE_VERSION_FOR_BOOTSTRAP,
        bootstrapPlan: MIN_MISE_VERSION_FOR_BOOTSTRAP_PLAN,
        taskCache: MIN_MISE_VERSION_FOR_TASK_CACHE,
        tasksValidate: MIN_MISE_VERSION_FOR_TASKS_VALIDATE,
        projectChecks: MIN_MISE_VERSION_FOR_PROJECT_CHECKS,
        configExplain: MIN_MISE_VERSION_FOR_CONFIG_EXPLAIN,
        affectedTasks: MIN_MISE_VERSION_FOR_AFFECTED_TASKS,
        lockfile: MIN_MISE_VERSION_FOR_LOCKFILE_LENSES,
      })) {
        features[name] = Boolean(tuple && compareVersionTuple(tuple, minimum) >= 0)
      }
    }
    return { settings, version, update, dirs, logs: runtime.logs.slice(-200), features }
  })

  register('mise.settings.edit', async ({ workspaceId, key, value, file }) => {
    const { workspace, root } = await workspaceAndRoot(workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    const target = path.isAbsolute(file) ? file : path.resolve(root, file)
    const args = ['config', 'set', `settings.${key}`, value, '--file', target]
    const handle = await runInTerminal(workspace, `set ${key}`, args)
    runtime.invalidate()
    return { terminalId: handle.terminalId, command: handle.command, message: handle.message }
  })

  register('mise.settings.diagnostics', async ({ workspaceId }) => {
    const { workspace } = await workspaceAndRoot(workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    const explained = await explainConfigProblems(runtime, workspace)
    let taskValidation: TaskValidation | undefined
    if (runtime.settings.boolean('enableTaskDiagnostics')) {
      try {
        taskValidation = await tasks.validate(workspaceId)
      } catch {
        taskValidation = undefined
      }
    }
    return {
      configProblems: explained.configProblems,
      taskValidation,
      unparsed: explained.unparsed,
      supported: explained.supported,
    }
  })

  register('mise.settings.ignoreVersion', async ({ latest }) => {
    runtime.ignoredVersion = latest
    await runtime.storageSet(STORAGE_KEYS.ignoredVersion, latest)
    return { ok: true as const }
  })

  register('mise.settings.doctor', async ({ workspaceId }) => {
    const { workspace } = await workspaceAndRoot(workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    const output = await runtime.execMiseText(workspace, ['doctor'], { setMiseEnv: false, cache: false })
    return { output }
  })

  register('mise.settings.fmt', async ({ workspaceId }) => {
    const { workspace } = await workspaceAndRoot(workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    await runtime.execMise(workspace, ['fmt'], { setMiseEnv: false, cache: false })
    runtime.invalidate()
    return { command: 'mise fmt', message: 'Formatted mise config files' }
  })

  register('mise.settings.selfUpdate', async ({ workspaceId }) => {
    const { workspace } = await workspaceAndRoot(workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    return runUpdateInTerminal(workspace)
  })

  register('mise.extensions.configure', async ({ workspaceId, write, extensionId }) => {
    const { workspace } = await workspaceAndRoot(workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    const shouldWrite = write ?? runtime.settings.boolean('configureExtensionsAutomatically')
    return configureExtensions(runtime, tools, workspace, workspaceId, { write: shouldWrite, extensionId })
  })

  register('mise.logs', async () => ({
    logs: runtime.logs.slice(-200),
    version: await (async () => {
      const workspace = await runtime.resolveWorkspace()
      if (!workspace || !runtime.binaryInfo(workspace).found) return undefined
      return runtime.version(workspace).catch(() => undefined)
    })(),
  }))

  // --- status bar & background polling --------------------------------------

  async function updateStatusBar(): Promise<void> {
    if (!orca.host.has('statusBar.update')) return
    try {
      const workspace = await runtime.resolveWorkspace()
      const enabled = runtime.settings.boolean('enable')
      if (!enabled) {
        await orca.host.call('statusBar.update', { id: 'status', visible: false })
        await orca.host.call('statusBar.update', { id: 'daemons', visible: false })
        return
      }
      const binary = runtime.binaryInfo(workspace)
      let version: MiseVersionInfo | undefined
      if (workspace?.local && binary.found && !binary.needsApproval) version = await runtime.version(workspace).catch(() => undefined)
      let text = version?.current ? `mise ${version.current.split('.').slice(0, 2).join('.')}` : 'mise'
      let tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' = 'neutral'
      let tooltip = 'mise'
      if (!binary.found) {
        text = runtime.t('mise missing')
        tone = 'danger'
        tooltip = binary.error ?? runtime.t('mise binary not found')
      } else if (binary.needsApproval) {
        text = 'mise ?'
        tone = 'warning'
        tooltip = runtime.t('Approve the workspace mise binary in the mise panel')
      } else if (version) {
        tooltip = version.newVersionAvailable && version.latest
          ? runtime.t('mise {version} ({latest} available)', { version: version.current, latest: version.latest })
          : runtime.t('mise {version}', { version: version.current })
        if (version.newVersionAvailable && runtime.ignoredVersion !== version.latest) tone = 'warning'
      }
      await orca.host.call('statusBar.update', { id: 'status', text, icon: 'package', tone, tooltip, visible: true })
      const state = workspace ? daemonStates.get(workspace.id) : undefined
      const show = runtime.settings.boolean('showDaemonsInStatusBar') && state
      if (show && state) {
        const summary = summarizeDaemons(state.daemons)
        if (summary.running || summary.failed) {
          await orca.host.call('statusBar.update', {
            id: 'daemons',
            text: [
              summary.running ? runtime.tp('{count} daemon', '{count} daemons', summary.running) : '',
              summary.failed ? runtime.t('{failed} failed', { failed: summary.failed }) : '',
            ].filter(Boolean).join(' · '),
            icon: 'database',
            tone: summary.failed ? 'danger' : 'success',
            tooltip: runtime.t('mise daemons: {running} running, {failed} failed', { running: summary.running, failed: summary.failed }),
            visible: true,
          })
        } else {
          await orca.host.call('statusBar.update', { id: 'daemons', visible: false })
        }
      } else {
        await orca.host.call('statusBar.update', { id: 'daemons', visible: false })
      }
    } catch (error) {
      runtime.log('warn', `status bar update failed: ${String(error)}`)
    }
  }

  async function pollBackground(): Promise<void> {
    if (!runtime.settings.boolean('enable')) return
    const workspace = await runtime.resolveWorkspace()
    if (!workspace?.local) {
      await updateStatusBar()
      return
    }
    try {
      const state = await loadDaemons(undefined)
      const previous = lastDaemonStatus.get(workspace.id) ?? new Map<string, string>()
      if (runtime.settings.boolean('notifyDaemonFailures')) {
        for (const daemon of newlyFailedDaemons(previous, state.daemons)) {
          postEvent('mise.daemonsChanged', { state })
          await orca.host.call('notifications.show', {
            title: runtime.t('mise daemon failed: {name}', { name: daemon.name }),
            body: daemon.error ?? runtime.t('The daemon exited with an error. Open the mise panel → Daemons to see its logs or restart it.'),
          }).catch(() => undefined)
        }
      }
      lastDaemonStatus.set(workspace.id, new Map(state.daemons.map((daemon) => [daemon.id, daemon.status])))
      postEvent('mise.daemonsChanged', { state })
      const version = await runtime.version(workspace).catch(() => undefined)
      if (version?.newVersionAvailable && version.latest && runtime.settings.boolean('checkForNewMiseVersion') && runtime.ignoredVersion !== version.latest) {
        // shown as a status bar tone; the panel has the update actions
      }
      await updateStatusBar()
      if (runtime.settings.boolean('showNotificationIfMissingTools')) {
        const current = await tools.currentTools(workspace.id)
        const missing = getMissingTools(current)
        if (missing.length) {
          const key = `${workspace.id}:${missing.map((tool) => `${tool.name}@${tool.version}`).sort().join(',')}`
          if (key !== lastPendingToolsNotice) {
            lastPendingToolsNotice = key
            await orca.host.call('notifications.show', {
              title: runtime.tp('mise: {count} tool not installed', 'mise: {count} tools not installed', missing.length),
              body: runtime.t('{tools}. Open the mise panel → Tools to install them.', {
                tools: `${missing.slice(0, 5).map((tool) => tool.name).join(', ')}${missing.length > 5 ? '…' : ''}`,
              }),
            }).catch(() => undefined)
          }
        } else {
          lastPendingToolsNotice = ''
        }
      }
      const cached = await runtime.envForWorkspace(workspace).catch(() => ({}))
      if (!Object.keys(cached).length) await runtime.invalidate()
    } catch (error) {
      runtime.log('warn', `Background refresh failed: ${errorMessage(error)}`)
      await updateStatusBar()
    }
  }

  async function syncDaemonSessions(reason: string): Promise<void> {
    if (!runtime.settings.boolean('autoStartStopDaemons')) return
    const workspace = await runtime.resolveWorkspace()
    if (!workspace?.local) return
    try {
      const state = await loadDaemons(workspace.id)
      if (!state.pitchfork?.supported) return
      const roots = await daemons.sessionRoots(workspace.id)
      if (!roots) return
      for (const root of activeSessions) {
        if (!roots.has(root)) {
          await daemons.leaveSession(workspace.id, root, state.pitchfork).catch(() => undefined)
          activeSessions.delete(root)
        }
      }
      for (const [root, entry] of roots) {
        if (!activeSessions.has(root) && entry.daemons.length) {
          try {
            await daemons.enterSession(workspace.id, root, state.pitchfork, { register: entry.register })
            activeSessions.add(root)
            runtime.log('info', `Joined pitchfork session of ${root} (${reason})`)
          } catch (error) {
            runtime.log('warn', `Could not join pitchfork session of ${root}: ${String(error)}`)
          }
        }
      }
    } catch (error) {
      runtime.log('warn', `Daemon session sync failed: ${String(error)}`)
    }
  }

  const onWorkspaceChanged = async (): Promise<void> => {
    runtime.invalidate()
    daemons.forgetPitchfork()
    const workspace = await runtime.resolveWorkspace()
    if (workspace?.local) {
      void runtime.envForWorkspace(workspace, { refresh: true }).catch(() => undefined)
      void syncDaemonSessions('workspace change')
      void onWorkspaceSideEffects(workspace, 'workspace change')
    }
    postEvent('mise.changed', { reason: 'workspace changed', workspaceId: workspace?.id })
    await updateStatusBar()
  }

  orca.events.on('workspace.changed', () => {
    void onWorkspaceChanged()
  })
  orca.events.on('workspace.created', (payload) => {
    runtime.log('info', `Workspace created: ${payload.path}`)
    void onWorkspaceChanged()
  })
  orca.events.on('workspace.removed', (payload) => {
    runtime.log('info', `Workspace removed: ${String(payload.path ?? '')}`)
    void onWorkspaceChanged()
  })

  // --- hooks -----------------------------------------------------------------

  orca.hooks.on('agent.launch.before', (event, next) => {
    if (!runtime.settings.boolean('updateEnvAutomatically')) return
    const workspaceId = event.workspaceId ?? undefined
    const includePath = runtime.settings.boolean('updateEnvAutomaticallyIncludePath')
    const cached = runtime.cachedEnv(workspaceId)
    if (!cached) {
      // Warm the cache for the next launch; never delay this one past the hook deadline.
      if (workspaceId) {
        void runtime.resolveWorkspace(workspaceId).then((workspace) => runtime.envForWorkspace(workspace, { refresh: true })).catch(() => undefined)
      }
      return
    }
    const injected: Record<string, string> = {}
    for (const [key, value] of Object.entries(cached)) {
      if (!includePath && key.toLowerCase() === 'path') continue
      injected[key] = value
    }
    return next({ ...event, env: { ...event.env, ...injected } })
  })

  orca.hooks.on('editor.save.before', async (event, next) => {
    if (!runtime.settings.boolean('trustOwnEditsInParanoidMode')) return next(event)
    if (!runtime.settings.boolean('automaticallyTrustMiseConfigFiles')) return next(event)
    const file = event.path
    const looksRelevant = /\.toml$/i.test(file) || /\.env(\..*)?$/i.test(path.basename(file)) || /^\.miserc/.test(path.basename(file))
    if (!looksRelevant) return next(event)
    try {
      const workspace = await runtime.resolveWorkspace(event.workspaceId ?? undefined)
      if (workspace?.local) {
        const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 1200))
        await Promise.race([runtime.execMise(workspace, ['trust', file], { setMiseEnv: false, cache: false, timeoutMs: 1000 }), timeout])
      }
    } catch {
      // A slow trust call or an untrusted config must not block the save.
    }
    return next(event)
  })

  // --- commands --------------------------------------------------------------

  type CommandHandler = (args: unknown, context: { signal: AbortSignal }) => unknown | Promise<unknown>
  const argObject = (args: unknown): Record<string, unknown> => (args && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {})
  const stringArg = (args: unknown, key: string, fallback = ''): string => {
    const obj = argObject(args)
    const value = obj[key]
    return typeof value === 'string' ? value : fallback
  }
  const command = (id: string, handler: CommandHandler): void => {
    orca.commands.register(id, async (args, context) => {
      if (!runtime.settings.boolean('enable')) return runtime.t('mise plugin is disabled in settings')
      try {
        const result = stripUndefined(await handler(args, context)) ?? null
        return localizeMessageFields(result, runtime.locale)
      } catch (error) {
        const message = errorMessage(error)
        runtime.log('error', `${id}: ${message}`)
        if (error instanceof Error) error.message = translateString(runtime.locale, error.message)
        throw error
      }
    })
  }
  const focusTab = (tab: 'tools' | 'tasks' | 'env' | 'daemons' | 'bootstrap' | 'projects' | 'settings', message: string): string => {
    postEvent('mise.focusTab', { tab })
    return message
  }
  const requireName = (args: unknown, key: string, lastKey: string, prompt: string): string | undefined => {
    const direct = stringArg(args, key)
    if (direct) return direct
    return undefined
  }
  const lastStored = async (key: string): Promise<string> => runtime.storageGet<string>(key, '')

  const runTaskCommand = async (args: unknown, cache?: 'default' | 'off' | 'force', watch = false): Promise<string> => {
    const name = stringArg(args, 'name') || stringArg(args, 'task') || await lastStored(STORAGE_KEYS.lastTask)
    if (!name) return focusTab('tasks', 'Open the mise panel → Tasks to choose a task to run.')
    const taskArgs = Array.isArray(argObject(args).arguments) ? (argObject(args).arguments as unknown[]).map(String) : Array.isArray(argObject(args).args) ? (argObject(args).args as unknown[]).map(String) : []
    const runFlags = Array.isArray(argObject(args).runFlags) ? (argObject(args).runFlags as unknown[]).map(String) : []
    const result = await call('mise.tasks.run', { workspaceId: stringArg(args, 'workspaceId') || undefined, name, args: taskArgs, runFlags, watch, cache })
    return result.message
  }

  const daemonCommand = async (action: 'start' | 'stop' | 'restart' | 'logs' | 'openUrl' | 'revealData' | 'resetData' | 'enable' | 'disable', args: unknown): Promise<string> => {
    const daemonId = stringArg(args, 'daemonId') || stringArg(args, 'id') || stringArg(args, 'name')
    if (!daemonId) return focusTab('daemons', 'Open the mise panel → Daemons to choose a daemon.')
    const result = await call('mise.daemons.action', { action, daemonId, workspaceId: stringArg(args, 'workspaceId') || undefined })
    if (result.url) await openExternalFromWorker(result.url)
    return result.message
  }

  command('mise.refreshEntry', async () => {
    runtime.invalidate()
    postEvent('mise.changed', { reason: 'reload' })
    return 'Reloaded mise configuration'
  })
  command('mise.reloadConfiguration', async () => {
    runtime.invalidate()
    postEvent('mise.changed', { reason: 'reload' })
    return 'Reloaded mise configuration'
  })
  command('mise.openMenu', async () => {
    const [dashboard, counts] = await Promise.all([buildDashboard(), buildCounts()])
    const parts = [
      dashboard.version?.current ? `mise ${dashboard.version.current}` : 'mise',
      counts.tools ? runtime.tp('{count} tool', '{count} tools', counts.tools) : '',
      counts.missingTools ? runtime.t('{count} missing', { count: counts.missingTools }) : '',
      counts.tasks ? runtime.tp('{count} task', '{count} tasks', counts.tasks) : '',
      counts.daemonsRunning ? runtime.tp('{count} daemon running', '{count} daemons running', counts.daemonsRunning) : '',
    ].filter(Boolean)
    return `${parts.join(' · ')}\n${runtime.t('Open the mise panel in the right sidebar for tools, tasks, env, daemons and bootstrap.')}`
  })
  command('mise.reviewWorkspaceBinary', async () => {
    const dashboard = await buildDashboard()
    return dashboard.mise.needsApproval
      ? focusTab('settings', 'Open the mise panel → Settings to approve or reject the workspace mise binary.')
      : dashboard.mise.path
        ? `mise binary: ${dashboard.mise.path} (${dashboard.mise.source})`
        : dashboard.message ?? 'mise binary not found'
  })
  command('mise.reviewUntrustedConfig', async (args) => {
    const result = await call('mise.workspace.trust', { workspaceId: stringArg(args, 'workspaceId') || undefined })
    return result.message
  })
  command('mise.toggleTrustOwnEditsInParanoidMode', async () => {
    const next = !runtime.settings.boolean('trustOwnEditsInParanoidMode')
    await orca.settings.set('trustOwnEditsInParanoidMode', next)
    await runtime.settings.refresh()
    return `Trust own edits in paranoid mode: ${next ? 'on' : 'off'}`
  })
  command('mise.revokeWorkspaceBinaryApprovals', async () => {
    runtime.approvedBinaries = {}
    await runtime.storageSet(STORAGE_KEYS.approvedBinaries, {})
    runtime.invalidate()
    return 'Revoked all approved workspace mise binaries'
  })
  command('mise.openMissingToolsMenu', async () => {
    const current = await tools.currentTools()
    const missing = getMissingTools(current)
    return focusTab('tools', missing.length ? `Missing tools: ${missing.map((tool) => tool.name).join(', ')}` : 'All mise tools are installed')
  })
  command('mise.openToolRepository', async (args) => {
    const name = stringArg(args, 'tool') || stringArg(args, 'name') || await lastStored(STORAGE_KEYS.lastTool)
    if (!name) return focusTab('tools', 'Open the mise panel → Tools and choose a tool.')
    const info = await tools.info(stringArg(args, 'workspaceId') || undefined, name)
    if (!info.website) return `No website is known for ${name}`
    await openExternalFromWorker(info.website)
    return info.website
  })
  command('mise.selectWorkspaceFolder', async (args) => {
    const workspaceId = stringArg(args, 'workspaceId')
    if (!workspaceId) {
      const list = await runtime.workspaces.list()
      return list.map((workspace) => `${workspace.id}  ${workspace.name}  ${workspace.path}`).join('\n')
    }
    await runtime.selectWorkspace(workspaceId)
    postEvent('mise.changed', { reason: 'workspace selected', workspaceId })
    return `Selected workspace ${workspaceId}`
  })
  command('mise.runTask', async (args) => runTaskCommand(args))
  command('mise.runAffectedTasks', async (args) => {
    const task = stringArg(args, 'task') || stringArg(args, 'name')
    if (!task) return focusTab('tasks', 'Open the mise panel → Tasks → Affected tasks to choose a task.')
    const result = await call('mise.tasks.runAffected', { workspaceId: stringArg(args, 'workspaceId') || undefined, task, base: stringArg(args, 'base') || undefined })
    return result.message
  })
  command('mise.searchTasks', async (args) => {
    const query = stringArg(args, 'query').toLowerCase()
    if (!query) return focusTab('tasks', 'Use the search field in the mise panel → Tasks.')
    const list = await tasks.list(stringArg(args, 'workspaceId') || undefined, { includeHidden: true })
    const matches = list.tasks.filter((task) => task.name.toLowerCase().includes(query) || task.description?.toLowerCase().includes(query)).slice(0, 20)
    return matches.map((task) => `${task.name}${task.description ? ` — ${task.description}` : ''}`).join('\n') || 'No matching tasks'
  })
  command('mise.watchTask', async (args) => runTaskCommand(args, 'default', true))
  command('mise.runTaskWithoutCache', async (args) => runTaskCommand(args, 'off'))
  command('mise.forceRunTask', async (args) => runTaskCommand(args, 'force'))
  command('mise.explainTaskCache', async (args) => {
    const name = stringArg(args, 'name') || stringArg(args, 'task') || await lastStored(STORAGE_KEYS.lastTask)
    if (!name) return focusTab('tasks', 'Choose a cached task in the mise panel → Tasks.')
    const result = await tasks.explainCache(stringArg(args, 'workspaceId') || undefined, name)
    return result.output || result.error || 'No cache explanation returned'
  })
  command('mise.clearTaskCache', async (args) => {
    const name = stringArg(args, 'name') || stringArg(args, 'task') || await lastStored(STORAGE_KEYS.lastTask)
    if (!name) return focusTab('tasks', 'Choose a cached task in the mise panel → Tasks.')
    const result = await call('mise.tasks.clearCache', { name, workspaceId: stringArg(args, 'workspaceId') || undefined })
    return result.message
  })
  command('mise.showTaskCacheMenu', async () => focusTab('tasks', 'Open the mise panel → Tasks to manage task output caches.'))
  command('mise.runLock', async (args) => {
    const result = await call('mise.tools.action', { action: 'lock', workspaceId: stringArg(args, 'workspaceId') || undefined })
    return result.message
  })
  command('mise.createFileTask', async (args) => {
    const name = stringArg(args, 'name')
    if (!name) return focusTab('tasks', 'Open the mise panel → Tasks → New file task to fill in the form.')
    const created = await call('mise.tasks.createFile', {
      name,
      description: stringArg(args, 'description') || undefined,
      run: stringArg(args, 'run') || undefined,
      usage: stringArg(args, 'usage') || undefined,
      shebang: stringArg(args, 'shebang') || undefined,
      dir: stringArg(args, 'dir') || undefined,
      workspaceId: stringArg(args, 'workspaceId') || undefined,
    })
    return created.message
  })
  command('mise.createTomlTask', async (args) => {
    const name = stringArg(args, 'name')
    if (!name) return focusTab('tasks', 'Open the mise panel → Tasks → New TOML task to fill in the form.')
    const created = await call('mise.tasks.createToml', {
      name,
      description: stringArg(args, 'description') || undefined,
      run: stringArg(args, 'run') || undefined,
      usage: stringArg(args, 'usage') || undefined,
      depends: Array.isArray(argObject(args).depends) ? (argObject(args).depends as unknown[]).map(String) : undefined,
      hide: argObject(args).hide === true || undefined,
      file: stringArg(args, 'file') || undefined,
      workspaceId: stringArg(args, 'workspaceId') || undefined,
    })
    return created.message
  })
  command('mise.groupTasksByProject', async () => focusTab('tasks', 'Grouped tasks by project in the mise panel.'))
  command('mise.groupTasksBySource', async () => focusTab('tasks', 'Grouped tasks by source file in the mise panel.'))
  command('mise.showHiddenTasks', async () => focusTab('tasks', 'Enable "Show hidden" in the mise panel → Tasks.'))
  command('mise.hideHiddenTasks', async () => focusTab('tasks', 'Disable "Show hidden" in the mise panel → Tasks.'))
  command('mise.openToolDefinition', async (args) => {
    const name = stringArg(args, 'tool') || stringArg(args, 'name')
    if (!name) return focusTab('tools', 'Open the mise panel → Tools and choose a tool.')
    const list = await tools.list(stringArg(args, 'workspaceId') || undefined, { all: true })
    const tool = list.find((entry) => entry.name === name && entry.source?.path)
    if (!tool?.source?.path) return `No config definition found for ${name}`
    const workspace = await runtime.resolveWorkspace(stringArg(args, 'workspaceId') || undefined)
    if (!workspace) throw new Error('No workspace is focused')
    return (await openPath(workspace, tool.source.path)).message
  })
  command('mise.openTaskDefinition', async (args) => {
    const name = stringArg(args, 'name') || stringArg(args, 'task')
    if (!name) return focusTab('tasks', 'Open the mise panel → Tasks and choose a task.')
    const list = await tasks.list(stringArg(args, 'workspaceId') || undefined, { includeHidden: true })
    const task = list.tasks.find((entry) => entry.name === name || entry.aliases?.includes(name))
    if (!task) return `Task ${name} not found`
    const workspace = await runtime.resolveWorkspace(stringArg(args, 'workspaceId') || undefined)
    if (!workspace) throw new Error('No workspace is focused')
    return (await openPath(workspace, task.source)).message
  })
  command('mise.openEnvVariableDefinition', async (args) => {
    const name = stringArg(args, 'name')
    if (!name) return focusTab('env', 'Open the mise panel → Environment variables and choose a variable.')
    const list = await envs.list(stringArg(args, 'workspaceId') || undefined, true)
    const entry = list.envs.find((item) => item.name === name && item.source)
    if (!entry?.source) return `No definition found for ${name}`
    const workspace = await runtime.resolveWorkspace(stringArg(args, 'workspaceId') || undefined)
    if (!workspace) throw new Error('No workspace is focused')
    return (await openPath(workspace, entry.source, entry.line)).message
  })
  command('mise.openFile', async (args) => {
    const filePath = stringArg(args, 'path')
    const workspace = await runtime.resolveWorkspace(stringArg(args, 'workspaceId') || undefined)
    if (!workspace) throw new Error('No workspace is focused')
    if (!filePath) throw new Error('A path is required')
    return (await openPath(workspace, filePath)).message
  })
  command('mise.removeTool', async (args) => {
    const tool = stringArg(args, 'tool') || stringArg(args, 'name')
    if (!tool) return focusTab('tools', 'Open the mise panel → Tools and choose a tool to remove.')
    const result = await call('mise.tools.action', { action: 'removeFromConfig', tool, file: stringArg(args, 'file') || undefined, workspaceId: stringArg(args, 'workspaceId') || undefined })
    return result.message
  })
  command('mise.copyToolInstallPath', async (args) => {
    const name = stringArg(args, 'tool') || stringArg(args, 'name')
    if (!name) return focusTab('tools', 'Choose a tool in the mise panel → Tools.')
    const list = await tools.list(stringArg(args, 'workspaceId') || undefined, { all: true })
    return list.find((tool) => tool.name === name)?.install_path ?? `No install path found for ${name}`
  })
  command('mise.copyToolBinPaths', async (args) => {
    const name = stringArg(args, 'tool') || stringArg(args, 'name')
    if (!name) return focusTab('tools', 'Choose a tool in the mise panel → Tools.')
    return (await tools.binPaths(stringArg(args, 'workspaceId') || undefined, name)).join('\n')
  })
  command('mise.copyEnvVariableName', async (args) => stringArg(args, 'name') || focusTab('env', 'Choose an environment variable in the mise panel → Environment.'))
  command('mise.copyEnvVariableValue', async (args) => {
    const name = stringArg(args, 'name')
    if (!name) return focusTab('env', 'Choose an environment variable in the mise panel → Environment.')
    const list = await envs.list(stringArg(args, 'workspaceId') || undefined, false)
    return list.envs.find((entry) => entry.name === name)?.value ?? `No value found for ${name}`
  })
  command('mise.installTool', async (args) => {
    const tool = stringArg(args, 'tool') || stringArg(args, 'name')
    if (!tool) return focusTab('tools', 'Open the mise panel → Tools → Add tool to install a tool.')
    const result = await call('mise.tools.action', { action: 'install', tool, version: stringArg(args, 'version') || undefined, workspaceId: stringArg(args, 'workspaceId') || undefined })
    return result.message
  })
  command('mise.installAll', async (args) => {
    const result = await call('mise.tools.action', { action: 'installAll', workspaceId: stringArg(args, 'workspaceId') || undefined })
    return result.message
  })
  command('mise.useTool', async (args) => {
    const tool = stringArg(args, 'tool') || stringArg(args, 'name')
    if (!tool) return focusTab('tools', 'Open the mise panel → Tools → Add tool to choose a tool.')
    const result = await call('mise.tools.action', { action: 'use', tool, version: stringArg(args, 'version') || undefined, file: stringArg(args, 'file') || undefined, global: argObject(args).global === true || undefined, workspaceId: stringArg(args, 'workspaceId') || undefined })
    return result.message
  })
  command('mise.configureSdkPath', async (args) => {
    const extensionId = stringArg(args, 'extensionId')
    const workspace = await runtime.resolveWorkspace(stringArg(args, 'workspaceId') || undefined)
    if (!workspace) throw new Error('No workspace is focused')
    const report = await configureExtensions(runtime, tools, workspace, workspace.id, { write: true, extensionId: extensionId || undefined })
    return report.error ?? (report.extensions.length ? report.extensions.map((entry) => `${entry.extensionId}: ${Object.keys(entry.settings).join(', ')}`).join('\n') : 'No matching extension/tool found')
  })
  command('mise.configureAllSdkPaths', async (args) => {
    const workspace = await runtime.resolveWorkspace(stringArg(args, 'workspaceId') || undefined)
    if (!workspace) throw new Error('No workspace is focused')
    const report = await configureExtensions(runtime, tools, workspace, workspace.id, { write: true })
    return report.error ?? `Configured ${report.extensions.length} extension${report.extensions.length === 1 ? '' : 's'}` + (report.warnings.length ? ` (${report.warnings.join('; ')})` : '')
  })
  command('mise.openExtensionSettings', async () => {
    if (orca.host.has('settings.open')) {
      try {
        await (orca.host.call as unknown as (method: string, params: unknown) => Promise<unknown>)('settings.open', {})
        return 'Opened mise plugin settings'
      } catch {
        // fall through to the panel
      }
    }
    return focusTab('settings', 'Open Orca Settings → Plugins → mise to edit extension settings.')
  })
  command('mise.openLogs', async () => runtime.logs.slice(-50).map((line) => `${new Date(line.at).toISOString()} [${line.level}] ${line.message}`).join('\n') || 'No mise plugin logs yet')
  command('mise.listAllTools', async (args) => {
    const list = await tools.list(stringArg(args, 'workspaceId') || undefined, { all: true })
    return list.map((tool) => `${tool.name} ${tool.version}${tool.active ? ' (active)' : ''}${tool.installed ? '' : ' (missing)'}`).join('\n') || 'No mise tools found'
  })
  command('mise.showSettings', async () => focusTab('settings', 'Open the mise panel → Settings to see mise settings.'))
  command('mise.showProjects', async () => focusTab('projects', 'Open the mise panel → Projects to see projects and config files.'))
  command('mise.visualizeTasksDeps', async () => focusTab('tasks', 'Open the mise panel → Tasks → Dependency graph to see task and project dependencies.'))
  command('mise.setEnvVariable', async (args) => {
    const name = stringArg(args, 'name')
    if (!name) return focusTab('env', 'Open the mise panel → Environment variables → Add variable to set one.')
    const result = await call('mise.env.set', { name, value: stringArg(args, 'value'), file: stringArg(args, 'file') || undefined, workspaceId: stringArg(args, 'workspaceId') || undefined })
    return result.message
  })
  command('mise.fmt', async () => {
    const result = await call('mise.settings.fmt', {})
    return result.message
  })
  command('mise.editSetting', async (args) => {
    const key = stringArg(args, 'key')
    if (!key) return focusTab('settings', 'Open the mise panel → Settings to edit a setting.')
    const result = await call('mise.settings.edit', { key, value: stringArg(args, 'value'), file: stringArg(args, 'file') || 'mise.toml', workspaceId: stringArg(args, 'workspaceId') || undefined })
    return result.message
  })
  command('mise.showAllEnvVarValues', async () => focusTab('env', 'Open the mise panel → Environment variables to show all values.'))
  command('mise.hideAllEnvVarValues', async () => focusTab('env', 'Open the mise panel → Environment variables to hide values.'))
  command('mise.showEnvVariableValue', async () => focusTab('env', 'Open the mise panel → Environment variables to reveal a value.'))
  command('mise.hideEnvVariableValue', async () => focusTab('env', 'Open the mise panel → Environment variables to mask a value.'))
  command('mise.displayPath', async (args) => {
    const list = await envs.list(stringArg(args, 'workspaceId') || undefined, false)
    return list.pathValue ?? 'mise defines no PATH value here'
  })
  command('mise.doctor', async (args) => {
    const result = await call('mise.settings.doctor', { workspaceId: stringArg(args, 'workspaceId') || undefined })
    return result.output
  })
  command('mise.runProjectChecks', async (args) => {
    const result = await call('mise.projects.checks', { workspaceId: stringArg(args, 'workspaceId') || undefined })
    if (result.error) return result.error
    const checks = result.report?.checks ?? []
    return checks.length
      ? checks.map((check) => `${check.status === 'pass' ? '✓' : check.status === 'fail' ? '✗' : '·'} ${check.name}${check.message ? ` — ${check.message}` : ''}`).join('\n')
      : 'No project checks are declared'
  })
  command('mise.runBootstrap', async (args) => (await call('mise.bootstrap.action', { action: 'run', workspaceId: stringArg(args, 'workspaceId') || undefined })).message)
  command('mise.runBootstrapDryRun', async (args) => (await call('mise.bootstrap.action', { action: 'dryRun', workspaceId: stringArg(args, 'workspaceId') || undefined })).message)
  command('mise.runBootstrapPlan', async (args) => (await call('mise.bootstrap.action', { action: 'plan', workspaceId: stringArg(args, 'workspaceId') || undefined })).message)
  command('mise.showBootstrap', async () => focusTab('bootstrap', 'Open the mise panel → Bootstrap to see bootstrap status.'))
  command('mise.openBootstrapEntryDefinition', async (args) => {
    const workspace = await runtime.resolveWorkspace(stringArg(args, 'workspaceId') || undefined)
    const filePath = stringArg(args, 'path')
    if (!workspace || !filePath) return focusTab('bootstrap', 'Choose a bootstrap entry in the mise panel → Bootstrap.')
    return (await openPath(workspace, filePath)).message
  })
  for (const [id, action] of [
    ['mise.startDaemon', 'start'],
    ['mise.stopDaemon', 'stop'],
    ['mise.restartDaemon', 'restart'],
    ['mise.showDaemonLogs', 'logs'],
    ['mise.openDaemonUrl', 'openUrl'],
    ['mise.revealDaemonData', 'revealData'],
    ['mise.resetDaemonData', 'resetData'],
    ['mise.enableDaemon', 'enable'],
    ['mise.disableDaemon', 'disable'],
  ] as const) {
    command(id, async (args) => daemonCommand(action, args))
  }
  command('mise.openDaemonDefinition', async (args) => {
    const name = stringArg(args, 'daemonId') || stringArg(args, 'name')
    const state = await loadDaemons(stringArg(args, 'workspaceId') || undefined)
    const daemon = state.daemons.find((entry) => entry.id === name || entry.name === name)
    if (!daemon?.source) return focusTab('daemons', 'Choose a daemon in the mise panel → Daemons.')
    const workspace = await runtime.resolveWorkspace(stringArg(args, 'workspaceId') || undefined)
    if (!workspace) throw new Error('No workspace is focused')
    return (await openPath(workspace, daemon.source)).message
  })
  command('mise.startAllDaemons', async (args) => (await call('mise.daemons.all', { action: 'start', workspaceId: stringArg(args, 'workspaceId') || undefined })).message)
  command('mise.stopAllDaemons', async (args) => (await call('mise.daemons.all', { action: 'stop', workspaceId: stringArg(args, 'workspaceId') || undefined })).message)
  command('mise.openPitchforkTui', async (args) => {
    const result = await call('mise.daemons.action', { action: 'tui', workspaceId: stringArg(args, 'workspaceId') || undefined })
    return result.message
  })
  command('mise.openPitchforkWebUi', async (args) => {
    const result = await call('mise.daemons.action', { action: 'webUi', workspaceId: stringArg(args, 'workspaceId') || undefined })
    if (result.url) await openExternalFromWorker(result.url)
    return result.message
  })
  for (const [id, action] of [
    ['mise.startDaemonGroup', 'startGroup'],
    ['mise.stopDaemonGroup', 'stopGroup'],
    ['mise.restartDaemonGroup', 'restartGroup'],
  ] as const) {
    command(id, async (args) => {
      const name = stringArg(args, 'name') || stringArg(args, 'group')
      const kind = (stringArg(args, 'kind') || 'mise') as 'mise' | 'pitchfork'
      if (!name) return focusTab('daemons', 'Open the mise panel → Daemons to start or stop a group.')
      const result = await call('mise.daemons.groupAction', { action, name, kind, workspaceId: stringArg(args, 'workspaceId') || undefined })
      return result.message
    })
  }

  // Replace the two top-menu wrappers with direct implementations.
  command('mise.createTomlTaskTopMenu', async (args) => {
    const name = stringArg(args, 'name')
    if (!name) return focusTab('tasks', 'Open the mise panel → Tasks → New TOML task to fill in the form.')
    const created = await call('mise.tasks.createToml', {
      name,
      description: stringArg(args, 'description') || undefined,
      run: stringArg(args, 'run') || undefined,
      usage: stringArg(args, 'usage') || undefined,
      workspaceId: stringArg(args, 'workspaceId') || undefined,
    })
    return created.message
  })
  command('mise.useToolTopMenu', async (args) => {
    const tool = stringArg(args, 'tool') || stringArg(args, 'name')
    if (!tool) return focusTab('tools', 'Open the mise panel → Tools → Add tool to choose a tool.')
    const result = await call('mise.tools.action', {
      action: 'use',
      tool,
      version: stringArg(args, 'version') || undefined,
      file: stringArg(args, 'file') || undefined,
      global: argObject(args).global === true || undefined,
      workspaceId: stringArg(args, 'workspaceId') || undefined,
    })
    return result.message
  })

  // warm up in the background, then poll while enabled
  void updateStatusBar()
  void (async () => {
    const workspace = await runtime.resolveWorkspace()
    if (workspace?.local) {
      void runtime.envForWorkspace(workspace, { refresh: true }).catch(() => undefined)
      void onWorkspaceSideEffects(workspace, 'startup')
    }
  })()
  timer = setInterval(() => {
    void pollBackground()
  }, statusIntervalMs)
  timer.unref?.()
  envRefresh = setInterval(() => {
    void (async () => {
      const workspace = await runtime.resolveWorkspace()
      if (workspace?.local) await runtime.envForWorkspace(workspace, { refresh: true }).catch(() => undefined)
    })()
  }, 30_000)
  envRefresh.unref?.()
  cleanup = () => {
    disposed = true
    if (timer) clearInterval(timer)
    if (envRefresh) clearInterval(envRefresh)
    closeWatchers()
  }
  orca.log('mise plugin worker activated')
}

let cleanup: (() => void) | undefined
export async function deactivate(): Promise<void> {
  cleanup?.()
  cleanup = undefined
}

function flattenSettings(obj: Record<string, unknown>, prefix = ''): MiseSettingView[] {
  const result: MiseSettingView[] = []
  for (const [key, value] of Object.entries(obj ?? {})) {
    const fullKey = prefix ? `${prefix}.${key}` : key
    if (value && typeof value === 'object' && !Array.isArray(value) && !('value' in (value as Record<string, unknown>))) {
      result.push(...flattenSettings(value as Record<string, unknown>, fullKey))
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      const record = value as Record<string, unknown>
      result.push({
        key: fullKey,
        value: record.value,
        source: typeof record.source === 'string' ? record.source : undefined,
        description: typeof record.description === 'string' ? record.description : undefined,
        type: typeof record.type === 'string' ? record.type : undefined,
        deprecated: typeof record.deprecated === 'string' ? record.deprecated : undefined,
      })
    } else {
      result.push({ key: fullKey, value })
    }
  }
  return result.sort((a, b) => a.key.localeCompare(b.key))
}

/** JSON values cannot carry undefined: strip it from every answer before Orca checks it. */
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
