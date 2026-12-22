import { assert, mockHost, mount, test } from 'orca/testing'
import type { DashboardData, LockfileReport, ToolAction, ToolJobView, ToolView } from './core/types'
import * as panel from './panel'

const dashboardData: DashboardData = {
  enabled: true,
  workspace: { id: 'ws-1', name: 'demo', path: '/repo', branch: 'main', kind: 'worktree', hostId: null, local: true },
  workspaces: [{ id: 'ws-1', name: 'demo', path: '/repo', branch: 'main', kind: 'worktree', hostId: null, local: true }],
  mise: { found: true, path: '/usr/bin/mise', configured: 'mise', source: 'path', workspaceBinary: false, approved: true, needsApproval: false },
  version: { current: '2026.10.21', latest: '2026.10.21', newVersionAvailable: false },
  counts: { tools: 2, missingTools: 1, tasks: 3, env: 4, daemonsRunning: 0, daemonsFailed: 0, bootstrapPending: 0 },
  flags: { hasMiseToml: true, hasTasks: true, hasDaemons: false, hasBootstrap: false, misercFound: false },
  problems: { unparsedConfigs: [], untrustedConfigs: [], taskErrors: 0 },
}

const tools: ToolView[] = [
  { name: 'ripgrep', version: '14.1.1', requested_version: '14', installed: true, active: true, install_path: '/installs/ripgrep/14.1.1', source: { type: 'mise.toml', path: '/repo/mise.toml' } },
  { name: 'jq', version: '1.7.1', requested_version: '1.7', installed: false, active: true, install_path: '', source: { type: 'mise.toml', path: '/repo/mise.toml' } },
]

const lockfile: LockfileReport = {
  root: '/repo',
  supported: true,
  hasLockfile: false,
  lockfileEnabled: false,
  changes: [],
  bumpChanges: [],
}

function mockRequests() {
  return {
    'mise.dashboard': dashboardData,
    'mise.tools.list': { tools, updatedAt: Date.now() },
    'mise.tools.lockfile': lockfile,
    'mise.tools.registry': { entries: [], total: 0 },
    'mise.tools.search': { results: [] },
    'mise.tools.outdated': { tools: [] },
    'mise.tools.action': { ok: true, message: 'Running', command: 'mise run' },
    'mise.tools.jobs': { jobs: [] },
    'mise.tools.jobStart': (input: { action: ToolAction; tool?: string; workspaceId?: string }): { job: ToolJobView } => ({
      job: {
        id: `job-${input.action}-${input.tool ?? 'all'}`,
        workspaceId: input.workspaceId ?? 'ws-1',
        action: input.action,
        tool: input.tool,
        label: `mise ${input.action}${input.tool ? ` ${input.tool}` : ''}`,
        command: `mise ${input.action}`,
        status: 'success' as const,
        output: `ran ${input.action}\n`,
        message: 'Done',
        startedAt: Date.now(),
        endedAt: Date.now(),
      },
    }),
    'mise.binary.approve': { ok: true, mise: dashboardData.mise },
  }
}

