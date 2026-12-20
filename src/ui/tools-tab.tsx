import {
  Badge,
  Button,
  Callout,
  CodeView,
  Collapsible,
  Input,
  KeyValue,
  Row,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  read,
  set,
  update,
  type TableRow,
} from './i18n-ui'
import type { MiseToolUpdate, ToolView } from '../core/types'
import { EmptyHint, LoadingLine, StatusBadge, formatTime, openFile, toolTone } from './common'
import { plural, tr } from './i18n'
import {
  action,
  currentWorkspaceId,
  loadDashboardAndCounts,
  loadLockfile,
  loadTools,
  lockfileBump,
  lockfileLoading,
  lockfileReport,
  openExternal,
  outdatedLoaded,
  outdatedLoading,
  outdatedTools,
  registryEntries,
  registryLoading,
  registryQuery,
  registryTotal,
  remoteVersions,
  remoteVersionsLoading,
  remoteVersionsNeedsTrust,
  request,
  setNotice,
  toolFormFile,
  toolFormGlobal,
  toolFormOpen,
  toolFormQuery,
  toolFormTool,
  toolFormVersion,
  toolInfo,
  toolInfoLoading,
  toolSearchResults,
  toolSelected,
  tools,
  toolsAll,
  toolsLoading,
  toolsSearch,
  toolsUpdatedAt,
} from './state'

function rowKey(tool: ToolView): string {
  return `${tool.name}@${tool.version}|${tool.install_path}|${tool.source?.path ?? ''}`
}

function toolStatus(tool: ToolView): string {
  if (tool.lazy && !tool.installed) return 'installs on first use'
  if (!tool.installed) return 'not installed'
  return tool.active ? 'active' : 'installed'
}

function filteredTools(): ToolView[] {
  const query = read(toolsSearch).trim().toLowerCase()
  const selected = read(toolSelected)
  const all = read(tools)
  if (!query) return all
  return all.filter((tool) => {
    const haystack = `${tool.name} ${tool.version} ${tool.requested_version} ${tool.source?.path ?? ''} ${tool.projectLabel ?? ''}`.toLowerCase()
    return haystack.includes(query) || rowKey(tool) === selected
  })
}

async function selectTool(key: string): Promise<void> {
  set(toolSelected, key)
  set(toolInfo, null)
  const tool = read(tools).find((entry) => rowKey(entry) === key)
  if (!tool) return
  set(toolInfoLoading, true)
  try {
    set(toolInfo, await request('mise.tools.info', { workspaceId: currentWorkspaceId(), name: tool.name }, { timeoutMs: 60_000 }))
  } catch {
    set(toolInfo, null)
  } finally {
    set(toolInfoLoading, false)
  }
}

async function searchRegistry(): Promise<void> {
  set(registryLoading, true)
  try {
    const query = read(toolFormQuery).trim()
    if (query.includes(':') || query.includes('@')) {
      const response = await request('mise.tools.search', { workspaceId: currentWorkspaceId(), query }, { timeoutMs: 120_000 })
      set(toolSearchResults, response.results)
      set(registryEntries, [])
      set(registryTotal, response.results.length)
      if (!read(toolFormTool) && response.results[0]) set(toolFormTool, response.results[0].name)
      return
    }
    const response = await request('mise.tools.registry', { workspaceId: currentWorkspaceId(), query, limit: 40 }, { timeoutMs: 120_000 })
    set(registryEntries, response.entries)
    set(registryTotal, response.total)
    set(toolSearchResults, [])
  } catch {
    // notice set
  } finally {
    set(registryLoading, false)
  }
}

async function loadRemoteVersions(yes = false): Promise<void> {
  const tool = read(toolFormTool).trim()
  if (!tool) {
    setNotice('Enter or pick a tool first', 'warning')
    return
  }
  set(remoteVersionsLoading, true)
  try {
    const result = await request('mise.tools.remoteVersions', { workspaceId: currentWorkspaceId(), tool, yes }, { timeoutMs: 120_000 })
    set(remoteVersions, result.versions)
    set(remoteVersionsNeedsTrust, Boolean(result.needsTrust))
    if (result.error) setNotice(result.error, 'warning')
  } catch {
    set(remoteVersions, [])
  } finally {
    set(remoteVersionsLoading, false)
  }
}

