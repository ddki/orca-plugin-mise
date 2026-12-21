import {
  Badge,
  Box,
  Button,
  Callout,
  CodeView,
  Collapsible,
  Input,
  KeyValue,
  Row,
  Stack,
  Switch,
  Text,
  atom,
  read,
  set,
} from './i18n-ui'
import type { EnvView } from '../core/types'
import { EmptyHint, ItemCard, LoadingBlock, LoadingLine, SearchRow, openFile } from './common'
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
  envsError,
  envsLoading,
  loadDashboardAndCounts,
  loadEnvs,
  request,
  setNotice,
  showEnvValues,
} from './state'

const pathOpen = atom(false)
const envSelected = atom<string | null>(null)
const envActionLoading = atom(false)
const envRevealed = atom<Record<string, boolean>>({})

function mask(value: string): string {
  if (!value) return ''
  return value.length <= 4 ? '•'.repeat(value.length) : '••••••••'
}

function envKey(env: EnvView): string {
  return `${env.name}|${env.source ?? ''}|${env.tool ?? ''}|${env.projectRoot ?? ''}`
}

function isRevealed(env: EnvView): boolean {
  return read(showEnvValues) || Boolean(read(envRevealed)[envKey(env)])
}

function toggleReveal(env: EnvView): void {
  const key = envKey(env)
  const next = { ...read(envRevealed) }
  if (next[key]) delete next[key]
  else next[key] = true
  set(envRevealed, next)
}

function definitionLabel(env: EnvView): string {
  if (!env.source) return ''
  const parts = env.source.split(/[\\/]/).filter(Boolean)
  const tail = parts.slice(-2).join('/')
  return `${tail || env.source}${env.line ? `:${env.line}` : ''}`
}

function compactValue(value: string): string {
  return value.length > 120 ? `${value.slice(0, 117)}…` : value
}

async function findDefinition(env: EnvView): Promise<void> {
  if (env.source) {
    await openFile(env.source, env.line)
    return
  }
  await action(async () => {
    const result = await request('mise.env.definition', { workspaceId: currentWorkspaceId(), name: env.name })
    setNotice(result.message, result.opened ? 'success' : 'warning')
  })
}

function ValueButton({ env }: { env: EnvView }) {
  const revealed = isRevealed(env)
  const value = env.value || ''
  return (
    <Button
      size="xs"
      variant="ghost"
      tooltip={revealed ? tr('Click to hide value') : tr('Click to show value')}
      onPress={() => toggleReveal(env)}
    >
      {value ? (revealed ? compactValue(value) : mask(value)) : '—'}
    </Button>
  )
}

