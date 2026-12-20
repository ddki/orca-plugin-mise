import {
  Button,
  Callout,
  CodeView,
  Collapsible,
  Input,
  KeyValue,
  Row,
  Stack,
  Switch,
  Table,
  Text,
  atom,
  read,
  set,
  type TableRow,
} from './i18n-ui'
import type { EnvView } from '../core/types'
import { EmptyHint, LoadingLine, openFile } from './common'
import { plural, tr } from './i18n'
import {
  action,
  currentWorkspaceId,
  envFormFile,
  envFormName,
  envFormOpen,
  envFormValue,
  envIncludeMonorepo,
  envPath,
  envProjects,
  envSearch,
  envs,
  envsLoading,
  loadDashboard,
  loadEnvs,
  request,
  setNotice,
  showEnvValues,
} from './state'

const pathOpen = atom(false)
const envSelected = atom<string | null>(null)
const envActionLoading = atom(false)

function mask(value: string): string {
  if (!value) return ''
  return value.length <= 4 ? '•'.repeat(value.length) : '••••••••'
}

function envKey(env: EnvView): string {
  return `${env.name}|${env.source ?? ''}|${env.tool ?? ''}|${env.projectRoot ?? ''}`
}

async function setEnvVar(): Promise<void> {
  const name = read(envFormName).trim()
  if (!name) {
    setNotice('Variable name is required', 'warning')
    return
  }
  set(envActionLoading, true)
  try {
    await action(async () => {
      const result = await request('mise.env.set', {
        workspaceId: currentWorkspaceId(),
        name,
        value: read(envFormValue),
        file: read(envFormFile).trim() || undefined,
      })
      setNotice(result.message, 'success')
      set(envFormOpen, false)
      set(envFormName, '')
      set(envFormValue, '')
      await loadEnvs()
      await loadDashboard()
    })
  } finally {
    set(envActionLoading, false)
  }
}

async function applyToTerminals(): Promise<void> {
  set(envActionLoading, true)
  try {
    await action(async () => {
      const result = await request('mise.env.applyToTerminals', { workspaceId: currentWorkspaceId() })
      setNotice(result.message, result.updated ? 'success' : 'neutral')
    })
  } finally {
    set(envActionLoading, false)
  }
}

async function openEnvTerminal(): Promise<void> {
  set(envActionLoading, true)
  try {
    await action(async () => {
      const result = await request('mise.env.openTerminal', { workspaceId: currentWorkspaceId() })
      setNotice(result.message, 'success')
    })
  } finally {
    set(envActionLoading, false)
  }
}

function EnvForm() {
  if (!read(envFormOpen)) return null
  return (
    <Collapsible title="Set an environment variable" open defaultOpen={true}>
      <Stack gap="sm">
        <Input label="Name" placeholder="MY_VARIABLE" value={read(envFormName)} onChange={(value) => set(envFormName, value)} />
        <Input label="Value" value={read(envFormValue)} onChange={(value) => set(envFormValue, value)} />
        <Input label="Config file (optional)" placeholder="mise.toml" value={read(envFormFile)} onChange={(value) => set(envFormFile, value)} />
        <Row gap="xs">
          <Button icon="add" onPress={() => void setEnvVar()} disabled={read(envActionLoading)}>
            Set variable
          </Button>
          <Button variant="ghost" onPress={() => set(envFormOpen, false)}>
            Cancel
          </Button>
        </Row>
      </Stack>
    </Collapsible>
  )
}