async function addTool(): Promise<void> {
  const tool = read(toolFormTool).trim()
  if (!tool) {
    setNotice('Choose a tool to add', 'warning')
    return
  }
  await action(async () => {
    const result = await request('mise.tools.action', {
      workspaceId: currentWorkspaceId(),
      action: 'use',
      tool,
      version: read(toolFormVersion).trim() || undefined,
      global: read(toolFormGlobal) || undefined,
      file: read(toolFormFile).trim() || undefined,
    })
    setNotice(result.message, 'success')
    set(toolFormOpen, false)
    set(remoteVersions, [])
    await loadTools()
    await loadDashboardAndCounts()
  })
}

async function runToolAction(actionName: Parameters<typeof request<'mise.tools.action'>>[1]['action'], tool?: ToolView, extra: Partial<Parameters<typeof request<'mise.tools.action'>>[1]> = {}): Promise<void> {
  await action(async () => {
    const result = await request('mise.tools.action', {
      workspaceId: currentWorkspaceId(),
      action: actionName,
      tool: tool?.name,
      version: extra.version ?? (actionName === 'uninstall' ? tool?.version : undefined),
      file: extra.file ?? (tool?.source?.path || undefined),
      ...extra,
    })
    setNotice(result.message, 'success')
    await loadTools()
    await loadDashboardAndCounts()
  })
}

async function checkOutdated(bump: boolean): Promise<void> {
  set(outdatedLoading, true)
  try {
    const result = await request('mise.tools.outdated', { workspaceId: currentWorkspaceId(), bump }, { timeoutMs: 120_000 })
    set(outdatedTools, result.tools)
    set(outdatedLoaded, true)
  } catch {
    // notice set
  } finally {
    set(outdatedLoading, false)
  }
}

