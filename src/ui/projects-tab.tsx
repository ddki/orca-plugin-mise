import {
  Badge,
  Button,
  Callout,
  Collapsible,
  Input,
  KeyValue,
  Row,
  Stack,
  Table,
  Text,
  atom,
  read,
  set,
  type TableRow,
} from './i18n-ui'
import type { ProjectEntryView } from '../core/types'
import { EmptyHint, LoadingLine, openFile } from './common'
import { tr } from './i18n'
import {
  action,
  currentWorkspaceId,
  loadProjects,
  projectChecks,
  projectChecksError,
  projectChecksLoading,
  projectsData,
  projectsLoading,
  projectsSearch,
  request,
  scanDirInput,
  setNotice,
} from './state'

const scanLoading = atom(false)

async function addScanDir(): Promise<void> {
  const dir = read(scanDirInput).trim()
  if (!dir) {
    setNotice('Enter a folder to scan', 'warning')
    return
  }
  set(scanLoading, true)
  try {
    await action(async () => {
      const result = await request('mise.projects.addScanDir', { workspaceId: currentWorkspaceId(), path: dir })
      setNotice(result.message ?? 'Added scan folder', 'success')
      set(scanDirInput, '')
      await loadProjects()
    })
  } finally {
    set(scanLoading, false)
  }
}

async function removeScanDir(dir: string): Promise<void> {
  set(scanLoading, true)
  try {
    await action(async () => {
      const result = await request('mise.projects.removeScanDir', { workspaceId: currentWorkspaceId(), path: dir })
      setNotice(result.message ?? 'Removed scan folder', 'success')
      await loadProjects()
    })
  } finally {
    set(scanLoading, false)
  }
}

async function runChecks(): Promise<void> {
  set(projectChecksLoading, true)
  set(projectChecksError, null)
  try {
    const result = await request('mise.projects.checks', { workspaceId: currentWorkspaceId() }, { timeoutMs: 120_000 })
    if (result.error) {
      set(projectChecksError, result.error)
      set(projectChecks, null)
    } else {
      set(projectChecks, result.report ?? null)
    }
  } catch {
    set(projectChecks, null)
  } finally {
    set(projectChecksLoading, false)
  }
}

function ProjectCard({ project }: { project: ProjectEntryView }) {
  const rows: TableRow[] = project.tools.map((tool) => ({
    key: `${tool.name}|${tool.source}`,
    cells: {
      name: tool.name,
      version: tool.version,
      resolved: tool.resolvedVersion ?? '—',
      installed: tool.installed === undefined ? '—' : tool.installed ? 'yes' : 'no',
      overrides: tool.overridesGlobal ? 'overrides global' : tool.globalVersion ? 'matches global' : '—',
      source: tool.source,
    },
  }))
  return (
    <Collapsible
      title={`${project.rootDir} · ${project.tools.length} tool${project.tools.length === 1 ? '' : 's'} · ${project.configs.length} config${project.configs.length === 1 ? '' : 's'}`}
      defaultOpen={project.hasMiseConfig}
    >
      <Stack gap="sm">
        {!project.hasMiseConfig ? (
          <Callout tone="neutral" title="Only idiomatic version files">
            <Text size="sm">This folder has no mise.toml; its tools come from idiomatic files such as .nvmrc or .tool-versions.</Text>
          </Callout>
        ) : null}
        <Row gap="xs" wrap>
          {project.configs.map((config) => (
            <Button key={config.path} size="xs" variant="outline" icon="file-text" onPress={() => void openFile(config.path)}>
              {config.idiomatic ? `(${tr('idiomatic')}) ` : ''}
              {config.path}
            </Button>
          ))}
        </Row>
        {rows.length ? (
          <Table
            label={`Tools of ${project.rootDir}`}
            columns={[
              { key: 'name', label: 'Tool', width: 'auto' },
              { key: 'version', label: 'Requested', width: 'auto' },
              { key: 'resolved', label: 'Resolved', width: 'auto', hideBelow: 'sm' },
              { key: 'installed', label: 'Installed', width: 'auto', hideBelow: 'sm' },
              { key: 'overrides', label: 'Global', width: 'auto', hideBelow: 'md' },
              { key: 'source', label: 'Source', width: 'auto', hideBelow: 'md' },
            ]}
            rows={rows}
            maxHeight="md"
          />
        ) : (
          <Text muted size="sm">
            No tools declared in this project.
          </Text>
        )}
      </Stack>
    </Collapsible>
  )
}

