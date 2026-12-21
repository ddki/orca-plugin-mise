// JSON-safe domain types shared by the worker, the panel and tests.

export type ToolSource = { type: string; path: string }

export type MiseTool = {
  name: string
  version: string
  requested_version: string
  installed: boolean
  active: boolean
  install_path: string
  source?: ToolSource
  lazy?: boolean
  scheduled_for_pruning?: boolean
  projectRoot?: string
}

export type ToolView = MiseTool & {
  projectLabel?: string
  binPaths?: string[]
}

export type MiseToolInfo = {
  backend: string
  description: string | null
  url?: string | null
  installed_versions: string[]
  requested_versions: string[] | null
  active_versions: string[] | null
  config_source: ToolSource | null
  tool_options: {
    os?: string[] | null
    lazy?: boolean | null
    install_env?: Record<string, string>
    api_url?: string | null
    url?: string | null
    provider?: string | null
    channel?: string | null
  }
}

export type MiseToolUpdate = {
  name: string
  version: string
  requested_version: string
  latest: string | null
  bump?: string | null
  release_url?: string
  source?: ToolSource
}

export type RegistryEntry = {
  short: string
  description?: string | null
  backends?: string[]
  aliases?: string[]
}

export type ToolSearchResult = {
  name: string
  description?: string
  source?: string
}

export type MiseVersionInfo = {
  current: string
  latest: string | null
  newVersionAvailable: boolean
  raw?: { version?: string; latest?: string | null; os?: string; arch?: string; build_time?: string }
}

export type MiseUpdateInfo = {
  selfUpdateAvailable: boolean
  manager: 'self' | 'winget' | 'homebrew' | 'scoop' | 'chocolatey' | 'package-manager' | 'unknown'
  packageId?: string
  /** argv for the updater: mise is prepended for self-update, otherwise the package manager binary. */
  command?: string[]
  /** Raw shell command instructions shipped by the packager (for example apt/dnf). */
  commandText?: string
  /** Full packager instructions from `mise doctor` (shown as context in the future). */
  instructions?: string
  label?: string
  helpUrl: string
}

export type MiseConfig = {
  dirs: {
    data?: string
    config?: string
    cache?: string
    state?: string
    shims: string
    [key: string]: string | undefined
  }
  self_update_available?: boolean
}

export type LockfileChange = {
  tool?: string
  name?: string
  from?: string
  to?: string
  [key: string]: unknown
}

export type LockfileReport = {
  root: string
  supported: boolean
  lockfileEnabled?: boolean
  hasLockfile: boolean
  lockfilePath?: string
  changes: LockfileChange[]
  bumpChanges: LockfileChange[]
  error?: string
}

export type ExtensionConfigPreview = {
  extensionId: string
  tool: string
  settings: Record<string, unknown>
  updatedKeys: string[]
  custom?: boolean
}

export type ExtensionConfigReport = {
  supported: boolean
  written: boolean
  settingsPath?: string
  extensions: ExtensionConfigPreview[]
  updatedKeys?: string[]
  shimsRan: boolean
  symlinksFolder: string
  warnings: string[]
  error?: string
}

export type TaskCacheMode = 'default' | 'off' | 'force'

export type MiseRunEntry =
  | string
  | {
      task?: string
      tasks?: string[]
      args?: string[]
      env?: Record<string, string>
    }

export type MiseTask = {
  name: string
  aliases?: string[]
  source: string
  description: string
  depends?: Array<string | string[] | { task: string; optional?: boolean }>
  depends_post?: Array<string | string[] | { task: string; optional?: boolean }>
  wait_for?: Array<string | string[] | { task: string; optional?: boolean }>
  env?: Record<string, string>
  dir?: string
  hide?: boolean
  raw?: boolean
  sources?: string[]
  outputs?: string[] | { auto: true }
  shell?: string
  quiet?: boolean
  silent?: boolean
  tools?: Record<string, string>
  daemons?: string[] | boolean | null
  secrets?: string[]
  timeout?: string | null
  run?: MiseRunEntry[]
  file?: string
  usage?: string
}

export type TaskSummary = MiseTask & {
  displayName?: string
  projectLabel?: string
  projectKey?: string
  cacheEnabled?: boolean
  cacheSummary?: string
  extends?: string
}