function EnvRow({ env }: { env: EnvView }) {
  const key = envKey(env)
  const selected = read(envSelected) === key
  const revealed = isRevealed(env)
  const hasValue = Boolean(env.value)
  return (
    <ItemCard selected={selected}>
      <Row justify="between" align="center" gap="sm" wrap>
        <Row gap="xs" align="center" wrap>
          <Text weight="semibold" size="sm">
            {env.name}
          </Text>
          {env.tool ? <Badge tone="neutral">{env.tool}</Badge> : null}
          {env.projectLabel ? <Badge tone="neutral">{env.projectLabel}</Badge> : null}
          {hasValue && !revealed ? <Badge tone="neutral">hidden</Badge> : null}
        </Row>
        <Button size="xs" variant="ghost" icon="info" onPress={() => set(envSelected, selected ? null : key)}>
          {selected ? 'Hide details' : 'Details'}
        </Button>
      </Row>
      <Row gap="xs" align="center" wrap>
        <Text muted size="xs">
          Value
        </Text>
        <ValueButton env={env} />
        {env.source ? (
          <Button
            size="xs"
            variant="ghost"
            icon="file-text"
            tooltip={env.source}
            onPress={() => void openFile(env.source as string, env.line)}
          >
            {definitionLabel(env)}
          </Button>
        ) : (
          <Button size="xs" variant="ghost" icon="search" onPress={() => void findDefinition(env)}>
            Find definition
          </Button>
        )}
      </Row>
      {selected ? <SelectedEnvDetail env={env} /> : null}
    </ItemCard>
  )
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
      await loadDashboardAndCounts()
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

function SelectedEnvDetail({ env }: { env: EnvView }) {
  const revealed = isRevealed(env)
  return (
    <Box direction="column" gap="sm" padding="sm" border radius="md" background="muted">
      <Row justify="between" align="center" gap="sm" wrap>
        <Text weight="semibold">{env.name}</Text>
        <Row gap="xs" align="center">
          <Button size="xs" variant="ghost" icon="file-text" onPress={() => void findDefinition(env)}>
            {env.source ? 'Open definition' : 'Find definition'}
          </Button>
          <Button size="xs" variant="ghost" onPress={() => set(envSelected, null)}>
            Close
          </Button>
        </Row>
      </Row>
      <Row gap="xs" align="center" wrap>
        <Text muted size="xs">
          Value
        </Text>
        <ValueButton env={env} />
      </Row>
      {revealed && env.value ? <CodeView code={env.value} language="text" maxHeight="sm" wrap /> : null}
      <KeyValue
        items={[
          { label: 'Name', value: env.name, code: true },
          { label: 'Tool', value: env.tool ?? '—' },
          ...(env.projectLabel ? [{ label: 'Project', value: env.projectLabel }] : []),
          ...(env.source
            ? [{ label: 'Source', value: `${env.source}${env.line ? `:${env.line}` : ''}`, code: true as const }]
            : []),
        ]}
      />
    </Box>
  )
}

export default function EnvTab() {
  const query = read(envSearch).trim().toLowerCase()
  const all = read(envs)
  const error = read(envsError)
  const list = all.filter((env) => {
    if (!query) return true
    return `${env.name} ${env.value} ${env.tool ?? ''} ${env.source ?? ''} ${env.projectLabel ?? ''}`.toLowerCase().includes(query)
  })
  const roots = Array.from(new Set(all.map((env) => env.source).filter((source): source is string => Boolean(source))))
  return (
    <Stack gap="md">
      <SearchRow
        label="Search environment"
        placeholder="Filter by name, value, tool or source"
        value={read(envSearch)}
        onChange={(value) => set(envSearch, value)}
        onRefresh={() => void action(async () => { await loadEnvs(); await loadDashboardAndCounts() })}
        refreshing={read(envsLoading)}
        refreshLabel="Refresh env vars"
      >
        <Button icon="add" onPress={() => set(envFormOpen, !read(envFormOpen))}>
          Add variable
        </Button>
      </SearchRow>
      <Row gap="xs" align="center" wrap>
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
      {read(envsLoading) && all.length ? <LoadingLine label="Reading mise environment…" /> : null}
      {read(envsLoading) && !all.length ? <LoadingBlock label="Reading mise environment…" rows={3} /> : null}
      {error ? (
        <Callout tone="warning" title="Could not read mise environment">
          <Stack gap="xs">
            <Text size="sm">{error}</Text>
            <Row>
              <Button size="xs" icon="refresh" onPress={() => void action(async () => { await loadEnvs(); await loadDashboardAndCounts() })} disabled={read(envsLoading)}>
                Retry
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : null}
      {read(pathOpen) ? (
        <Box direction="column" gap="xs" padding="sm" border radius="md" background="card">
          <Text muted size="xs">
            PATH from mise env
          </Text>
          <CodeView code={read(envPath) ?? 'mise did not report a PATH variable'} language="text" maxHeight="sm" wrap />
        </Box>
      ) : null}
      {list.length ? (
        <Stack gap="xs">
          {list.map((env) => (
            <EnvRow key={envKey(env)} env={env} />
          ))}
        </Stack>
      ) : !read(envsLoading) && !error ? (
        <EmptyHint
          icon="globe"
          title={all.length ? 'No variables match the search' : 'No mise environment variables found'}
          description={all.length
            ? 'Try a different name, value, tool or source, or clear the search.'
            : 'Add [env] entries to mise.toml, or use Add variable to set one with mise set.'}
        >
          {all.length ? (
            <Button size="xs" variant="outline" onPress={() => set(envSearch, '')}>
              Clear search
            </Button>
          ) : (
            <Button size="xs" icon="add" onPress={() => set(envFormOpen, true)}>
              Add variable
            </Button>
          )}
        </EmptyHint>
      ) : null}
      {read(envProjects).length ? (
        <Stack gap="sm">
          <Text weight="medium" size="sm">
            Monorepo project variables
          </Text>
          {read(envProjects).map((project) => (
            <Collapsible key={project.root} title={`${project.label} · ${project.envs.length}`} defaultOpen={false}>
              <Stack gap="xs">
                {project.envs.map((env) => (
                  <EnvRow key={envKey(env)} env={env} />
                ))}
              </Stack>
            </Collapsible>
          ))}
        </Stack>
      ) : null}
      <Callout
        tone="neutral"
        title={roots.length ? plural('{count} source file', '{count} source files', roots.length) : 'Environment values'}
      >
        <Text muted size="xs">
          Click a masked value to show or hide it. Click a source file to open the mise config or env file that defines the variable.
        </Text>
      </Callout>
    </Stack>
  )
}