function SetupForm() {
  if (!read(toolFormOpen)) return null
  const entries = read(registryEntries)
  const searchResults = read(toolSearchResults)
  const versions = read(remoteVersions)
  return (
    <Collapsible title="Add a tool" description="Search the mise registry or type a backend:tool name, then run mise use." open defaultOpen={true}>
      <Stack gap="sm">
        <Row gap="xs" align="end" wrap>
          <Input label="Search registry" labelHidden placeholder="node, jq, npm:prettier, github:cli/cli" value={read(toolFormQuery)} onChange={(value) => set(toolFormQuery, value)} onSubmit={() => void searchRegistry()} />
          <Button variant="outline" icon="search" onPress={() => void searchRegistry()} disabled={read(registryLoading)}>
            Search
          </Button>
        </Row>
        {read(registryLoading) ? <LoadingLine label="Searching tools…" /> : null}
        {entries.length ? (
          <Stack gap="xs">
            <Text muted size="xs">
              {plural(
                '{count} registry tool matches. Pick one to fill the tool field.',
                '{count} registry tools match. Pick one to fill the tool field.',
                read(registryTotal)
              )}
            </Text>
            {entries.slice(0, 12).map((entry) => (
              <Row key={entry.short} justify="between" gap="sm" align="center">
                <Stack gap="none">
                  <Text weight="medium" size="sm">
                    {entry.short}
                  </Text>
                  {entry.description ? (
                    <Text muted size="xs">
                      {entry.description}
                    </Text>
                  ) : null}
                </Stack>
                <Button
                  size="xs"
                  variant="outline"
                  onPress={() => {
                    set(toolFormTool, entry.short)
                    set(remoteVersions, [])
                    set(remoteVersionsNeedsTrust, false)
                  }}
                >
                  Pick
                </Button>
              </Row>
            ))}
          </Stack>
        ) : null}
        {searchResults.length ? (
          <Stack gap="xs">
            <Text muted size="xs">
              {plural('{count} package result', '{count} package results', searchResults.length)}
            </Text>
            {searchResults.slice(0, 12).map((entry) => (
              <Row key={entry.name} justify="between" gap="sm" align="center">
                <Stack gap="none">
                  <Text weight="medium" size="sm">
                    {entry.name}
                  </Text>
                  {entry.description ? (
                    <Text muted size="xs">
                      {entry.description}
                    </Text>
                  ) : null}
                </Stack>
                <Button size="xs" variant="outline" onPress={() => set(toolFormTool, entry.name)}>
                  Pick
                </Button>
              </Row>
            ))}
          </Stack>
        ) : null}
        <Input label="Tool" placeholder="node or npm:prettier" value={read(toolFormTool)} onChange={(value) => set(toolFormTool, value)} />
        <Row gap="xs" align="end" wrap>
          <Input label="Version" placeholder="latest (empty uses mise default)" value={read(toolFormVersion)} onChange={(value) => set(toolFormVersion, value)} />
          <Button variant="outline" icon="download" onPress={() => void loadRemoteVersions(false)} disabled={read(remoteVersionsLoading)}>
            Load versions
          </Button>
        </Row>
        {read(remoteVersionsLoading) ? <LoadingLine label="Fetching remote versions…" /> : null}
        {read(remoteVersionsNeedsTrust) ? (
          <Callout tone="warning" title="Community-developed tool">
            <Stack gap="xs">
              <Text size="sm">mise asks before trusting this tool's community plugin. Load its versions?</Text>
              <Button size="xs" onPress={() => void loadRemoteVersions(true)}>
                Trust and load versions
              </Button>
            </Stack>
          </Callout>
        ) : null}
        {versions.length ? (
          <Select
            label="Available versions"
            value={read(toolFormVersion)}
            options={versions.slice(0, 100).map((version) => ({ value: version, label: version }))}
            onChange={(value) => set(toolFormVersion, value)}
          />
        ) : null}
        <Input label="Config file (optional)" placeholder="mise.toml (empty: workspace default)" value={read(toolFormFile)} onChange={(value) => set(toolFormFile, value)} />
        <Switch label="Add to global config (mise use -g)" checked={read(toolFormGlobal)} onChange={(checked) => set(toolFormGlobal, checked)} />
        <Row gap="xs">
          <Button icon="add" onPress={() => void addTool()}>
            Add tool
          </Button>
          <Button variant="ghost" onPress={() => set(toolFormOpen, false)}>
            Cancel
          </Button>
        </Row>
      </Stack>
    </Collapsible>
  )
}

