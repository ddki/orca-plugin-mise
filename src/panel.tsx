// Components panel entry. Orca compiles the TSX on load; there is no build step.
import {
  Badge,
  Button,
  Callout,
  Heading,
  IconButton,
  Row,
  Select,
  Spinner,
  Stack,
  Tab,
  Tabs,
  Text,
  read,
  set,
  plugin,
  type PanelContext,
} from './ui/i18n-ui'
import { initI18n, plural, tr } from './ui/i18n'
import BootstrapTab from './ui/bootstrap-tab'
import DaemonsTab from './ui/daemons-tab'
import EnvTab from './ui/env-tab'
import ProjectsTab from './ui/projects-tab'
import SettingsTab from './ui/settings-tab'
import TasksTab from './ui/tasks-tab'
import ToolsTab from './ui/tools-tab'
import { NoticeBar, openFile } from './ui/common'
import {
  action,
  activeTab,
  currentWorkspaceId,
  dashboard,
  dashboardLoading,
  daemonsState,
  loadDashboard,
  loadTab,
  notice,
  openExternal,
  refreshCurrentTab,
  request,
  selectedWorkspaceId,
  setNotice,
  type TabId,
} from './ui/state'

export function setup(ctx: PanelContext): void {
  void initI18n().then((dispose) => {
    if (dispose && !ctx.signal.aborted) ctx.subscriptions.push(dispose)
  })
  ctx.subscriptions.push(
    plugin.on('mise.changed', () => {
      void loadDashboard()
      void loadTab(read(activeTab))
    }),
    plugin.on('mise.focusTab', ({ tab }) => {
      set(activeTab, tab)
      void loadDashboard()
      void loadTab(tab)
    }),
    plugin.on('mise.notice', ({ text, tone }) => setNotice(text, tone)),
    plugin.on('mise.daemonsChanged', ({ state }) => set(daemonsState, state))
  )
  void loadDashboard().then(() => {
    const data = read(dashboard)
    // Only load tab data once the workspace and mise binary are usable; this avoids
    // running mise commands against an unapproved workspace binary.
    if (data?.enabled && data.workspace && data.mise.found && !data.mise.needsApproval) {
      void loadTab(read(activeTab))
    }
  })
}

async function selfUpdate(): Promise<void> {
  await action(async () => {
    const result = await request('mise.settings.selfUpdate', { workspaceId: currentWorkspaceId() })
    if (result.terminalId) {
      setNotice(result.message, 'success')
    } else {
      setNotice(result.message, 'warning')
      if (result.helpUrl) await openExternal(result.helpUrl)
    }
  })
}

async function ignoreVersion(latest: string): Promise<void> {
  await action(async () => {
    await request('mise.settings.ignoreVersion', { latest })
    setNotice(tr('Ignoring mise {version}', { version: latest }), 'neutral')
    await loadDashboard()
  })
}

async function approveBinary(approve: boolean): Promise<void> {
  await action(async () => {
    const result = await request('mise.binary.approve', { workspaceId: currentWorkspaceId(), approve })
    setNotice(result.ok ? (approve ? 'Workspace mise binary approved' : 'Workspace mise binary rejected') : 'Could not update binary approval', result.ok ? 'success' : 'warning')
    await loadDashboard()
  })
}

async function trustConfigFiles(): Promise<void> {
  await action(async () => {
    const result = await request('mise.workspace.trust', { workspaceId: currentWorkspaceId() }, { timeoutMs: 120_000 })
    setNotice(result.message, result.errors.length ? 'warning' : 'success')
    await loadDashboard()
  })
}

function switchTab(tab: TabId): void {
  set(activeTab, tab)
  void loadTab(tab)
}

