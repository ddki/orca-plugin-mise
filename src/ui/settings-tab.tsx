import {
  Badge,
  Button,
  Callout,
  CodeView,
  Collapsible,
  IconButton,
  Input,
  KeyValue,
  Row,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  atom,
  read,
  set,
  type TableRow,
} from './i18n-ui'
import type { ConfigProblem, MiseSettingView } from '../core/types'
import { SUPPORTED_LANGUAGES } from '../i18n'
import { ConfirmButton, EmptyHint, LoadingBlock, LoadingLine, SearchRow, formatTime, openFile } from './common'
import { languageSettingAtom, normalizeLanguageSetting, plural, setLanguage, tr } from './i18n'
import {
  action,
  currentWorkspaceId,
  dashboard,
  diagnostics,
  diagnosticsLoading,
  extensionLoading,
  extensionReport,
  loadDashboardAndCounts,
  loadDiagnostics,
  loadSettings,
  openExternal,
  request,
  setNotice,
  settingsData,
  settingsError,
  settingsEditFile,
  settingsEditKey,
  settingsEditOpen,
  settingsEditValue,
  settingsExpandedLogs,
  settingsLoading,
  settingsSearch,
} from './state'

const settingActionLoading = atom<string | null>(null)
const doctorOutput = atom<string | null>(null)
const doctorLoading = atom(false)
const fmtLoading = atom(false)
const trustLoading = atom(false)

async function editSetting(): Promise<void> {
  const key = read(settingsEditKey).trim()
  if (!key) {
    setNotice('Setting key is required', 'warning')
    return
  }
  set(settingActionLoading, `edit:${key}`)
  try {
    await action(async () => {
      const result = await request('mise.settings.edit', {
        workspaceId: currentWorkspaceId(),
        key,
        value: read(settingsEditValue),
        file: read(settingsEditFile).trim() || 'mise.toml',
      })
      setNotice(result.message, 'success')
      set(settingsEditOpen, false)
      await loadSettings()
      await loadDashboardAndCounts()
    })
  } finally {
    set(settingActionLoading, null)
  }
}

async function runDoctor(): Promise<void> {
  set(doctorLoading, true)
  try {
    await action(async () => {
      const result = await request('mise.settings.doctor', { workspaceId: currentWorkspaceId() }, { timeoutMs: 120_000 })
      set(doctorOutput, result.output)
    })
  } finally {
    set(doctorLoading, false)
  }
}

async function runFmt(): Promise<void> {
  set(fmtLoading, true)
  try {
    await action(async () => {
      const result = await request('mise.settings.fmt', { workspaceId: currentWorkspaceId() })
      setNotice(result.message, 'success')
      await loadSettings()
    })
  } finally {
    set(fmtLoading, false)
  }
}

async function trustConfigs(): Promise<void> {
  set(trustLoading, true)
  try {
    await action(async () => {
      const result = await request('mise.workspace.trust', { workspaceId: currentWorkspaceId() }, { timeoutMs: 120_000 })
      setNotice(result.message, result.errors.length ? 'warning' : 'success')
      await loadDashboardAndCounts()
      await loadSettings()
      void loadDiagnostics()
    })
  } finally {
    set(trustLoading, false)
  }
}

async function approveBinary(approve: boolean): Promise<void> {
  set(settingActionLoading, approve ? 'approve' : 'reject')
  try {
    await action(async () => {
      const result = await request('mise.binary.approve', { workspaceId: currentWorkspaceId(), approve })
      setNotice(result.ok ? (approve ? 'Workspace mise binary approved' : 'Workspace mise binary rejected') : 'Could not update binary approval', result.ok ? 'success' : 'warning')
      await loadDashboardAndCounts()
      await loadSettings()
    })
  } finally {
    set(settingActionLoading, null)
  }
}

async function runSelfUpdate(): Promise<void> {
  set(settingActionLoading, 'update')
  try {
    await action(async () => {
      const result = await request('mise.settings.selfUpdate', { workspaceId: currentWorkspaceId() })
      if (result.terminalId) {
        setNotice(result.message, 'success')
      } else {
        setNotice(result.message, 'warning')
        if (result.helpUrl) await openExternal(result.helpUrl)
      }
    })
  } finally {
    set(settingActionLoading, null)
  }
}