function OutdatedSection() {
  const list = read(outdatedTools)
  const rows: TableRow[] = list.map((tool) => ({
    key: `${tool.name}@${tool.version}`,
    cells: {
      name: tool.name,
      current: tool.version,
      requested: tool.requested_version,
      latest: tool.latest ?? '—',
      bump: tool.bump ?? '—',
    },
  }))
  return (
    <Collapsible title="Available updates" description="Checks `mise outdated`; bumping looks up newer versions allowed by each request." defaultOpen={false}>
      <Stack gap="sm">
        <Row gap="xs" wrap>
          <Button size="sm" variant="outline" icon="refresh" onPress={() => void checkOutdated(false)} disabled={read(outdatedLoading)}>
            Check updates
          </Button>
          <Button size="sm" variant="outline" icon="rocket" onPress={() => void checkOutdated(true)} disabled={read(outdatedLoading)}>
            Check bumps
          </Button>
        </Row>
        {read(outdatedLoading) ? <LoadingLine label="Checking outdated tools…" /> : null}
        {list.length ? (
          <Stack gap="sm">
            <Table
              label="Outdated tools"
              columns={[
                { key: 'name', label: 'Tool', width: 'auto' },
                { key: 'current', label: 'Current', width: 'auto' },
                { key: 'requested', label: 'Requested', hideBelow: 'sm', width: 'auto' },
                { key: 'latest', label: 'Latest', width: 'auto' },
                { key: 'bump', label: 'Bump', hideBelow: 'sm', width: 'auto' },
              ]}
              rows={rows}
              maxHeight="md"
              emptyText="No outdated tools"
            />
            {list.map((tool) => (
              <Row key={`upgrade-${tool.name}`} justify="between" gap="sm" align="center">
                <Stack gap="none">
                  <Text size="sm" weight="medium">
                    {tool.name} {tool.version} → {tool.latest ?? tool.bump ?? 'newer'}
                  </Text>
                  {tool.release_url ? (
                    <Button size="xs" variant="ghost" icon="open-external" onPress={() => void openExternal(tool.release_url as string)}>
                      Release notes
                    </Button>
                  ) : null}
                </Stack>
                <Row gap="xs">
                  <Button size="xs" variant="outline" icon="upload" onPress={() => void runToolAction('upgrade', { name: tool.name, version: tool.version, requested_version: tool.requested_version, install_path: '', installed: true, active: true, source: tool.source } as ToolView)}>
                    Upgrade
                  </Button>
                  <Button size="xs" icon="rocket" onPress={() => void runToolAction('upgrade', { name: tool.name, version: tool.version, requested_version: tool.requested_version, install_path: '', installed: true, active: true, source: tool.source } as ToolView, { bump: true })}>
                    Bump
                  </Button>
                </Row>
              </Row>
            ))}
          </Stack>
        ) : (
          <Text muted size="sm">
            {read(outdatedLoading) ? '' : 'No outdated tools are listed yet. Use Check updates to look for newer versions.'}
          </Text>
        )}
      </Stack>
    </Collapsible>
  )
}

function LockfileSection() {
  const report = read(lockfileReport)
  return (
    <Collapsible title="Lockfile" description="mise.lock status and lock commands (requires mise 2026.9.16+)" defaultOpen={false}>
      <Stack gap="sm">
        <Row gap="xs" wrap>
          <Button size="sm" variant="outline" icon="refresh" onPress={() => void loadLockfile(false)} disabled={read(lockfileLoading)}>
            Refresh
          </Button>
          <Button size="sm" variant="outline" icon="search" onPress={() => void loadLockfile(true)} disabled={read(lockfileLoading)}>
            Check bumps
          </Button>
          <Button size="sm" variant="outline" icon="download" onPress={() => void runToolAction('lock')}>
            Update lockfile
          </Button>
          <Button size="sm" variant="outline" icon="rocket" onPress={() => void runToolAction('lockBump')}>
            Bump lockfile
          </Button>
          <Button size="sm" variant="outline" onPress={() => void runToolAction('lockUpgrade')}>
            Upgrade format
          </Button>
        </Row>
        {read(lockfileLoading) ? <LoadingLine label={read(lockfileBump) ? 'Looking up bumpable versions…' : 'Checking lockfile…'} /> : null}
        {report ? (
          <Stack gap="xs">
            {!report.supported ? (
              <Callout tone="neutral" title="Lockfile checks need mise 2026.9.16 or later" />
            ) : report.error ? (
              <Callout tone="warning" title="Could not read lockfile status">
                <Text size="sm">{report.error}</Text>
              </Callout>
            ) : (
              <>
                <KeyValue
                  items={[
                    { label: 'Config root', value: report.root, code: true },
                    { label: 'Lockfile', value: report.lockfilePath ?? (report.lockfileEnabled ? 'missing' : 'not present'), tone: report.lockfilePath ? 'success' : 'neutral' },
                    { label: 'Lockfile setting', value: report.lockfileEnabled === undefined ? 'unset' : String(report.lockfileEnabled) },
                    { label: 'Out of sync', value: report.changes.length },
                    { label: 'Bumpable', value: report.bumpChanges.length },
                  ]}
                />
                {report.changes.length ? <CodeView label="Lockfile changes" code={JSON.stringify(report.changes, null, 2)} language="json" maxHeight="md" /> : null}
                {report.bumpChanges.length ? <CodeView label="Bump changes" code={JSON.stringify(report.bumpChanges, null, 2)} language="json" maxHeight="md" /> : null}
              </>
            )}
          </Stack>
        ) : null}
      </Stack>
    </Collapsible>
  )
}

