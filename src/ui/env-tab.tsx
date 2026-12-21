import {
  Badge,
  Box,
  Button,
  Callout,
  CodeView,
  Collapsible,
  IconButton,
  Input,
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
const envActionLoading = atom(false)
const envRevealed = atom<Record<string, boolean>>({})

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

function EnvRow({ env }: { env: EnvView }) {
  const revealed = isRevealed(env)
  const value = env.value || ''
  return (
    <ItemCard>
      <Row justify="between" align="center" gap="sm" wrap>
        <Row gap="xs" align="center" wrap>
          <Text weight="semibold" size="sm">
            {env.name}
          </Text>
          <Text muted size="sm">
            :
          </Text>
          {value ? (
            <Button
              size="xs"
              variant="ghost"
              tooltip={revealed ? tr('Click to hide value') : tr('Click to show value')}
              onPress={() => toggleReveal(env)}
            >
              {revealed ? compactValue(value) : '·'}
            </Button>
          ) : (
            <Text muted size="sm">
              —
            </Text>
          )}
          {env.tool ? <Badge tone="neutral">{env.tool}</Badge> : null}
          {env.projectLabel ? <Badge tone="neutral">{env.projectLabel}</Badge> : null}
        </Row>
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
        <IconButton
          icon="add"
          label={tr('Add variable')}
          tooltip={tr('Add variable')}
          variant="outline"
          onPress={() => set(envFormOpen, !read(envFormOpen))}
        />
        <IconButton
          icon={read(showEnvValues) ? 'close' : 'search'}
          label={read(showEnvValues) ? tr('Hide values') : tr('Show values')}
          tooltip={read(showEnvValues) ? tr('Hide values') : tr('Show values')}
          variant="outline"
          onPress={() => set(showEnvValues, !read(showEnvValues))}
        />
        <IconButton
          icon="terminal"
          label={tr('Apply to open terminals')}
          tooltip={tr('Apply to open terminals')}
          variant="outline"
          disabled={read(envActionLoading)}
          onPress={() => void applyToTerminals()}
        />
        <IconButton
          icon="play"
          label={tr('Terminal with mise env')}
          tooltip={tr('Terminal with mise env')}
          variant="outline"
          disabled={read(envActionLoading)}
          onPress={() => void openEnvTerminal()}
        />
        <IconButton
          icon="code"
          label={tr('Display PATH')}
          tooltip={tr('Display PATH')}
          variant="ghost"
          onPress={() => set(pathOpen, !read(pathOpen))}
        />
      </SearchRow>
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