test('renders tools from the worker and opens the add-tool form', async () => {
  const host = mockHost({ requests: mockRequests() })
  const view = await mount(panel, { host })
  await view.settled()
  assert.ok(view.tree() !== null && JSON.stringify(view.tree()).includes('ripgrep'))
  assert.ok(JSON.stringify(view.tree()).includes('jq'))
  assert.ok(JSON.stringify(view.tree()).includes('not installed'))
  assert.ok(JSON.stringify(view.tree()).includes('Group by mise.toml'))
  assert.ok(JSON.stringify(view.tree()).includes('repo/mise.toml'))
  await view.press({ text: 'Add tool' })
  assert.ok(JSON.stringify(view.tree()).includes('Search registry'))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('tool install runs in the background and shows a spinner plus log panel', async () => {
  const runningJob: ToolJobView = {
    id: 'job-install-jq',
    workspaceId: 'ws-1',
    action: 'install',
    tool: 'jq',
    label: 'mise install jq',
    command: 'mise install jq@1.7',
    status: 'running',
    output: 'Downloading jq...\n',
    startedAt: Date.now(),
  }
  const host = mockHost({
    requests: {
      ...mockRequests(),
      'mise.tools.jobStart': () => ({ job: runningJob }),
    },
  })
  const view = await mount(panel, { host })
  await view.settled()
  await view.press({ text: 'Install' })
  await view.settled()
  assert.ok(host.callsOf('plugin.request').some((call) => JSON.stringify(call).includes('mise.tools.jobStart')))
  let tree = JSON.stringify(view.tree())
  assert.ok(tree.includes('Installing…'))
  assert.ok(tree.includes('View log'))
  await view.press({ text: 'View log' })
  await view.settled()
  tree = JSON.stringify(view.tree())
  assert.ok(tree.includes('Log · mise install jq'))
  assert.ok(tree.includes('Downloading jq...'))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('shows an approval callout for a workspace mise binary', async () => {
  const dashboard: DashboardData = {
    ...dashboardData,
    mise: { found: true, path: '/repo/bin/mise', configured: './bin/mise', source: 'workspace', workspaceBinary: true, approved: false, needsApproval: true },
    counts: { ...dashboardData.counts, tools: 0, missingTools: 0, tasks: 0, env: 0 },
  }
  const host = mockHost({
    requests: {
      'mise.dashboard': dashboard,
      'mise.binary.approve': { ok: true, mise: { ...dashboard.mise, approved: true, needsApproval: false } },
    },
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.ok(JSON.stringify(view.tree()).includes('Workspace mise binary needs approval'))
  assert.ok(JSON.stringify(view.tree()).includes('/repo/bin/mise'))
  await view.press({ text: 'Approve binary' })
  assert.ok(host.callsOf('plugin.request').length >= 2)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('defaults to the computer/Orca language and renders Chinese for zh-CN', async () => {
  const host = mockHost({ settings: { language: 'auto' }, requests: mockRequests() })
  const view = await mount(panel, { host, locale: 'zh-CN' })
  await view.settled()
  const tree = JSON.stringify(view.tree())
  assert.ok(tree.includes('工具'))
  assert.ok(tree.includes('任务'))
  assert.ok(tree.includes('设置'))
  assert.ok(tree.includes('添加工具'))
  assert.ok(tree.includes('ripgrep'))
  assert.ok(!tree.includes('Show all installed tools'))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('an explicit English language setting overrides a Chinese computer locale', async () => {
  const host = mockHost({ settings: { language: 'en' }, requests: mockRequests() })
  const view = await mount(panel, { host, locale: 'zh-CN' })
  await view.settled()
  const tree = JSON.stringify(view.tree())
  assert.ok(tree.includes('Tools'))
  assert.ok(tree.includes('Add tool'))
  assert.ok(!tree.includes('添加工具'))
  await view.unmount()
})

test('offers the package manager update command instead of failing mise self-update', async () => {
  const updateDashboard: DashboardData = {
    ...dashboardData,
    version: { current: '2026.10.21', latest: '2026.12.13', newVersionAvailable: true },
    update: {
      selfUpdateAvailable: false,
      manager: 'winget',
      packageId: 'jdx.mise',
      command: ['winget', 'upgrade', 'jdx.mise'],
      label: 'Update with winget',
      helpUrl: 'https://mise.jdx.dev/cli/self-update.html',
    },
  }
  const host = mockHost({
    requests: {
      ...mockRequests(),
      'mise.dashboard': updateDashboard,
      'mise.settings.selfUpdate': { terminalId: 'term-update', command: 'winget upgrade jdx.mise', message: 'Running: winget upgrade jdx.mise' },
    },
  })
  const view = await mount(panel, { host })
  await view.settled()
  await view.press({ text: 'Check updates' })
  await view.settled()
  const tree = JSON.stringify(view.tree())
  assert.ok(tree.includes('Update with winget'))
  assert.ok(tree.includes('Tool updates'))
  assert.ok(tree.includes('Check tool updates'))
  assert.ok(!tree.includes('>Update mise<'))
  await view.press({ text: 'Update with winget' })
  assert.ok(host.callsOf('plugin.request').some((call) => JSON.stringify(call).includes('mise.settings.selfUpdate')))
  assert.ok(JSON.stringify(view.tree()).includes('winget upgrade jdx.mise'))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('shows update documentation when no package manager is known', async () => {
  const updateDashboard: DashboardData = {
    ...dashboardData,
    version: { current: '2026.10.21', latest: '2026.12.13', newVersionAvailable: true },
    update: {
      selfUpdateAvailable: false,
      manager: 'unknown',
      label: 'How to update mise',
      helpUrl: 'https://mise.jdx.dev/cli/self-update.html',
    },
  }
  const host = mockHost({
    requests: {
      ...mockRequests(),
      'mise.dashboard': updateDashboard,
    },
  })
  const view = await mount(panel, { host, locale: 'zh-CN' })
  await view.settled()
  await view.press({ text: '检查更新' })
  await view.settled()
  const tree = JSON.stringify(view.tree())
  assert.ok(tree.includes('如何更新 mise'))
  assert.ok(!tree.includes('用 winget 更新'))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('loads slow overview counts after the fast dashboard paints', async () => {
  const fastDashboard: DashboardData = {
    ...dashboardData,
    counts: { tools: 0, missingTools: 0, tasks: 0, env: 0, daemonsRunning: 0, daemonsFailed: 0, bootstrapPending: 0 },
    summaryPending: true,
  }
  const host = mockHost({
    requests: {
      ...mockRequests(),
      'mise.dashboard': fastDashboard,
      'mise.dashboard.counts': {
        counts: { tools: 9, missingTools: 1, tasks: 4, env: 3, daemonsRunning: 2, daemonsFailed: 0, bootstrapPending: 0 },
      },
    },
  })
  const view = await mount(panel, { host })
  await view.settled()
  const tree = JSON.stringify(view.tree())
  assert.ok(tree.includes('9 tools'))
  assert.ok(tree.includes('4 tasks'))
  assert.ok(tree.includes('2 daemons running'))
  assert.ok(host.callsOf('plugin.request').some((call) => JSON.stringify(call).includes('mise.dashboard.counts')))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

const taskSummary = {
  name: 'build',
  source: '/repo/mise.toml',
  description: 'Build the project',
  run: ['echo build'],
  depends: ['lint'],
}

const taskInfo = {
  info: {
    name: 'build',
    description: 'Build the project',
    source: '/repo/mise.toml',
    run: 'echo build',
    usageSpec: {
      name: 'build',
      bin: 'build',
      flags: [],
      args: [{ name: 'target', required: true, help: 'Target to build' }],
    },
  },
  cache: null,
  template: null,
}

test('task list opens a focused detail view with actions, arguments and script', async () => {
  const host = mockHost({
    requests: {
      ...mockRequests(),
      'mise.tasks.list': {
        tasks: [taskSummary],
        monorepo: false,
        supported: true,
        templates: [],
        validation: { tasks_validated: 1, errors: 0, warnings: 0, issues: [] },
      },
      'mise.tasks.info': taskInfo,
    },
  })
  const view = await mount(panel, { host, persisted: { plugin: { activeTab: 'tasks' } } })
  await view.settled()
  const listTree = JSON.stringify(view.tree())
  assert.ok(listTree.includes('build'))
  assert.ok(listTree.includes('Build the project'))
  await view.press({ text: 'Details' })
  await view.settled()
  const detailTree = JSON.stringify(view.tree())
  assert.ok(detailTree.includes('Close details'))
  assert.ok(detailTree.includes('Arguments and flags'))
  assert.ok(detailTree.includes('Target to build'))
  assert.ok(detailTree.includes('Run script'))
  assert.ok(detailTree.includes('echo build'))
  assert.ok(detailTree.includes('Task details'))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('task parameters icon opens an inline form and validates required arguments', async () => {
  const host = mockHost({
    requests: {
      ...mockRequests(),
      'mise.tasks.list': {
        tasks: [taskSummary],
        monorepo: false,
        supported: true,
        templates: [],
        validation: { tasks_validated: 1, errors: 0, warnings: 0, issues: [] },
      },
      'mise.tasks.info': taskInfo,
      'mise.tasks.run': { terminalId: 'term-task', command: 'mise run build', message: 'Running task build' },
    },
  })
  const view = await mount(panel, { host, persisted: { plugin: { activeTab: 'tasks' } } })
  await view.settled()
  await view.press({ text: 'Parameters' })
  await view.settled()
  let tree = JSON.stringify(view.tree())
  assert.ok(tree.includes('Run with parameters'))
  assert.ok(tree.includes('Target to build'))
  await view.press({ text: 'Run with parameters' })
  await view.settled()
  assert.ok(!host.callsOf('plugin.request').some((call) => JSON.stringify(call).includes('mise.tasks.run')))
  tree = JSON.stringify(view.tree())
  assert.ok(tree.includes('Required argument: target'))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('affected tasks tolerate a selection without projects or tasks arrays', async () => {
  const host = mockHost({
    requests: {
      ...mockRequests(),
      'mise.tasks.list': {
        tasks: [taskSummary],
        monorepo: false,
        supported: true,
        templates: [],
        validation: { tasks_validated: 1, errors: 0, warnings: 0, issues: [] },
      },
      'mise.tasks.affected': {
        supported: true,
        selection: { base: 'HEAD~1', head: 'HEAD' } as never,
        choices: [],
      },
    },
  })
  const view = await mount(panel, { host, persisted: { plugin: { activeTab: 'tasks' } } })
  await view.settled()
  await view.press({ text: 'Affected tasks' })
  await view.settled()
  const tree = JSON.stringify(view.tree())
  assert.ok(tree.includes('No affected projects match the current git changes.'))
  assert.ok(!tree.includes('Cannot read properties'))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('env values reveal on click and source opens the defining file', async () => {
  const host = mockHost({
    requests: {
      ...mockRequests(),
      'mise.env.list': {
        envs: [
          { name: 'FOO', value: 'bar-baz', source: '/repo/mise.toml', line: 4, tool: 'mise' },
        ],
        pathValue: '/bin',
        unparsed: [],
      },
      'mise.open': { opened: true, message: 'Opened mise.toml:4' },
    },
  })
  const view = await mount(panel, { host, persisted: { plugin: { activeTab: 'env' } } })
  await view.settled()
  const hiddenTree = JSON.stringify(view.tree())
  assert.ok(hiddenTree.includes('FOO'))
  assert.ok(hiddenTree.includes('••••••••'))
  assert.ok(!hiddenTree.includes('bar-baz'))
  await view.press({ text: '••••••••' })
  await view.settled()
  assert.ok(JSON.stringify(view.tree()).includes('bar-baz'))
  await view.press({ text: /mise\.toml:4/ })
  await view.settled()
  const opened = host.callsOf('plugin.request').filter((call) => JSON.stringify(call).includes('mise.open'))
  assert.ok(opened.length >= 1)
  const payload = JSON.stringify(opened[opened.length - 1])
  assert.ok(payload.includes('/repo/mise.toml'))
  assert.ok(payload.includes('"line":4'))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('tasks tab explains untrusted configs and rescans after trusting', async () => {
  const untrustedDashboard: DashboardData = {
    ...dashboardData,
    problems: { ...dashboardData.problems, untrustedConfigs: ['/repo/mise.toml'] },
  }
  let trusted = false
  let taskCalls = 0
  const host = mockHost({
    requests: {
      ...mockRequests(),
      'mise.dashboard': untrustedDashboard,
      'mise.tasks.list': () => {
        taskCalls += 1
        return {
          tasks: trusted ? [taskSummary] : [],
          monorepo: false,
          supported: trusted,
          templates: [],
          validation: { tasks_validated: trusted ? 1 : 0, errors: 0, warnings: 0, issues: [] },
          ...(trusted ? {} : { error: 'Config files in /repo/mise.toml are not trusted.' }),
        }
      },
      'mise.workspace.trust': () => {
        trusted = true
        return { trusted: ['/repo/mise.toml'], errors: [], message: 'Trusted 1 config file' }
      },
    },
  })
  const view = await mount(panel, { host, persisted: { plugin: { activeTab: 'tasks' } } })
  await view.settled()
  let tree = JSON.stringify(view.tree())
  assert.ok(tree.includes('Tasks are hidden because mise config files are not trusted'))
  assert.ok(!tree.includes('No mise tasks found'))
  const callsBefore = taskCalls
  await view.press({ text: 'Trust and scan tasks' })
  await view.settled()
  tree = JSON.stringify(view.tree())
  assert.ok(host.callsOf('plugin.request').some((call) => JSON.stringify(call).includes('mise.workspace.trust')))
  assert.ok(taskCalls > callsBefore)
  assert.ok(tree.includes('build'))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('overview metrics switch tabs and load the selected section', async () => {
  const host = mockHost({
    requests: {
      ...mockRequests(),
      'mise.tasks.list': {
        tasks: [taskSummary],
        monorepo: false,
        supported: true,
        templates: [],
        validation: { tasks_validated: 1, errors: 0, warnings: 0, issues: [] },
      },
    },
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.ok(JSON.stringify(view.tree()).includes('3 tasks'))
  await view.press({ text: '3 tasks' })
  await view.settled()
  assert.ok(host.callsOf('plugin.request').some((call) => JSON.stringify(call).includes('mise.tasks.list')))
  assert.ok(JSON.stringify(view.tree()).includes('Build the project'))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('destructive tool prune requires inline confirmation', async () => {
  const host = mockHost({ requests: mockRequests() })
  const view = await mount(panel, { host })
  await view.settled()
  const pruneCalls = () => host.callsOf('plugin.request').filter((call) => JSON.stringify(call).includes('"action":"prune"')).length
  assert.equal(pruneCalls(), 0)
  await view.press({ text: 'Prune' })
  await view.settled()
  assert.equal(pruneCalls(), 0)
  assert.ok(JSON.stringify(view.tree()).includes('Confirm prune'))
  await view.press({ text: 'Confirm prune' })
  await view.settled()
  assert.ok(pruneCalls() >= 1)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('task detail validates required arguments before running', async () => {
  const host = mockHost({
    requests: {
      ...mockRequests(),
      'mise.tasks.list': {
        tasks: [taskSummary],
        monorepo: false,
        supported: true,
        templates: [],
        validation: { tasks_validated: 1, errors: 0, warnings: 0, issues: [] },
      },
      'mise.tasks.info': taskInfo,
      'mise.tasks.run': { terminalId: 'term-task', command: 'mise run build', message: 'Running task build' },
    },
  })
  const view = await mount(panel, { host, persisted: { plugin: { activeTab: 'tasks' } } })
  await view.settled()
  await view.press({ text: 'Details' })
  await view.settled()
  await view.press({ text: 'Run task' })
  await view.settled()
  assert.ok(!host.callsOf('plugin.request').some((call) => JSON.stringify(call).includes('mise.tasks.run')))
  assert.ok(JSON.stringify(view.tree()).includes('Required argument: target'))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('env toolbar actions are icon-only with tooltips and rows omit details', async () => {
  const host = mockHost({
    requests: {
      ...mockRequests(),
      'mise.env.list': {
        envs: [{ name: 'FOO', value: 'bar-baz', source: '/repo/mise.toml', line: 4, tool: 'mise' }],
        pathValue: '/bin',
        unparsed: [],
      },
    },
  })
  const view = await mount(panel, { host, persisted: { plugin: { activeTab: 'env' } } })
  await view.settled()
  let tree = JSON.stringify(view.tree())
  assert.ok(tree.includes('FOO'))
  assert.ok(!tree.includes('Hide details'))
  assert.ok(!tree.includes('bar-baz'))
  await view.press({ text: 'Show values' })
  await view.settled()
  assert.ok(JSON.stringify(view.tree()).includes('bar-baz'))
  await view.press({ text: 'Hide values' })
  await view.settled()
  tree = JSON.stringify(view.tree())
  assert.ok(!tree.includes('bar-baz'))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