function ToolDetail() {
  const key = read(toolSelected)
  const tool = read(tools).find((entry) => rowKey(entry) === key)
  if (!tool) return null
  const detail = read(toolInfo)
  const info = detail?.info
  return (
    <Stack gap="sm">
      <Row justify="between" align="center" gap="sm" wrap>
        <Row gap="xs" align="center" wrap>
          <Text weight="semibold">{tool.name}</Text>
          <Badge tone={toolTone(tool.installed, tool.active)}>{toolStatus(tool)}</Badge>
          {tool.lazy ? <Badge tone="neutral">lazy</Badge> : null}
        </Row>
        <Button size="xs" variant="ghost" icon="next" onPress={() => {
          set(toolSelected, null)
          set(toolInfo, null)
        }}>
          Back to tools
        </Button>
      </Row>
      {read(toolInfoLoading) ? <LoadingLine label="Reading tool info…" /> : null}
      {detail?.error ? (
        <Callout tone="warning" title="Could not read tool details">
          <Text size="sm">{detail.error}</Text>
        </Callout>
      ) : null}
      <Row gap="xs" wrap>
        {!tool.installed ? (
          <Button size="sm" icon="download" onPress={() => void runToolAction('install', tool, { version: tool.requested_version || tool.version })}>
            Install
          </Button>
        ) : null}
        <Button size="sm" variant="outline" icon="upload" onPress={() => void runToolAction('upgrade', tool)}>
          Upgrade
        </Button>
        {tool.installed ? (
          <Button size="sm" variant="outline" tone="danger" icon="delete" onPress={() => void runToolAction('uninstall', tool, { version: tool.version })}>
            Uninstall
          </Button>
        ) : null}
        {tool.source?.path ? (
          <>
            <Button size="sm" variant="outline" icon="file-text" onPress={() => void openFile(tool.source?.path as string)}>
              Open config definition
            </Button>
            <Button size="sm" variant="ghost" tone="danger" onPress={() => void runToolAction('removeFromConfig', tool, { file: tool.source?.path })}>
              Remove from config
            </Button>
          </>
        ) : null}
        {detail?.website ? (
          <Button size="sm" variant="ghost" icon="open-external" onPress={() => void openExternal(detail.website as string)}>
            Website / repository
          </Button>
        ) : null}
      </Row>
      <KeyValue
        items={[
          { label: 'Version', value: tool.version, code: true },
          { label: 'Requested', value: tool.requested_version, code: true },
          { label: 'Installed', value: tool.installed ? 'yes' : 'no', tone: tool.installed ? 'success' : 'warning' },
          { label: 'Active', value: tool.active ? 'yes' : 'no' },
          { label: 'Install path', value: tool.install_path || '—', code: true },
          { label: 'Source', value: tool.source?.path ?? '—', code: true },
          ...(tool.projectLabel ? [{ label: 'Project', value: tool.projectLabel }] : []),
          ...(info?.backend ? [{ label: 'Backend', value: info.backend, code: true }] : []),
          ...(info?.description ? [{ label: 'Description', value: info.description }] : []),
          ...(info?.installed_versions?.length ? [{ label: 'Installed versions', value: info.installed_versions.join(', ') }] : []),
          ...(info?.requested_versions?.length ? [{ label: 'Requested versions', value: info.requested_versions.join(', ') }] : []),
          ...(info?.active_versions?.length ? [{ label: 'Active versions', value: info.active_versions.join(', ') }] : []),
          ...(info?.config_source?.path ? [{ label: 'Config source', value: info.config_source.path, code: true }] : []),
          ...(info?.tool_options?.lazy ? [{ label: 'Lazy', value: 'installs on first use' }] : []),
          ...(info?.tool_options?.os?.length ? [{ label: 'OS options', value: info.tool_options.os.join(', ') }] : []),
        ]}
      />
      {detail?.binPaths?.length ? (
        <Stack gap="xs">
          <Text muted size="xs">
            Bin paths
          </Text>
          <CodeView code={detail.binPaths.join('\n')} language="text" maxHeight="sm" wrap />
        </Stack>
      ) : null}
      {detail?.bins?.length ? (
        <Stack gap="xs">
          <Text muted size="xs">
            Installed binaries ({detail.bins.length})
          </Text>
          <CodeView code={detail.bins.slice(0, 100).join('\n')} language="text" maxHeight="sm" wrap />
        </Stack>
      ) : null}
    </Stack>
  )
}