export default function ProjectsTab() {
  const data = read(projectsData)
  const query = read(projectsSearch).trim().toLowerCase()
  const projects = (data?.projects ?? []).filter((project) => {
    if (!query) return true
    return `${project.rootDir} ${project.tools.map((tool) => `${tool.name} ${tool.version}`).join(' ')} ${project.configs.map((config) => config.path).join(' ')}`.toLowerCase().includes(query)
  })
  const configRows: TableRow[] = (data?.configFiles ?? []).map((config) => ({
    key: config.path,
    cells: {
      path: config.path,
      kind: config.global ? 'global' : config.idiomatic ? 'idiomatic' : 'mise',
      tools: Object.entries(config.tools).map(([name, version]) => `${name} ${version}`).join(', ') || '—',
    },
  }))
  const checks = read(projectChecks)
  return (
    <Stack gap="md">
      <Row gap="xs" align="end" wrap>
        <Input label="Search projects" labelHidden placeholder="Filter by path, config or tool" value={read(projectsSearch)} onChange={(value) => set(projectsSearch, value)} />
        <Button variant="outline" icon="refresh" onPress={() => void loadProjects()} disabled={read(projectsLoading)}>
          Refresh
        </Button>
        <Button variant="outline" icon="check" onPress={() => void runChecks()} disabled={read(projectChecksLoading)}>
          Run project checks
        </Button>
      </Row>
      <Row gap="xs" align="end" wrap>
        <Input label="Scan folder" labelHidden placeholder="Add a folder to scan recursively for mise configs" value={read(scanDirInput)} onChange={(value) => set(scanDirInput, value)} onSubmit={() => void addScanDir()} />
        <Button variant="outline" icon="add" onPress={() => void addScanDir()} disabled={read(scanLoading)}>
          Scan folder
        </Button>
      </Row>
      {read(projectsLoading) ? <LoadingLine label="Scanning mise projects and config files…" /> : null}
      {data?.error ? (
        <Callout tone="warning" title="Could not list all projects">
          <Text size="sm">{data.error}</Text>
        </Callout>
      ) : null}
      {data?.scanDirectories?.length ? (
        <Stack gap="xs">
          <Text weight="medium" size="sm">
            Scan folders
          </Text>
          {data.scanDirectories.map((dir) => (
            <Row key={dir} justify="between" align="center" gap="sm">
              <Text size="sm">{dir}</Text>
              <Button size="xs" variant="ghost" tone="danger" icon="delete" onPress={() => void removeScanDir(dir)} disabled={read(scanLoading)}>
                Remove
              </Button>
            </Row>
          ))}
        </Stack>
      ) : null}
      {read(projectChecksLoading) ? <LoadingLine label="Running project checks (doctor.checks)…" /> : null}
      {read(projectChecksError) ? (
        <Callout tone="warning" title="Project checks">
          <Text size="sm">{read(projectChecksError)}</Text>
        </Callout>
      ) : null}
      {checks ? (
        <Collapsible title={`Project checks · ${checks.checks.filter((check) => check.status === 'pass').length}/${checks.checks.length} passed`} defaultOpen={true}>
          <Stack gap="sm">
            {checks.errors.map((error) => (
              <Callout key={error} tone="danger" title="Check error">
                <Text size="sm">{error}</Text>
              </Callout>
            ))}
            {checks.checks.length ? (
              <Table
                label="Project checks"
                columns={[
                  { key: 'name', label: 'Check', width: 'auto' },
                  { key: 'status', label: 'Status', width: 'auto' },
                  { key: 'message', label: 'Message', width: 'auto', hideBelow: 'sm' },
                  { key: 'hint', label: 'Hint', width: 'auto', hideBelow: 'md' },
                ]}
                rows={checks.checks.map((check) => ({
                  key: `${check.source}:${check.name}`,
                  cells: {
                    name: check.description ? `${check.name} — ${check.description}` : check.name,
                    status: check.status,
                    message: check.message ?? '—',
                    hint: check.hint ?? '—',
                  },
                }))}
                maxHeight="md"
              />
            ) : (
              <Text muted size="sm">
                No [doctor.checks.*] tables are declared in this project.
              </Text>
            )}
          </Stack>
        </Collapsible>
      ) : null}
      {projects.length ? (
        <Stack gap="sm">
          {projects.map((project) => (
            <ProjectCard key={project.rootDir} project={project} />
          ))}
        </Stack>
      ) : data && !read(projectsLoading) ? (
        <EmptyHint
          title={query ? 'No projects match the search' : 'No mise projects found'}
          description="Open a workspace with mise.toml or add a scan folder to find projects across your machine."
        />
      ) : null}
      {configRows.length ? (
        <Collapsible title={`All config files · ${configRows.length}`} defaultOpen={false}>
          <Table
            label="All mise config files"
            columns={[
              { key: 'path', label: 'Path', width: 'auto' },
              { key: 'kind', label: 'Kind', width: 'auto' },
              { key: 'tools', label: 'Tools', width: 'auto', hideBelow: 'sm' },
            ]}
            rows={configRows}
            maxHeight="lg"
            onRowAction={(row) => void openFile(row.key)}
          />
        </Collapsible>
      ) : null}
      <Callout tone="neutral" title="How projects are found">
        <Text muted size="xs">
          Config files come from mise's loaded configs in each local workspace, `mise ls --all-sources`, idiomatic files in the workspace root, and folders you add above. Project checks run `mise doctor project` and require mise 2026.9.6+.
        </Text>
      </Callout>
    </Stack>
  )
}
