import { defineCheck } from 'orca/testing'
import type { DaemonsState, DashboardData, LockfileReport, MiseProjectsData, ToolView } from './core/types'

const dashboard: DashboardData = {
  enabled: true,
  workspace: { id: 'ws-demo', name: 'demo', path: '/repo', branch: 'main', kind: 'worktree', hostId: null, local: true },
  workspaces: [{ id: 'ws-demo', name: 'demo', path: '/repo', branch: 'main', kind: 'worktree', hostId: null, local: true }],
  mise: { found: true, path: '/usr/bin/mise', configured: 'mise', source: 'path', workspaceBinary: false, approved: true, needsApproval: false },
  version: { current: '2026.10.21', latest: '2026.10.21', newVersionAvailable: false },
  counts: { tools: 2, missingTools: 1, tasks: 2, env: 2, daemonsRunning: 0, daemonsFailed: 0, bootstrapPending: 0 },
  flags: { hasMiseToml: true, hasTasks: true, hasDaemons: false, hasBootstrap: false, misercFound: false },
  problems: { unparsedConfigs: [], untrustedConfigs: [], taskErrors: 0 },
}

const tools: ToolView[] = [
  { name: 'ripgrep', version: '14.1.1', requested_version: '14', installed: true, active: true, install_path: '/installs/ripgrep/14.1.1', source: { type: 'mise.toml', path: '/repo/mise.toml' } },
  { name: 'jq', version: '1.7.1', requested_version: '1.7', installed: false, active: true, install_path: '', source: { type: 'mise.toml', path: '/repo/mise.toml' } },
]

const lockfile: LockfileReport = { root: '/repo', supported: true, hasLockfile: false, lockfileEnabled: false, changes: [], bumpChanges: [] }

const task = {
  name: 'build',
  aliases: ['compile'],
  source: '/repo/mise.toml',
  description: 'Build the project',
  depends: ['lint'],
  depends_post: [],
  wait_for: [],
  hide: false,
  cacheEnabled: true,
  cacheSummary: '1 entry · 1.2 KB',
  projectLabel: '.',
  projectKey: '/repo',
  extends: 'base',
}

const taskList = {
  tasks: [task],
  validation: { tasks_validated: 1, errors: 0, warnings: 0, issues: [] },
  templates: [{ name: 'base', source: '/repo/mise.toml', fields: ['run', 'description'], description: 'Base template' }],
  monorepo: false,
  supported: true,
}

const envList = {
  envs: [
    { name: 'NODE_ENV', value: 'development', source: '/repo/mise.toml', projectLabel: '.' },
    { name: 'GOROOT', value: '/installs/go/1.27.5', tool: 'go', projectLabel: '.' },
  ],
  pathValue: '/installs/node/24/bin:/usr/bin',
  unparsed: [],
}

const daemonsList: DaemonsState = {
  daemons: [
    {
      id: 'demo/api',
      name: 'api',
      namespace: 'demo',
      kind: 'mise',
      status: 'running',
      pid: 1234,
      port: 3000,
      url: 'http://localhost:3000',
      source: '/repo/mise.toml',
      root: '/repo',
      disabled: false,
    },
    {
      id: 'demo/worker',
      name: 'worker',
      namespace: 'demo',
      kind: 'pitchfork',
      status: 'available',
      disabled: false,
    },
  ],
  groups: [{ name: 'web', kind: 'mise', members: ['api'], sources: ['/repo/mise.toml'] }],
  sharedServers: [],
  pitchfork: { path: '/usr/bin/pitchfork', version: '2.31.0', supported: true },
  supervisor: 'up',
  webUi: 'http://localhost:9710',
  miseDaemonsSupported: true,
}

const bootstrapStatus = {
  supported: true,
  planSupported: true,
  sections: [
    {
      label: 'Packages',
      pending: 1,
      entries: [
        { label: 'brew:jq', description: 'installed', state: 'installed', pending: false, tablePath: ['bootstrap', 'packages'], key: 'brew:jq' },
        { label: 'brew:ripgrep', description: 'missing', state: 'missing', pending: true, tablePath: ['bootstrap', 'packages'], key: 'brew:ripgrep' },
      ],
    },
    {
      label: 'Dotfiles',
      pending: 0,
      entries: [
        { label: '~/.gitconfig', description: 'applied', state: 'applied', pending: false, tablePath: ['dotfiles'], key: '~/.gitconfig' },
      ],
    },
  ],
}