export default function EnvTab() {
  const query = read(envSearch).trim().toLowerCase()
  const all = read(envs)
  const list = all.filter((env) => {
    if (!query) return true
    return `${env.name} ${env.value} ${env.tool ?? ''} ${env.source ?? ''} ${env.projectLabel ?? ''}`.toLowerCase().includes(query)
  })
  const roots = Array.from(new Set(all.map((env) => env.source ?? '')))
  const rows: TableRow[] = list.map((env) => ({
    key: envKey(env),
    cells: {
      name: env.name,
      value: read(showEnvValues) ? env.value : mask(env.value),
      tool: env.tool ?? '—',
      source: env.source ? env.source : '—',
      project: env.projectLabel ?? '.',
    },
  }))
  const selectedKey = read(envSelected)
  const selected = all.find((env) => envKey(env) === selectedKey)
  return (
    <Stack gap="md">
      <Row gap="xs" align="end" wrap>
        <Input label="Search environment" labelHidden placeholder="Filter by name, value, tool or source" value={read(envSearch)} onChange={(value) => set(envSearch, value)} />
        <Button variant="outline" icon="refresh" onPress={() => void action(async () => { await loadEnvs(); await loadDashboard() })} disabled={read(envsLoading)}>
          Refresh
        </Button>
        <Button variant="outline" icon="add" onPress={() => set(envFormOpen, !read(envFormOpen))}>
          Add variable
        </Button>
        <Button variant="outline" icon={read(showEnvValues) ? 'close' : 'search'} onPress={() => set(showEnvValues, !read(showEnvValues))}>
          {read(showEnvValues) ? 'Hide values' : 'Show values'}
        </Button>
        <Button variant="outline" icon="terminal" onPress={() => void applyToTerminals()} disabled={read(envActionLoading)}>
          Apply to open terminals
        </Button>
        <Button variant="outline" icon="play" onPress={() => void openEnvTerminal()} disabled={read(envActionLoading)}>
          Terminal with mise env
        </Button>
        <Button variant="ghost" icon="code" onPress={() => set(pathOpen, !read(pathOpen))}>
          Display PATH
        </Button>
      </Row>
      <Row gap="md" align="center" wrap>
        <Switch
          label="Include monorepo project variables"
          checked={read(envIncludeMonorepo)}
          onChange={(checked) => {
            set(envIncludeMonorepo, checked)
            void loadEnvs()
          }}
        />
        <Text muted size="xs">
          {tr('{shown} of {total} variables', { shown: list.length, total: all.length })}
        </Text>
      </Row>
      <EnvForm />
      {read(envsLoading) ? <LoadingLine label="Reading mise environment…" /> : null}
      {read(pathOpen) ? (
        <Stack gap="xs">
          <Text muted size="xs">
            PATH from mise env
          </Text>
          <CodeView code={read(envPath) ?? 'mise did not report a PATH variable'} language="text" maxHeight="sm" wrap />
        </Stack>
      ) : null}
      {list.length ? (
        <Table
          label="mise environment variables"
          columns={[
            { key: 'name', label: 'Name', width: 'auto' },
            { key: 'value', label: 'Value', width: 'auto' },
            { key: 'tool', label: 'Tool', width: 'auto', hideBelow: 'sm' },
            { key: 'source', label: 'Source', width: 'auto', hideBelow: 'md' },
            { key: 'project', label: 'Project', width: 'auto', hideBelow: 'md' },
          ]}
          rows={rows}
          selectionMode="single"
          selected={selectedKey ? [selectedKey] : []}
          onSelectionChange={(selection) => set(envSelected, selection.keys[0] ?? null)}
          onRowAction={(row) => {
            const env = all.find((entry) => envKey(entry) === row.key)
            if (env?.source) void openFile(env.source)
          }}
          maxHeight="lg"
          emptyText="No environment variables match the filter"
        />
      ) : !read(envsLoading) ? (
        <EmptyHint
          title="No mise environment variables found"
          description="Add [env] entries to mise.toml, or use Add variable to set one with mise set."
        />
      ) : null}
      {selected ? (
        <Stack gap="sm">
          <Row justify="between" align="center" gap="sm">
            <Text weight="semibold">{selected.name}</Text>
            <Row gap="xs">
              {selected.source ? (
                <Button size="xs" variant="ghost" icon="file-text" onPress={() => void openFile(selected.source as string)}>
                  Open definition
                </Button>
              ) : null}
              <Button size="xs" variant="ghost" onPress={() => set(envSelected, null)}>
                Close
              </Button>
            </Row>
          </Row>
          <KeyValue
            items={[
              { label: 'Name', value: selected.name, code: true },
              { label: 'Value', value: read(showEnvValues) ? selected.value : tr('•••••••• (hidden — use Show values)'), code: true },
              { label: 'Tool', value: selected.tool ?? '—' },
              { label: 'Source', value: selected.source ?? '—', code: true },
              { label: 'Project', value: selected.projectLabel ?? '—' },
            ]}
          />
        </Stack>
      ) : null}
      {read(envProjects).length ? (
        <Stack gap="sm">
          <Text weight="medium" size="sm">
            Monorepo project variables
          </Text>
          {read(envProjects).map((project) => (
            <Collapsible key={project.root} title={`${project.label} · ${project.envs.length}`} defaultOpen={false}>
              <Table
                label={`Environment of ${project.label}`}
                columns={[
                  { key: 'name', label: 'Name', width: 'auto' },
                  { key: 'value', label: 'Value', width: 'auto' },
                  { key: 'source', label: 'Source', width: 'auto', hideBelow: 'md' },
                ]}
                rows={project.envs.map((env) => ({
                  key: envKey(env),
                  cells: {
                    name: env.name,
                    value: read(showEnvValues) ? env.value : mask(env.value),
                    source: env.source ?? '—',
                  },
                }))}
                maxHeight="md"
              />
            </Collapsible>
          ))}
        </Stack>
      ) : null}
      <Callout tone="neutral" title={plural('{count} source file', '{count} source files', roots.length)}>
        <Text muted size="xs">
          Hide sensitive values by switching off Show values. Open definition on a row jumps to the mise config or env file that defines the variable.
        </Text>
      </Callout>
    </Stack>
  )
}