export default function ToolsTab() {
  const selectedKey = read(toolSelected)
  if (selectedKey) return <ToolDetail />
  const all = read(toolsAll)
  const list = filteredTools()
  const rows: TableRow[] = list.map((tool) => ({
    key: rowKey(tool),
    cells: {
      name: tool.name,
      version: tool.version,
      requested: tool.requested_version,
      status: toolStatus(tool),
      source: tool.source?.path ? tool.source.type || tool.source.path : '—',
    },
  }))
  return (
    <Stack gap="md">
      <Row gap="xs" align="end" wrap>
        <Input label="Search tools" labelHidden placeholder="Filter by name, version or source" value={read(toolsSearch)} onChange={(value) => set(toolsSearch, value)} />
        <Button variant="outline" icon="refresh" onPress={() => void action(async () => { await loadTools(); await loadDashboardAndCounts() })} disabled={read(toolsLoading)}>
          Refresh
        </Button>
        <Button variant="outline" icon="add" onPress={() => set(toolFormOpen, !read(toolFormOpen))}>
          Add tool
        </Button>
        <Button variant="outline" icon="download" onPress={() => void runToolAction('installAll')}>
          Install all
        </Button>
        <Button variant="ghost" icon="delete" onPress={() => void runToolAction('prune', undefined, { dryRun: false })}>
          Prune
        </Button>
      </Row>
      <Row justify="between" align="center" gap="sm" wrap>
        <Switch
          label="Show all installed tools (including inactive versions)"
          checked={all}
          onChange={(checked) => {
            set(toolsAll, checked)
            void loadTools()
          }}
        />
        <Text muted size="xs">
          {plural('{count} tool', '{count} tools', list.length)}
          {read(toolsUpdatedAt) ? ` · ${tr('updated {time}', { time: formatTime(read(toolsUpdatedAt)) })}` : ''}
        </Text>
      </Row>
      <SetupForm />
      {read(toolsLoading) ? <LoadingLine label="Reading mise tools…" /> : null}
      {list.length ? (
        <Table
          label="mise tools"
          columns={[
            { key: 'name', label: 'Tool', width: 'auto' },
            { key: 'version', label: 'Version', width: 'auto' },
            { key: 'requested', label: 'Requested', width: 'auto', hideBelow: 'sm' },
            { key: 'status', label: 'Status', width: 'auto' },
            { key: 'source', label: 'Source', width: 'auto', hideBelow: 'md' },
          ]}
          rows={rows}
          selectionMode="single"
          selected={selectedKey ? [selectedKey] : []}
          onSelectionChange={(selection) => {
            const key = selection.keys[0]
            if (key) void selectTool(key)
          }}
          onRowAction={(row) => void selectTool(row.key)}
          maxHeight="lg"
          emptyText={all ? 'No mise tools found' : 'No tools are used in this workspace'}
        />
      ) : !read(toolsLoading) ? (
        <EmptyHint
          title={all ? 'No mise tools found' : 'No tools are active in this workspace'}
          description="Use Add tool to run mise use, or switch on “Show all installed tools” to see globally installed versions."
        />
      ) : null}
      <OutdatedSection />
      <LockfileSection />
    </Stack>
  )
}