export type TaskFlag = {
  name: string
  arg?: string
  help?: string
  default?: string
  choices?: string[]
  negate?: string
  count?: boolean
}

export type TaskArg = {
  name: string
  required: boolean
  help?: string
  default?: string
  choices?: string[]
  var?: string
}

export type TaskUsageSpec = {
  name: string
  bin: string
  flags: TaskFlag[]
  args: TaskArg[]
}

export type TaskInfo = {
  name: string
  description?: string
  source: string
  run: string
  usageSpec: TaskUsageSpec
}

export type TaskCacheEntry = {
  key: string
  artifact_checksum?: string
  current: boolean
  size_bytes: number
  restored_bytes: number
  execution_duration_ns: number
  last_accessed: number
  outputs: string[]
}

export type TaskCacheInfo = {
  task: string
  root: string
  entries: TaskCacheEntry[]
}

export type TaskValidationIssue = {
  task: string
  severity: 'error' | 'warning' | 'info' | string
  category: string
  message: string
  details?: string | null
  line?: number | null
}

export type TaskValidation = {
  tasks_validated: number
  errors: number
  warnings: number
  issues: TaskValidationIssue[]
}

export type TaskTemplateInfo = {
  name: string
  source: string
  fields: string[]
  description?: string
  run?: string
  usage?: string
  extends?: string
}

export type TaskTemplateRef = {
  task: string
  source: string
}

export type MiseProject = {
  id: string
  root: string
  metadata?: Record<string, string>
  dependencies?: string[]
  provenance?: { provider?: string; source?: string }
}

export type TaskGraphNode = {
  name: string
  aliases: string[]
  source: string
  description: string
  depends: string[]
  dependsPost: string[]
  waitFor: string[]
  projectLabel: string
  hidden: boolean
  resolvedDepends?: string[]
}

export type AffectedTaskChoice = {
  name: string
  projectRoots: string[]
}

export type MiseAffectedSelection = {
  base: string
  head: string
  projects: Array<{
    id: string
    root: string
    reasons: Array<{ type: string; path?: string }>
  }>
  tasks: Array<{ name: string; projects: string[] }>
}

export type EnvView = {
  name: string
  value: string
  source?: string
  line?: number
  tool?: string
  projectRoot?: string
  projectLabel?: string
}

export type MiseSettingView = {
  key: string
  value: unknown
  source?: string
  description?: string
  type?: string
  deprecated?: string
}

export type ConfigProblem = {
  path: string
  key: string
  kind: 'unknown' | 'deprecated' | 'unparsed'
  line?: number
  message: string
  suggestion?: string
}

export type MiseProjectChecksReport = {
  errors: string[]
  checks: Array<{
    name: string
    description: string | null
    source: string
    status: string
    message: string | null
    hint: string | null
  }>
}

export type MiseBootstrapPackage = {
  package: string
  requested_version: string
  state: string
  installed_version: string
}

export type MiseBootstrapStatus = {
  packages: Record<string, { available: boolean; packages: MiseBootstrapPackage[] }>
  repos: Array<Record<string, unknown>>
  dotfiles: { files: Array<Record<string, unknown>>; edits: Array<Record<string, unknown>> }
  mise_shell_activate: Array<Record<string, unknown>>
  macos_defaults: { available?: boolean; entries: Array<Record<string, unknown>> }
  command_line_tools?: { available?: boolean; state: string }
  launchd: { available?: boolean; agents: Array<Record<string, unknown>> }
  systemd: { available?: boolean; reason?: string; units: Array<Record<string, unknown>> }
  login_shell: Record<string, unknown> | null
  tools: Array<Record<string, unknown>>
  plugin_deps?: unknown[]
  secrets?: Array<Record<string, unknown>>
  accounts?: Array<Record<string, unknown>>
  files?: Array<Record<string, unknown>>
  services?: Array<Record<string, unknown>>
  firewall?: Array<Record<string, unknown>>
  compose?: Array<Record<string, unknown>>
}

export type MiseBootstrapPlan = {
  resources: Array<Record<string, unknown>>
  summary: {
    create: number
    update: number
    remove: number
    unchanged: number
    unknown: number
  }
}

export type BootstrapEntryView = {
  label: string
  description?: string
  tooltip?: string
  state: string
  pending: boolean
  tablePath: string[]
  key: string
}

