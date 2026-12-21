// Components panel entry. Orca compiles the TSX on load; there is no build step.
import {
  Badge,
  Box,
  Button,
  Callout,
  Heading,
  IconButton,
  Row,
  Select,
  Skeleton,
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
import { LoadingBlock, NoticeBar, openFile } from './ui/common'
import {
  action,
  activeTab,
  currentWorkspaceId,
  dashboard,
  dashboardLoading,
  daemonsState,
  loadDashboardAndActiveTab,
  loadDashboardAndCounts,
  loadDashboardCounts,
  loadTab,
  notice,
  openExternal,
  refreshCurrentTab,
  request,
  selectedWorkspaceId,
  setNotice,
  trustWorkspaceConfigs,
  upsertToolJob,
  type TabId,
} from './ui/state'

export function setup(ctx: PanelContext): void {
  void initI18n().then((dispose) => {
    if (dispose && !ctx.signal.aborted) ctx.subscriptions.push(dispose)
  })
  ctx.subscriptions.push(
    plugin.on('mise.changed', () => {
      void loadDashboardAndActiveTab()
    }),
    plugin.on('mise.focusTab', ({ tab }) => {
      set(activeTab, tab)
      void loadDashboardAndActiveTab()
    }),
    plugin.on('mise.notice', ({ text, tone }) => setNotice(text, tone)),
    plugin.on('mise.daemonsChanged', ({ state }) => set(daemonsState, state)),
    plugin.on('mise.toolJob', ({ job }) => upsertToolJob(job))
  )
  // Fast dashboard first, then the active tab, then the slower footer counts.
  void loadDashboardAndActiveTab()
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
    await loadDashboardAndCounts()
  })
}

async function approveBinary(approve: boolean): Promise<void> {
  await action(async () => {
    const result = await request('mise.binary.approve', { workspaceId: currentWorkspaceId(), approve })
    setNotice(result.ok ? (approve ? 'Workspace mise binary approved' : 'Workspace mise binary rejected') : 'Could not update binary approval', result.ok ? 'success' : 'warning')
    await loadDashboardAndCounts()
  })
}

async function trustConfigFiles(): Promise<void> {
  await action(trustWorkspaceConfigs)
}

function switchTab(tab: TabId): void {
  set(activeTab, tab)
  void loadTab(tab).then(() => loadDashboardCounts())
}

function OverviewMetric({
  tab,
  icon,
  label,
  tone,
  active,
  onPress,
}: {
  tab: TabId
  icon: 'package' | 'play' | 'globe' | 'database' | 'rocket'
  label: string
  tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
  active: boolean
  onPress: (tab: TabId) => void
}) {
  return (
    <Button
      size="xs"
      variant={active ? 'outline' : 'ghost'}
      tone={tone}
      icon={icon}
      tooltip={tr('Open {section}', { section: label })}
      onPress={() => onPress(tab)}
    >
      {label}
    </Button>
  )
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
  const counts = data?.counts
  const showSummary = Boolean(data && data.enabled && data.mise.found && data.workspace && !data.mise.needsApproval)
  return (
    <Stack gap="md">
      {showUpdate && version?.latest ? (
        <Callout tone="warning" title={tr('New mise version available: {version}', { version: version.latest })}>
          <Row justify="between" align="center" gap="sm" wrap>
            <Text size="sm">{tr('Current version: {version}', { version: version.current ?? 'unknown' })}</Text>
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
          </Row>
        </Callout>
      ) : null}
      <Box direction="column" gap="sm" padding="sm" border radius="md" background="card">
        <Row justify="between" align="center" gap="sm" wrap>
          <Row gap="xs" align="center" wrap>
            <Heading level={2}>mise (Unofficial)</Heading>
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
                  void loadDashboardAndActiveTab()
                }}
              />
            ) : null}
            <IconButton icon="refresh" label="Refresh mise data" tooltip="Refresh mise data" variant="outline" onPress={() => refreshCurrentTab()} />
          </Row>
        </Row>
        {data?.workspace ? (
          <Row gap="xs" align="center" wrap>
            <Badge tone="neutral">{data.workspace.name}</Badge>
            {data.workspace.branch ? <Badge tone="neutral">{data.workspace.branch}</Badge> : null}
            <Box grow minWidth={0}>
              <Text muted size="xs" truncate>
                {data.workspace.path}
              </Text>
            </Box>
          </Row>
        ) : null}
        {showSummary ? (
          <Box direction="row" gap="xs" align="center" wrap minHeight={30}>
            {data?.summaryPending ? (
              <>
                <Skeleton shape="text" label="Loading mise overview" />
                <Text muted size="xs">
                  Loading overview…
                </Text>
              </>
            ) : counts ? (
              <>
                <OverviewMetric
                  tab="tools"
                  icon="package"
                  label={`${plural('{count} tool', '{count} tools', counts.tools)}${counts.missingTools ? ` · ${tr('{count} missing', { count: counts.missingTools })}` : ''}`}
                  tone={counts.missingTools ? 'warning' : 'neutral'}
                  active={tab === 'tools'}
                  onPress={switchTab}
                />
                <OverviewMetric
                  tab="tasks"
                  icon="play"
                  label={plural('{count} task', '{count} tasks', counts.tasks)}
                  active={tab === 'tasks'}
                  onPress={switchTab}
                />
                <OverviewMetric
                  tab="env"
                  icon="globe"
                  label={plural('{count} env var', '{count} env vars', counts.env)}
                  active={tab === 'env'}
                  onPress={switchTab}
                />
                <OverviewMetric
                  tab="daemons"
                  icon="database"
                  label={`${plural('{count} daemon running', '{count} daemons running', counts.daemonsRunning)}${counts.daemonsFailed ? ` · ${tr('{count} failed', { count: counts.daemonsFailed })}` : ''}`}
                  tone={counts.daemonsFailed ? 'danger' : counts.daemonsRunning ? 'success' : 'neutral'}
                  active={tab === 'daemons'}
                  onPress={switchTab}
                />
                {counts.bootstrapPending ? (
                  <OverviewMetric
                    tab="bootstrap"
                    icon="rocket"
                    label={plural('{count} bootstrap pending', '{count} bootstrap pending', counts.bootstrapPending)}
                    tone="warning"
                    active={tab === 'bootstrap'}
                    onPress={switchTab}
                  />
                ) : null}
              </>
            ) : null}
          </Box>
        ) : null}
      </Box>
      {loading && !data ? (
        <LoadingBlock label="Loading mise data…" rows={2} />
      ) : null}
      <NoticeBar />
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
      {data?.workspace && data.mise.found && !data.mise.needsApproval && data.enabled ? (
        <Tabs
          label={tr('mise sections')}
          value={tab}
          onChange={(value) => {
            const next = value as TabId
            set(activeTab, next)
            void loadTab(next).then(() => loadDashboardCounts())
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
    </Stack>
  )
}
