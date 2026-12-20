import { assert, mockHost, mount, test } from 'orca/testing'
import type { DashboardData, LockfileReport, ToolView } from './core/types'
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
  await view.press({ text: 'Add tool' })
  assert.ok(JSON.stringify(view.tree()).includes('Search registry'))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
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
  const tree = JSON.stringify(view.tree())
  assert.ok(tree.includes('Update with winget'))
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
