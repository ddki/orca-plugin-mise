import {
  Badge,
  Button,
  Callout,
  Collapsible,
  IconButton,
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
import type { BootstrapEntryView, BootstrapSectionView } from '../core/types'
import { EmptyHint, LoadingBlock, LoadingLine, openFile } from './common'
import { plural, tr } from './i18n'
import {
  action,
  bootstrapData,
  bootstrapError,
  bootstrapLoading,
  bootstrapShowPending,
  currentWorkspaceId,
  loadBootstrap,
  loadDashboardAndCounts,
  request,
  setNotice,
} from './state'

const bootstrapActionLoading = atom<string | null>(null)
const bootstrapConfirmRun = atom(false)

const OK_STATES = new Set([
  'installed',
  'applied',
  'set',
  'ok',
  'cloned',
  'loaded',
  'active',
  'linked',
  'enabled',
  'running',
  'up-to-date',
  'up_to_date',
  'unchanged',
  'available',
])
const NEUTRAL_STATES = new Set(['skipped', 'unavailable', 'unsupported', 'unknown'])

function entryTone(entry: BootstrapEntryView): 'success' | 'warning' | 'danger' | 'neutral' {
  if (OK_STATES.has(entry.state)) return 'success'
  if (NEUTRAL_STATES.has(entry.state)) return 'neutral'
  if (entry.state === 'failed' || entry.state === 'error') return 'danger'
  return 'warning'
}

async function runBootstrap(actionName: 'run' | 'dryRun' | 'plan'): Promise<void> {
  set(bootstrapActionLoading, actionName)
  try {
    await action(async () => {
      const result = await request('mise.bootstrap.action', { workspaceId: currentWorkspaceId(), action: actionName })
      setNotice(result.message, 'success')
      set(bootstrapConfirmRun, false)
      if (actionName !== 'plan') {
        // bootstrap changes the machine; refresh after the terminal command has had time to start.
        setTimeout(() => {
          void loadBootstrap()
          void loadDashboardAndCounts()
        }, 1500)
      }
    })
  } finally {
    set(bootstrapActionLoading, null)
  }
}

function visibleEntries(section: BootstrapSectionView): BootstrapEntryView[] {
  return read(bootstrapShowPending) ? section.entries.filter((entry) => entry.pending) : section.entries
}

function BootstrapSection({ section }: { section: BootstrapSectionView }) {
  const entries = visibleEntries(section)
  if (!entries.length) return null
  const rows: TableRow[] = entries.map((entry, index) => ({
    key: `${entry.tablePath.join('.')}:${entry.key}:${index}`,
    cells: {
      label: entry.label,
      description: entry.description ?? '—',
      state: entry.state,
    },
  }))
  return (
    <Collapsible
      title={`${tr(section.label)} · ${section.pending ? tr('{count} pending', { count: section.pending }) : tr('all ok')}`}
      defaultOpen={section.pending > 0}
    >
      <Stack gap="xs">
        <Table
          label={tr('{section} bootstrap entries', { section: tr(section.label) })}
          columns={[
            { key: 'label', label: 'Entry', width: 'auto' },
            { key: 'description', label: 'Detail', width: 'auto', hideBelow: 'sm' },
            { key: 'state', label: 'State', width: 'auto' },
          ]}
          rows={rows}
          maxHeight="md"
          onRowAction={() => void openFile('mise.toml')}
          emptyText="No entries"
        />
        <Text muted size="xs">
          {tr('Double-click a row to open mise.toml.')}{' '}
          {section.pending
            ? plural('{count} entry needs convergence.', '{count} entries need convergence.', section.pending)
            : tr('Everything in this section is converged.')}
        </Text>
      </Stack>
    </Collapsible>
  )
}

export default function BootstrapTab() {
  const data = read(bootstrapData)
  const pending = data?.sections.reduce((total, section) => total + section.pending, 0) ?? 0
  const sections = (data?.sections ?? []).filter((section) => (read(bootstrapShowPending) ? section.pending > 0 : section.entries.length > 0))
  const busy = read(bootstrapActionLoading)
  return (
    <Stack gap="md">
      <Row gap="xs" align="center" wrap>
        <IconButton
          icon="refresh"
          label="Refresh bootstrap status"
          tooltip="Refresh bootstrap status"
          variant="outline"
          disabled={read(bootstrapLoading)}
          onPress={() => void action(async () => { await loadBootstrap(); await loadDashboardAndCounts() })}
        />
        <Button variant="outline" icon="file-text" onPress={() => void runBootstrap('plan')} disabled={busy !== null || !data?.planSupported || !data.supported}>
          Show plan
        </Button>
        <Button variant="outline" icon="play" onPress={() => void runBootstrap('dryRun')} disabled={busy !== null || !data?.supported}>
          Dry run
        </Button>
        {read(bootstrapConfirmRun) ? (
          <>
            <Button tone="danger" icon="rocket" onPress={() => void runBootstrap('run')} disabled={busy !== null}>
              Confirm mise bootstrap --yes
            </Button>
            <Button variant="ghost" onPress={() => set(bootstrapConfirmRun, false)}>
              Cancel
            </Button>
          </>
        ) : (
          <Button icon="rocket" onPress={() => set(bootstrapConfirmRun, true)} disabled={busy !== null || !data?.supported || pending === 0}>
            Run bootstrap
          </Button>
        )}
      </Row>
      <Row gap="md" align="center" wrap>
        <Switch label="Only pending entries" checked={read(bootstrapShowPending)} onChange={(checked) => set(bootstrapShowPending, checked)} />
        {data?.supported ? <Badge tone={pending ? 'warning' : 'success'}>{plural('{count} pending', '{count} pending', pending)}</Badge> : null}
        {data?.supported ? <Badge tone="neutral">{plural('{count} section', '{count} sections', data.sections.length)}</Badge> : null}
      </Row>
      {read(bootstrapLoading) && data ? <LoadingLine label="Inspecting bootstrap status (runs package manager and system checks)…" /> : null}
      {read(bootstrapLoading) && !data ? <LoadingBlock label="Inspecting bootstrap status (runs package manager and system checks)…" rows={3} /> : null}
      {read(bootstrapError) ? (
        <Callout tone="warning" title="Could not read bootstrap status">
          <Stack gap="xs">
            <Text size="sm">{read(bootstrapError)}</Text>
            <Row>
              <Button size="xs" icon="refresh" onPress={() => void action(async () => { await loadBootstrap(); await loadDashboardAndCounts() })} disabled={read(bootstrapLoading)}>
                Retry
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : null}
      {data && !data.supported ? (
        <Callout tone="neutral" title="mise bootstrap requires mise 2026.7.16 or later">
          <Text size="sm">Update mise to inspect and converge bootstrap sections, dotfiles and tools.</Text>
        </Callout>
      ) : null}
      {data?.error ? (
        <Callout tone="warning" title="Could not read bootstrap status">
          <Text size="sm">{data.error}</Text>
        </Callout>
      ) : null}
      {data?.supported ? (
        <KeyValue
          items={[
            { label: 'Sections', value: data.sections.length },
            { label: 'Pending entries', value: pending, tone: pending ? 'warning' : 'success' },
            { label: 'Plan supported', value: data.planSupported ? 'yes' : 'no (needs mise 2026.8.2+)', tone: data.planSupported ? 'success' : 'neutral' },
          ]}
        />
      ) : null}
      {read(bootstrapConfirmRun) ? (
        <Callout tone="danger" title="Run mise bootstrap on this machine?">
          <Text size="sm">This will install packages, clone repos, apply dotfiles and change system settings declared in your bootstrap configuration. Confirm to open a terminal running `mise bootstrap --yes`.</Text>
        </Callout>
      ) : null}
      {sections.length ? (
        <Stack gap="sm">
          {sections.map((section) => (
            <BootstrapSection key={section.label} section={section} />
          ))}
        </Stack>
      ) : data?.supported && !read(bootstrapLoading) ? (
        <EmptyHint
          icon="rocket"
          title={pending ? 'No entries match the filter' : 'No bootstrap sections are configured'}
          description="Declare [bootstrap.*], [dotfiles] or tools in mise.toml to see their status here. Switch off “Only pending entries” to see converged sections."
        >
          {read(bootstrapShowPending) && pending ? (
            <Button size="xs" variant="outline" onPress={() => set(bootstrapShowPending, false)}>
              Show all entries
            </Button>
          ) : null}
        </EmptyHint>
      ) : null}
    </Stack>
  )
}