async function ignoreVersion(): Promise<void> {
  const version = read(settingsData)?.version ?? read(dashboard)?.version
  if (!version?.latest) return
  set(settingActionLoading, 'ignore')
  try {
    await action(async () => {
      await request('mise.settings.ignoreVersion', { latest: version.latest as string })
      setNotice(tr('Ignoring mise {version}', { version: version.latest }), 'neutral')
      await loadDashboardAndCounts()
      await loadSettings()
    })
  } finally {
    set(settingActionLoading, null)
  }
}

async function configureExtensions(write: boolean): Promise<void> {
  set(extensionLoading, true)
  try {
    await action(async () => {
      const report = await request('mise.extensions.configure', { workspaceId: currentWorkspaceId(), write }, { timeoutMs: 120_000 })
      set(extensionReport, report)
      if (write) {
        setNotice(report.error ?? plural('Configured {count} VS Code extension', 'Configured {count} VS Code extensions', report.extensions.length), report.error ? 'warning' : 'success')
        await loadSettings()
      }
    })
  } finally {
    set(extensionLoading, false)
  }
}

function problemRows(problems: ConfigProblem[], prefix: string): TableRow[] {
  return problems.map((problem, index) => ({
    key: `${prefix}:${problem.path}:${problem.line ?? 0}:${problem.key}:${index}`,
    cells: {
      file: problem.path,
      line: problem.line ?? '—',
      kind: problem.kind,
      key: problem.key || '—',
      message: problem.message,
    },
  }))
}