export default function Panel() {
  const data = read(dashboard)
  const loading = read(dashboardLoading)
  const tab = read(activeTab)
  const workspaceValue = read(selectedWorkspaceId) || data?.workspace?.id || ''
  const workspaces = data?.workspaces ?? []
  const workspaceOptions = workspaces.map((workspace) => ({
    value: workspace.id,
    label: `${workspace.name}${workspace.branch ? ` (${workspace.branch})` : ''}${workspace.local ? '' : ` · ${workspace.hostId ?? 'remote'}`}`,
  }))
  const version = data?.version
  const updateInfo = data?.update
  const canUpdate = Boolean(updateInfo?.selfUpdateAvailable || updateInfo?.command?.length || updateInfo?.commandText)
  const showUpdate = Boolean(version?.newVersionAvailable && version.latest && data?.ignoredVersion !== version.latest)
  return (
    <Stack gap="md">
      <Row justify="between" align="center" gap="sm" wrap>
        <Row gap="xs" align="center">
          <Heading level={2}>mise</Heading>
          {version?.current ? <Badge tone="neutral">v{version.current}</Badge> : null}
          {data?.mise.workspaceBinary ? <Badge tone={data.mise.approved ? 'success' : 'warning'}>{data.mise.approved ? 'workspace binary approved' : 'workspace binary'}</Badge> : null}
        </Row>
        <Row gap="xs" align="center">
          {workspaceOptions.length > 1 ? (
            <Select
              label="Workspace"
              labelHidden
              value={workspaceValue}
              options={workspaceOptions}
              onChange={(value) => {
                set(selectedWorkspaceId, value)
                void loadDashboard()
                void loadTab(read(activeTab))
              }}
            />
          ) : null}
          <IconButton icon="refresh" label="Refresh mise data" tooltip="Refresh mise data" variant="outline" onPress={() => refreshCurrentTab()} />
        </Row>
      </Row>
      {data?.workspace ? (
        <Text muted size="xs">
          {data.workspace.name}
          {data.workspace.branch ? ` · ${data.workspace.branch}` : ''} · {data.workspace.path}
        </Text>
      ) : null}
      {loading && !data ? (
        <Row gap="sm" align="center">
          <Spinner label="Loading mise data" />
          <Text muted size="sm">
            Loading mise data…
          </Text>
        </Row>
      ) : null}
      {data && !data.enabled ? (
        <Callout tone="warning" title="mise plugin is disabled">
          <Text size="sm">Turn `enable` back on in Orca Settings → Plugins → mise to use tools, tasks, environments and daemons.</Text>
        </Callout>
      ) : null}
      {data && !data.workspace ? (
        <Callout tone="neutral" title="No workspace is focused">
          <Text size="sm">Open a worktree or folder workspace in Orca, then refresh this panel.</Text>
        </Callout>
      ) : null}
      {data && data.workspace && !data.mise.found ? (
        <Callout tone="danger" title="mise binary not found">
          <Stack gap="xs">
            <Text size="sm">{data.mise.error ?? 'Install mise and make sure it is on PATH, or set mise.binPath in the plugin settings.'}</Text>
            <Row gap="xs">
              <Button size="xs" icon="open-external" onPress={() => void openExternal('https://mise.jdx.dev/getting-started.html')}>
                Install mise
              </Button>
              <Button size="xs" variant="ghost" icon="settings" onPress={() => switchTab('settings')}>
                Plugin settings
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : null}
      {data?.mise.needsApproval ? (
        <Callout tone="warning" title="Workspace mise binary needs approval">
          <Stack gap="xs">
            <Text size="sm">
              `mise.binPath` runs a program inside this workspace: {data.mise.path}. It has not been approved yet, so no mise command runs until you approve it.
            </Text>
            <Row gap="xs">
              <Button size="xs" icon="check" onPress={() => void approveBinary(true)}>
                Approve binary
              </Button>
              <Button size="xs" variant="ghost" tone="danger" onPress={() => void approveBinary(false)}>
                Reject
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : null}
      {data?.message && !data.mise.needsApproval && data.mise.found ? (
        <Callout tone="warning" title="mise status">
          <Text size="sm">{data.message}</Text>
        </Callout>
      ) : null}
      {showUpdate && version?.latest ? (
        <Callout tone="warning" title={tr('New mise version available: {version}', { version: version.latest })}>
          <Stack gap="xs">
            <Text size="sm">Current version: {version.current}.</Text>
            <Row gap="xs" wrap>
              {canUpdate ? (
                <Button size="xs" icon="download" onPress={() => void selfUpdate()}>
                  {tr(updateInfo?.label ?? 'Update mise')}
                </Button>
              ) : (
                <Button size="xs" icon="download" onPress={() => void openExternal(updateInfo?.helpUrl ?? 'https://mise.jdx.dev/cli/self-update.html')}>
                  {tr('How to update mise')}
                </Button>
              )}
              <Button size="xs" variant="ghost" icon="open-external" onPress={() => void openExternal('https://github.com/jdx/mise/blob/HEAD/CHANGELOG.md')}>
                Changelog
              </Button>
              <Button size="xs" variant="ghost" onPress={() => void ignoreVersion(version.latest as string)}>
                Ignore
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : null}
      {data?.problems.unparsedConfigs.length ? (
        <Callout tone="warning" title={plural('{count} mise config file does not parse', '{count} mise config files do not parse', data.problems.unparsedConfigs.length)}>
          <Stack gap="xs">
            <Text size="sm">Panels keep showing the last readable state; running or watching tasks is refused until the file parses.</Text>
            {data.problems.unparsedConfigs.slice(0, 6).map((file) => (
              <Row key={file} justify="between" align="center" gap="sm">
                <Text size="sm">{file}</Text>
                <Button size="xs" variant="ghost" icon="file-text" onPress={() => void openFile(file)}>
                  Open
                </Button>
              </Row>
            ))}
          </Stack>
        </Callout>
      ) : null}
      {data?.problems.untrustedConfigs.length ? (
        <Callout tone="warning" title={plural('{count} mise config file is not trusted', '{count} mise config files are not trusted', data.problems.untrustedConfigs.length)}>
          <Stack gap="xs">
            <Text size="sm">mise skips these files until you trust them, so tools, tasks and environment variables from them are hidden.</Text>
            {data.problems.untrustedConfigs.slice(0, 6).map((file) => (
              <Text key={file} size="sm">
                {file}
              </Text>
            ))}
            <Row gap="xs">
              <Button size="xs" icon="check" onPress={() => void trustConfigFiles()}>
                Trust config files
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : null}
      {data?.problems.taskErrors ? (
        <Callout tone="warning" title={plural('{count} task validation error', '{count} task validation errors', data.problems.taskErrors)}>
          <Stack gap="xs">
            <Text size="sm">Task dependencies, usage specs or daemon references need attention.</Text>
            <Button size="xs" variant="ghost" icon="next" onPress={() => switchTab('tasks')}>
              Open Tasks
            </Button>
          </Stack>
        </Callout>
      ) : null}
      <NoticeBar />
      {data?.workspace && data.mise.found && !data.mise.needsApproval && data.enabled ? (
        <Tabs
          label={tr('mise sections')}
          value={tab}
          onChange={(value) => {
            const next = value as TabId
            set(activeTab, next)
            void loadTab(next)
          }}
        >
          <Tab value="tools" label={tr('Tools')} icon="package">
            <ToolsTab />
          </Tab>
          <Tab value="tasks" label={tr('Tasks')} icon="play">
            <TasksTab />
          </Tab>
          <Tab value="env" label={tr('Env')} icon="globe">
            <EnvTab />
          </Tab>
          <Tab value="daemons" label={tr('Daemons')} icon="database">
            <DaemonsTab />
          </Tab>
          <Tab value="bootstrap" label={tr('Bootstrap')} icon="rocket">
            <BootstrapTab />
          </Tab>
          <Tab value="projects" label={tr('Projects')} icon="folder">
            <ProjectsTab />
          </Tab>
          <Tab value="settings" label={tr('Settings')} icon="settings">
            <SettingsTab />
          </Tab>
        </Tabs>
      ) : null}
      {data && data.enabled && data.mise.found && data.workspace && !data.mise.needsApproval ? (
        <Text muted size="xs">
          {tr('mise plugin · {tools} tools · {tasks} tasks · {envs} env vars', {
            tools: data.counts.tools,
            tasks: data.counts.tasks,
            envs: data.counts.env,
          })}
          {data.counts.daemonsRunning ? plural(' · {count} daemon running', ' · {count} daemons running', data.counts.daemonsRunning) : ''}
        </Text>
      ) : null}
    </Stack>
  )
}