export type BootstrapSectionView = {
  label: string
  pending: number
  entries: BootstrapEntryView[]
}

export type DaemonView = {
  id: string
  name: string
  namespace: string
  kind: 'mise' | 'pitchfork' | 'provider'
  status: string
  pid?: number
  port?: number
  url?: string
  error?: string
  preset?: string
  run?: string
  source?: string
  root?: string
  dataDir?: string
  disabled: boolean
  oneshot?: boolean
  cron?: { schedule: string; lastRun?: string; nextRun?: string }
}

export type DaemonGroupView = {
  name: string
  kind: 'mise' | 'pitchfork'
  members: string[]
  sources: string[]
  namespace?: string
}

export type PitchforkBinaryView = {
  path: string
  version: string
  supported: boolean
}

export type DaemonsState = {
  daemons: DaemonView[]
  groups: DaemonGroupView[]
  sharedServers: DaemonView[]
  pitchfork?: PitchforkBinaryView
  supervisor: 'up' | 'down' | 'unknown'
  webUi?: string
  miseDaemonsSupported: boolean
  error?: string
}

export type ProjectConfigFileView = {
  path: string
  idiomatic: boolean
  global: boolean
  tools: Record<string, string>
}

export type ProjectToolView = {
  name: string
  version: string
  source: string
  idiomatic: boolean
  globalVersion?: string
  overridesGlobal: boolean
  resolvedVersion?: string
  installed?: boolean
}

export type ProjectEntryView = {
  rootDir: string
  configs: Array<{ path: string; idiomatic: boolean }>
  tools: ProjectToolView[]
  hasMiseConfig: boolean
}

export type MiseProjectsData = {
  projects: ProjectEntryView[]
  configFiles: ProjectConfigFileView[]
  scanDirectories: string[]
}

export type WorkspaceInfo = {
  id: string
  name: string
  path: string
  branch: string | null
  kind: 'worktree' | 'folder' | string
  hostId: string | null
  local: boolean
}

export type MiseBinaryInfo = {
  found: boolean
  path?: string
  configured: string
  source: 'configured' | 'path' | 'detected' | 'workspace' | 'missing'
  workspaceBinary: boolean
  approved: boolean
  needsApproval: boolean
  error?: string
}

export type DashboardData = {
  enabled: boolean
  workspace: WorkspaceInfo | null
  workspaces: WorkspaceInfo[]
  mise: MiseBinaryInfo
  version?: MiseVersionInfo
  update?: MiseUpdateInfo
  counts: {
    tools: number
    missingTools: number
    tasks: number
    env: number
    daemonsRunning: number
    daemonsFailed: number
    bootstrapPending: number
  }
  /** True when the panel should fetch the slower overview counts separately. */
  summaryPending?: boolean
  flags: {
    hasMiseToml: boolean
    hasTasks: boolean
    hasDaemons: boolean
    hasBootstrap: boolean
    misercFound: boolean
  }
  problems: {
    unparsedConfigs: string[]
    untrustedConfigs: string[]
    taskErrors: number
  }
  ignoredVersion?: string
  message?: string
}

export type LogLine = { at: number; level: 'info' | 'warn' | 'error'; message: string }

export type ToolAction =
  | 'install'
  | 'installAll'
  | 'uninstall'
  | 'use'
  | 'upgrade'
  | 'upgradeAll'
  | 'prune'
  | 'reshim'
  | 'lock'
  | 'lockBump'
  | 'lockUpgrade'
  | 'selfUpdate'
  | 'removeFromConfig'
  | 'registry'
  | 'doctor'
  | 'fmt'

export type ToolJobView = {
  id: string
  workspaceId: string
  action: ToolAction
  tool?: string
  label: string
  command: string
  status: 'running' | 'success' | 'error'
  output: string
  message?: string
  startedAt: number
  endedAt?: number
  exitCode?: number
}

export type DaemonAction =
  | 'start'
  | 'stop'
  | 'restart'
  | 'logs'
  | 'openUrl'
  | 'revealData'
  | 'resetData'
  | 'enable'
  | 'disable'
  | 'tui'
  | 'webUi'
  | 'startGroup'
  | 'stopGroup'
  | 'restartGroup'