const projectsList: MiseProjectsData = {
  projects: [
    {
      rootDir: '/repo',
      configs: [{ path: '/repo/mise.toml', idiomatic: false }, { path: '/repo/.nvmrc', idiomatic: true }],
      tools: [
        { name: 'node', version: '24', source: '/repo/mise.toml', idiomatic: false, globalVersion: '22', overridesGlobal: true, resolvedVersion: '24.1.0', installed: true },
        { name: 'python', version: '3.12', source: '/repo/mise.toml', idiomatic: false, overridesGlobal: false, resolvedVersion: '3.12.4', installed: true },
      ],
      hasMiseConfig: true,
    },
  ],
  configFiles: [
    { path: '/repo/mise.toml', idiomatic: false, global: false, tools: { node: '24', python: '3.12' } },
    { path: '/repo/.nvmrc', idiomatic: true, global: false, tools: { node: '24' } },
  ],
  scanDirectories: ['/work'],
}

const settingsList = {
  settings: [
    { key: 'experimental', value: false, source: '/repo/mise.toml', description: 'Enable experimental features', type: 'boolean' },
    { key: 'lockfile', value: true, description: 'Create and update lockfiles', type: 'boolean' },
  ],
  version: { current: '2026.10.21', latest: '2026.10.21', newVersionAvailable: false },
  dirs: { data: '/data/mise', config: '/config/mise', cache: '/cache/mise', state: '/state/mise', shims: '/data/mise/shims' },
  logs: [{ at: 1_700_000_000_000, level: 'info' as const, message: 'mise plugin worker activated' }],
  features: { bootstrap: true, bootstrapPlan: true, taskCache: true, tasksValidate: true },
}

const diagnostics = {
  configProblems: [{ path: '/repo/mise.toml', key: 'settings.experimantal', kind: 'unknown' as const, line: 3, message: 'mise does not read settings.experimantal. Did you mean experimental?', suggestion: 'experimental' }],
  taskValidation: { tasks_validated: 1, errors: 0, warnings: 0, issues: [] },
  unparsed: [],
  supported: true,
}

export default defineCheck({
  default: {
    requests: {
      'mise.dashboard': dashboard,
      'mise.tools.list': { tools, updatedAt: 1_700_000_000_000 },
      'mise.tools.lockfile': lockfile,
      'mise.tools.jobs': { jobs: [] },
    },
  },
  workspaceBinary: {
    requests: {
      'mise.dashboard': {
        ...dashboard,
        mise: { found: true, path: '/repo/bin/mise', configured: './bin/mise', source: 'workspace', workspaceBinary: true, approved: false, needsApproval: true },
        counts: { ...dashboard.counts, tools: 0, missingTools: 0, tasks: 0, env: 0 },
      },
    },
  },
  tasks: {
    persisted: { plugin: { activeTab: 'tasks' } },
    requests: {
      'mise.dashboard': dashboard,
      'mise.tasks.list': taskList,
    },
  },
  env: {
    persisted: { plugin: { activeTab: 'env' } },
    requests: {
      'mise.dashboard': dashboard,
      'mise.env.list': envList,
    },
  },
  daemons: {
    persisted: { plugin: { activeTab: 'daemons' } },
    requests: {
      'mise.dashboard': dashboard,
      'mise.daemons.list': daemonsList,
    },
  },
  bootstrap: {
    persisted: { plugin: { activeTab: 'bootstrap' } },
    requests: {
      'mise.dashboard': dashboard,
      'mise.bootstrap.status': bootstrapStatus,
    },
  },
  projects: {
    persisted: { plugin: { activeTab: 'projects' } },
    requests: {
      'mise.dashboard': dashboard,
      'mise.projects.list': projectsList,
      'mise.projects.checks': { supported: true, report: { errors: [], checks: [] } },
    },
  },
  settings: {
    persisted: { plugin: { activeTab: 'settings' } },
    requests: {
      'mise.dashboard': dashboard,
      'mise.settings.list': settingsList,
      'mise.settings.diagnostics': diagnostics,
    },
  },
})