function DiagnosticsSection() {
  const data = read(diagnostics)
  const dashboardData = read(dashboard)
  return (
    <Collapsible title="Config and task diagnostics" defaultOpen={true}>
      <Stack gap="sm">
        <Row gap="xs" wrap>
          <Button size="sm" variant="outline" icon="refresh" onPress={() => void loadDiagnostics()} disabled={read(diagnosticsLoading)}>
            Run diagnostics
          </Button>
          {dashboardData?.problems.untrustedConfigs.length ? (
            <Button size="sm" variant="outline" icon="check" onPress={() => void trustConfigs()} disabled={read(trustLoading)}>
              Trust config files
            </Button>
          ) : null}
        </Row>
        {read(diagnosticsLoading) && data ? <LoadingLine label="Checking config keys and task definitions…" /> : null}
        {read(diagnosticsLoading) && !data ? <LoadingBlock label="Checking config keys and task definitions…" rows={2} /> : null}
        {data && !data.supported ? (
          <Text muted size="sm">
            Unknown/deprecated key checks need mise 2026.10.14+. Task validation below still runs on mise 2025.11.4+.
          </Text>
        ) : null}
        {data?.unparsed.length ? (
          <Callout tone="danger" title={plural('{count} mise config file does not parse', '{count} mise config files do not parse', data.unparsed.length)}>
            <Stack gap="xs">
              {data.unparsed.map((file) => (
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
        {data?.configProblems.length ? (
          <Stack gap="xs">
            <Text weight="medium" size="sm">
              Config key problems ({data.configProblems.length})
            </Text>
            <Table
              label="Config key problems"
              columns={[
                { key: 'file', label: 'File', width: 'auto' },
                { key: 'line', label: 'Line', width: 'auto' },
                { key: 'kind', label: 'Kind', width: 'auto' },
                { key: 'key', label: 'Key', width: 'auto' },
                { key: 'message', label: 'Message', width: 'auto', hideBelow: 'sm' },
              ]}
              rows={problemRows(data.configProblems, 'config')}
              maxHeight="md"
              onRowAction={(row) => {
                const problem = data.configProblems.find((entry, index) => `config:${entry.path}:${entry.line ?? 0}:${entry.key}:${index}` === row.key)
                if (problem) void openFile(problem.path)
              }}
            />
          </Stack>
        ) : null}
        {data?.taskValidation && (data.taskValidation.errors > 0 || data.taskValidation.warnings > 0) ? (
          <Stack gap="xs">
            <Text weight="medium" size="sm">
              {tr(
                `Task validation · {errors} ${data.taskValidation.errors === 1 ? 'error' : 'errors'}, {warnings} ${data.taskValidation.warnings === 1 ? 'warning' : 'warnings'}`,
                { errors: data.taskValidation.errors, warnings: data.taskValidation.warnings }
              )}
            </Text>
            <Table
              label="Task validation issues"
              columns={[
                { key: 'task', label: 'Task', width: 'auto' },
                { key: 'severity', label: 'Severity', width: 'auto' },
                { key: 'category', label: 'Category', width: 'auto' },
                { key: 'message', label: 'Message', width: 'auto', hideBelow: 'sm' },
              ]}
              rows={data.taskValidation.issues.map((issue, index) => ({
                key: `${issue.task}:${issue.category}:${index}`,
                cells: {
                  task: issue.task,
                  severity: issue.severity,
                  category: issue.category,
                  message: issue.message,
                },
              }))}
              maxHeight="md"
            />
          </Stack>
        ) : data?.taskValidation ? (
          <Text muted size="sm">
            {tr(
              data.taskValidation.tasks_validated === 1
                ? 'Task validation: {count} task validated, no problems found.'
                : 'Task validation: {count} tasks validated, no problems found.',
              { count: data.taskValidation.tasks_validated }
            )}
          </Text>
        ) : null}
        {data && !data.unparsed.length && !data.configProblems.length && !data.taskValidation?.issues.length && !read(diagnosticsLoading) ? (
          <Callout tone="success" title="No config key or task definition problems found" />
        ) : null}
      </Stack>
    </Collapsible>
  )
}

function ExtensionConfigSection() {
  const report = read(extensionReport)
  const rows: TableRow[] = (report?.extensions ?? []).map((entry, index) => ({
    key: `${entry.extensionId}:${entry.tool}:${index}`,
    cells: {
      extension: entry.extensionId,
      tool: entry.tool,
      keys: Object.keys(entry.settings).join(', '),
      values: Object.entries(entry.settings).map(([key, value]) => `${key} = ${JSON.stringify(value)}`).join('\n'),
    },
  }))
  return (
    <Collapsible title="VS Code extension configuration" description="Port of mise-vscode's automatic SDK configuration; writes .vscode/settings.json and mise-tools symlinks in this workspace." defaultOpen={false}>
      <Stack gap="sm">
        <Row gap="xs" wrap>
          <Button size="sm" variant="outline" icon="search" onPress={() => void configureExtensions(false)} disabled={read(extensionLoading)}>
            Preview settings
          </Button>
          <Button size="sm" icon="settings" onPress={() => void configureExtensions(true)} disabled={read(extensionLoading)}>
            Configure extensions now
          </Button>
        </Row>
        {read(extensionLoading) ? <LoadingLine label="Resolving extension and tool paths…" /> : null}
        {report ? (
          <Stack gap="xs">
            {report.error ? (
              <Callout tone="danger" title="Extension configuration failed">
                <Text size="sm">{report.error}</Text>
              </Callout>
            ) : (
              <KeyValue
                items={[
                  { label: 'Mode', value: report.written ? 'written to .vscode/settings.json' : 'preview only', tone: report.written ? 'success' : 'neutral' },
                  { label: 'Settings file', value: report.settingsPath ?? '—', code: true },
                  { label: 'Extensions matched', value: report.extensions.length },
                  { label: 'Symlinks folder', value: report.symlinksFolder, code: true },
                  { label: 'mise reshim ran', value: report.shimsRan ? 'yes' : 'no' },
                  ...(report.updatedKeys?.length ? [{ label: 'Updated keys', value: report.updatedKeys.length }] : []),
                ]}
              />
            )}
            {report.warnings.map((warning) => (
              <Callout key={warning} tone="warning" title="Configuration warning">
                <Text size="sm">{warning}</Text>
              </Callout>
            ))}
            {rows.length ? (
              <Table
                label="Extension configuration"
                columns={[
                  { key: 'extension', label: 'Extension', width: 'auto' },
                  { key: 'tool', label: 'Tool', width: 'auto' },
                  { key: 'keys', label: 'Settings', width: 'auto', hideBelow: 'sm' },
                  { key: 'values', label: 'Values', width: 'auto', hideBelow: 'md' },
                ]}
                rows={rows}
                maxHeight="md"
              />
            ) : (
              <Text muted size="sm">
                No supported extension matched a tool active in this workspace. Check mise settings such as configureExtensionsUseShims and the include/ignore lists.
              </Text>
            )}
          </Stack>
        ) : (
          <Text muted size="sm">
            Uses the same supported-extension table as mise-vscode (Python, Go, Java, Ruff, Deno, Bun, Shellcheck, Node, PHP, Julia, Dart, Flutter, Zig, Biome, Oxc, Bazel, Swift, Pkl, Hadolint, and more), plus customBinaryExtensions and customFolderExtensions from settings.
          </Text>
        )}
      </Stack>
    </Collapsible>
  )
}

export default function SettingsTab() {
  const data = read(settingsData)
  const dashboardData = read(dashboard)
  const query = read(settingsSearch).trim().toLowerCase()
  const settings = (data?.settings ?? []).filter((setting) => {
    if (!query) return true
    return `${setting.key} ${String(setting.value ?? '')} ${setting.description ?? ''} ${setting.source ?? ''}`.toLowerCase().includes(query)
  })
  const rows: TableRow[] = settings.map((setting) => ({
    key: setting.key,
    cells: {
      key: setting.key,
      value: typeof setting.value === 'object' ? JSON.stringify(setting.value) : String(setting.value ?? ''),
      source: setting.source ?? '—',
      description: setting.description ?? '—',
    },
  }))
  const version = data?.version ?? dashboardData?.version
  const updateInfo = data?.update ?? dashboardData?.update
  const canUpdate = Boolean(updateInfo?.selfUpdateAvailable || updateInfo?.command?.length || updateInfo?.commandText)
  const selectedSetting = settings.find((setting) => setting.key === read(settingsEditKey))
  const busy = read(settingActionLoading)
  return (
    <Stack gap="md">
      <Row gap="xs" align="end" wrap>
        <Select
          label={tr('Interface language')}
          value={read(languageSettingAtom)}
          options={SUPPORTED_LANGUAGES.map((language) => ({
            value: language.value,
            label: language.value === 'auto' ? tr(language.label) : language.label,
          }))}
          onChange={(value) => {
            void setLanguage(normalizeLanguageSetting(value)).then((error) => {
              if (error) setNotice(error, 'danger')
            })
          }}
        />
        <Text muted size="xs">
          {tr("Plugin language follows Orca's UI language, which by default matches your computer language. The worker uses the same language for notifications and messages.")}
        </Text>
      </Row>
      <Row gap="xs" align="center" wrap>
        <IconButton
          icon="refresh"
          label="Refresh mise settings"
          tooltip="Refresh mise settings"
          variant="outline"
          disabled={read(settingsLoading)}
          onPress={() => void action(async () => { await loadSettings(); await loadDiagnostics(); await loadDashboardAndCounts() })}
        />
        <Button variant="outline" icon="info" onPress={() => void runDoctor()} disabled={read(doctorLoading)}>
          {read(doctorLoading) ? 'Running mise doctor…' : 'Run mise doctor'}
        </Button>
        <Button variant="outline" icon="settings" onPress={() => void runFmt()} disabled={read(fmtLoading)}>
          {read(fmtLoading) ? 'Formatting mise config…' : 'Run mise fmt'}
        </Button>
        <Text muted size="xs">
          {tr('{shown} of {total} settings', { shown: settings.length, total: data?.settings.length ?? 0 })}
        </Text>
      </Row>
      {read(settingsLoading) && data ? <LoadingLine label="Reading mise settings and version…" /> : null}
      {read(settingsLoading) && !data ? <LoadingBlock label="Reading mise settings and version…" rows={3} /> : null}
      {read(settingsError) ? (
        <Callout tone="warning" title="Could not read mise settings">
          <Stack gap="xs">
            <Text size="sm">{read(settingsError)}</Text>
            <Row>
              <Button size="xs" icon="refresh" onPress={() => void action(async () => { await loadSettings(); await loadDashboardAndCounts() })} disabled={read(settingsLoading)}>
                Retry
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : null}
      {version ? (
        <KeyValue
          items={[
            { label: 'mise version', value: version.current || 'unknown', code: true },
            { label: 'Latest version', value: version.latest ?? 'unknown', tone: version.newVersionAvailable ? 'warning' : 'neutral' },
            { label: 'Update available', value: version.newVersionAvailable ? 'yes' : 'no', tone: version.newVersionAvailable ? 'warning' : 'success' },
            ...(dashboardData?.ignoredVersion ? [{ label: 'Ignored update', value: dashboardData.ignoredVersion }] : []),
          ]}
        />
      ) : null}
      {version?.newVersionAvailable && version.latest && dashboardData?.ignoredVersion !== version.latest ? (
        <Callout tone="warning" title={`New mise version available: ${version.latest}`}>
          <Stack gap="xs">
            <Text size="sm">
              Current version: {version.current}. Self-updating runs `mise self-update -y` in a terminal.
            </Text>
            <Row gap="xs" wrap>
              {canUpdate ? (
                <Button size="sm" icon="download" onPress={() => void runSelfUpdate()} disabled={busy !== null}>
                  {tr(updateInfo?.label ?? 'Update mise')}
                </Button>
              ) : (
                <Button size="sm" icon="download" onPress={() => void openExternal(updateInfo?.helpUrl ?? 'https://mise.jdx.dev/cli/self-update.html')} disabled={busy !== null}>
                  {tr('How to update mise')}
                </Button>
              )}
              <Button size="sm" variant="ghost" icon="open-external" onPress={() => void openExternal('https://github.com/jdx/mise/blob/HEAD/CHANGELOG.md')}>
                Changelog
              </Button>
              <Button size="sm" variant="ghost" onPress={() => void ignoreVersion()} disabled={busy !== null}>
                Ignore this version
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : null}
      <Collapsible title="Workspace mise binary" defaultOpen={Boolean(dashboardData?.mise.workspaceBinary)}>
        <Stack gap="sm">
          <KeyValue
            items={[
              { label: 'Binary', value: dashboardData?.mise.path ?? 'not found', code: true },
              { label: 'Configured as', value: dashboardData?.mise.configured ?? 'mise', code: true },
              { label: 'Source', value: dashboardData?.mise.source ?? '—' },
              { label: 'Inside workspace', value: dashboardData?.mise.workspaceBinary ? 'yes' : 'no', tone: dashboardData?.mise.workspaceBinary ? 'warning' : 'neutral' },
              { label: 'Approved', value: dashboardData?.mise.workspaceBinary ? (dashboardData.mise.approved ? 'yes' : 'no') : 'n/a', tone: dashboardData?.mise.needsApproval ? 'danger' : 'success' },
            ]}
          />
          {dashboardData?.mise.workspaceBinary ? (
            <Row gap="xs" wrap>
              <Button size="sm" icon="check" onPress={() => void approveBinary(true)} disabled={busy !== null}>
                Approve this binary
              </Button>
              <ConfirmButton
                confirmKey="settings-revoke-binary"
                label="Revoke approval"
                confirmLabel="Confirm revoke approval"
                icon="close"
                tone="danger"
                variant="outline"
                size="sm"
                disabled={busy !== null}
                onConfirm={() => approveBinary(false)}
              />
            </Row>
          ) : (
            <Text muted size="sm">
              Point mise.binPath at a binary inside the workspace (for example ./bin/mise) and it must be explicitly approved here before any mise command runs.
            </Text>
          )}
        </Stack>
      </Collapsible>
      <DiagnosticsSection />
      {data?.dirs ? (
        <Collapsible title="mise directories" defaultOpen={false}>
          <KeyValue
            items={Object.entries(data.dirs).filter(([, value]) => typeof value === 'string').map(([key, value]) => ({ label: key, value: value as string, code: true }))}
          />
        </Collapsible>
      ) : null}
      <Collapsible title="mise settings" description="Edit a setting with `mise config set`; values are written to the file you choose." defaultOpen={true}>
        <Stack gap="sm">
          <SearchRow
            label="Search mise settings"
            placeholder="Filter by key, value, source or description"
            value={read(settingsSearch)}
            onChange={(value) => set(settingsSearch, value)}
          >
            <Button variant="outline" icon="edit" onPress={() => set(settingsEditOpen, !read(settingsEditOpen))}>
              Edit setting
            </Button>
          </SearchRow>
          {read(settingsEditOpen) ? (
            <Stack gap="sm">
              <Input label="Setting key" placeholder="experimental or task.cache_dir" value={read(settingsEditKey)} onChange={(value) => set(settingsEditKey, value)} />
              <Input label="Value" placeholder="true" value={read(settingsEditValue)} onChange={(value) => set(settingsEditValue, value)} />
              <Input label="Config file" placeholder="mise.toml" value={read(settingsEditFile)} onChange={(value) => set(settingsEditFile, value)} />
              {selectedSetting ? (
                <Text muted size="xs">
                  Current value: {JSON.stringify(selectedSetting.value)} — {selectedSetting.description ?? 'no description'}
                </Text>
              ) : null}
              <Row gap="xs">
                <Button icon="check" onPress={() => void editSetting()} disabled={busy !== null}>
                  Save setting
                </Button>
                <Button variant="ghost" onPress={() => set(settingsEditOpen, false)}>
                  Cancel
                </Button>
              </Row>
            </Stack>
          ) : null}
          {rows.length ? (
            <Table
              label="mise settings"
              columns={[
                { key: 'key', label: 'Setting', width: 'auto' },
                { key: 'value', label: 'Value', width: 'auto' },
                { key: 'source', label: 'Source', width: 'auto', hideBelow: 'md' },
                { key: 'description', label: 'Description', width: 'auto', hideBelow: 'sm' },
              ]}
              rows={rows}
              selectionMode="single"
              selected={read(settingsEditKey) ? [read(settingsEditKey)] : []}
              onSelectionChange={(selection) => {
                const key = selection.keys[0]
                if (!key) return
                set(settingsEditKey, key)
                const setting = data?.settings.find((entry) => entry.key === key) as MiseSettingView | undefined
                set(settingsEditValue, setting?.value === undefined ? '' : typeof setting.value === 'string' ? setting.value : JSON.stringify(setting.value))
              }}
              onRowAction={(row) => {
                const setting = data?.settings.find((entry) => entry.key === row.key)
                set(settingsEditKey, row.key)
                set(settingsEditValue, setting?.value === undefined ? '' : typeof setting.value === 'string' ? setting.value : JSON.stringify(setting.value))
                set(settingsEditOpen, true)
              }}
              maxHeight="lg"
              emptyText="No mise settings match the search"
            />
          ) : !read(settingsLoading) && !read(settingsError) ? (
            <EmptyHint
              icon="settings"
              title={query ? 'No settings match the search' : 'No mise settings found'}
              description={query
                ? 'Try a different key, value, source or description, or clear the search.'
                : 'mise exposes its settings from `mise settings --all --json-extended`; update mise if this is empty.'}
            >
              {query ? (
                <Button size="xs" variant="outline" onPress={() => set(settingsSearch, '')}>
                  Clear search
                </Button>
              ) : null}
            </EmptyHint>
          ) : null}
        </Stack>
      </Collapsible>
      <ExtensionConfigSection />
      {read(doctorLoading) ? <LoadingLine label="Running mise doctor…" /> : null}
      {read(doctorOutput) !== null ? (
        <Collapsible title="mise doctor output" defaultOpen={true}>
          <Stack gap="xs">
            <CodeView code={read(doctorOutput) ?? ''} language="text" maxHeight="lg" wrap />
            <Button size="xs" variant="ghost" onPress={() => set(doctorOutput, null)}>
              Close output
            </Button>
          </Stack>
        </Collapsible>
      ) : null}
      {data?.features ? (
        <Collapsible title="mise features in this version" defaultOpen={false}>
          <KeyValue
            items={Object.entries(data.features).map(([key, value]) => ({ label: key, value: value ? 'available' : 'needs a newer mise', tone: value ? 'success' : 'neutral' }))}
          />
        </Collapsible>
      ) : null}
      <Collapsible title={`Plugin logs · ${data?.logs.length ?? 0}`} open={read(settingsExpandedLogs)} onChange={(open) => set(settingsExpandedLogs, open)}>
        <CodeView
          code={(data?.logs ?? []).slice().reverse().map((line) => `${formatTime(line.at)} [${line.level}] ${line.message}`).join('\n') || tr('No plugin logs yet')}
          language="text"
          maxHeight="md"
          wrap
        />
      </Collapsible>
    </Stack>
  )
}
