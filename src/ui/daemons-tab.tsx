import {
  Badge,
  Button,
  Callout,
  Collapsible,
  IconButton,
  KeyValue,
  Row,
  Separator,
  Stack,
  Text,
  atom,
  read,
  set,
} from './i18n-ui'
import type { DaemonGroupView, DaemonView, DaemonsState } from '../core/types'
import type { Tone } from './state'
import { ConfirmButton, EmptyHint, ItemCard, LoadingBlock, LoadingLine, openFile } from './common'
import { tr } from './i18n'
import {
  action,
  currentWorkspaceId,
  daemonsError,
  daemonsLoading,
  daemonsState,
  loadDaemons,
  loadDashboardAndCounts,
  openExternal,
  request,
  setNotice,
} from './state'

const daemonActionLoading = atom<string | null>(null)

function daemonTone(daemon: DaemonView): Tone {
  if (daemon.status === 'errored' || daemon.status === 'failed') return 'danger'
  if (daemon.status === 'running') return 'success'
  if (daemon.status === 'waiting' || daemon.status === 'restarting' || daemon.status === 'stopping') return 'accent'
  if (daemon.status === 'available' || daemon.status === 'stopped' || daemon.status === 'inactive') return 'neutral'
  return 'neutral'
}

function isActive(daemon: DaemonView): boolean {
  return ['running', 'waiting', 'stopping', 'restarting'].includes(daemon.status)
}

function daemonSummary(daemon: DaemonView): string {
  const parts = [tr(daemon.status)]
  if (daemon.port !== undefined && isActive(daemon)) parts.push(`:${daemon.port}`)
  if (daemon.disabled) parts.push(tr('disabled'))
  if (daemon.oneshot && daemon.status === 'completed') parts.push(tr('completed'))
  if (daemon.cron?.schedule) parts.push(tr('cron {schedule}', { schedule: daemon.cron.schedule }))
  return parts.join(' · ')
}

function applyState(state: DaemonsState | undefined): void {
  if (state) set(daemonsState, state)
}

async function runDaemonAction(
  actionName: Parameters<typeof request<'mise.daemons.action'>>[1]['action'],
  daemon: DaemonView
): Promise<void> {
  set(daemonActionLoading, `${daemon.id}:${actionName}`)
  try {
    await action(async () => {
      const result = await request('mise.daemons.action', {
        workspaceId: currentWorkspaceId(),
        action: actionName,
        daemonId: daemon.id,
      })
      applyState(result.state)
      if (result.url) await openExternal(result.url)
      setNotice(result.message, actionName === 'openUrl' || actionName === 'revealData' ? 'neutral' : 'success')
      if (!result.state && ['start', 'stop', 'restart', 'resetData', 'enable', 'disable'].includes(actionName)) {
        await loadDaemons()
      }
    })
  } finally {
    set(daemonActionLoading, null)
  }
}

async function runGroupAction(actionName: 'startGroup' | 'stopGroup' | 'restartGroup', group: DaemonGroupView): Promise<void> {
  set(daemonActionLoading, `${group.kind}:${group.name}:${actionName}`)
  try {
    await action(async () => {
      const result = await request('mise.daemons.groupAction', {
        workspaceId: currentWorkspaceId(),
        action: actionName,
        name: group.name,
        kind: group.kind,
      })
      applyState(result.state)
      setNotice(result.message, 'success')
      if (!result.state) await loadDaemons()
    })
  } finally {
    set(daemonActionLoading, null)
  }
}

async function runAll(actionName: 'start' | 'stop'): Promise<void> {
  set(daemonActionLoading, `all:${actionName}`)
  try {
    await action(async () => {
      const result = await request('mise.daemons.all', { workspaceId: currentWorkspaceId(), action: actionName })
      applyState(result.state)
      setNotice(result.message, 'success')
      if (!result.state) await loadDaemons()
    })
  } finally {
    set(daemonActionLoading, null)
  }
}

async function openTui(): Promise<void> {
  set(daemonActionLoading, 'tui')
  try {
    await action(async () => {
      const result = await request('mise.daemons.action', { workspaceId: currentWorkspaceId(), action: 'tui' })
      applyState(result.state)
      setNotice(result.message, 'success')
    })
  } finally {
    set(daemonActionLoading, null)
  }
}

async function openWebUi(): Promise<void> {
  set(daemonActionLoading, 'webUi')
  try {
    await action(async () => {
      const result = await request('mise.daemons.action', { workspaceId: currentWorkspaceId(), action: 'webUi' })
      if (result.url) await openExternal(result.url)
      else setNotice(result.message, 'warning')
    })
  } finally {
    set(daemonActionLoading, null)
  }
}

function DaemonCard({ daemon }: { daemon: DaemonView }) {
  const busy = read(daemonActionLoading)
  const canEnable = daemon.kind === 'pitchfork' || daemon.kind === 'provider'
  return (
    <ItemCard>
      <Row justify="between" align="center" gap="sm" wrap>
        <Stack gap="xs">
          <Row gap="xs" align="center" wrap>
            <Text weight="medium" size="sm">
              {daemon.name}
            </Text>
            <Badge tone={daemonTone(daemon)}>{daemonSummary(daemon)}</Badge>
            <Badge tone="neutral">{daemon.kind}</Badge>
            {daemon.namespace !== 'global' ? <Text muted size="xs">{daemon.namespace}</Text> : null}
          </Row>
          {daemon.error ? (
            <Text tone="danger" size="xs">
              {daemon.error}
            </Text>
          ) : null}
          {daemon.cron?.nextRun ? (
            <Text muted size="xs">
              {tr('next run {time}', { time: daemon.cron.nextRun })}
              {daemon.cron.lastRun ? ` · ${tr('last run {time}', { time: daemon.cron.lastRun })}` : ''}
            </Text>
          ) : null}
          {daemon.dataDir ? (
            <Text muted size="xs">
              data: {daemon.dataDir}
            </Text>
          ) : null}
        </Stack>
        <Row gap="xs" wrap>
          {!isActive(daemon) && !daemon.disabled ? (
            <Button size="xs" icon="play" onPress={() => void runDaemonAction('start', daemon)} disabled={busy !== null}>
              Start
            </Button>
          ) : null}
          {isActive(daemon) ? (
            <>
              <Button size="xs" icon="stop" onPress={() => void runDaemonAction('stop', daemon)} disabled={busy !== null}>
                Stop
              </Button>
              <Button size="xs" variant="outline" icon="refresh" onPress={() => void runDaemonAction('restart', daemon)} disabled={busy !== null}>
                Restart
              </Button>
            </>
          ) : null}
          <Button size="xs" variant="outline" icon="file-text" onPress={() => void runDaemonAction('logs', daemon)} disabled={busy !== null}>
            Logs
          </Button>
          {daemon.url ? (
            <Button size="xs" variant="outline" icon="globe" onPress={() => void runDaemonAction('openUrl', daemon)} disabled={busy !== null}>
              Open
            </Button>
          ) : null}
        </Row>
      </Row>
      <Separator />
      <Row gap="xs" wrap>
          {daemon.dataDir ? (
            <Button size="xs" variant="ghost" icon="folder" onPress={() => void runDaemonAction('revealData', daemon)} disabled={busy !== null}>
              Reveal data
            </Button>
          ) : null}
          {daemon.kind === 'mise' && daemon.dataDir ? (
            <ConfirmButton
              confirmKey={`daemon-reset:${daemon.id}`}
              label="Reset data"
              confirmLabel="Confirm reset (stops and deletes data)"
              icon="delete"
              tone="danger"
              size="xs"
              disabled={busy !== null}
              onConfirm={() => runDaemonAction('resetData', daemon)}
            />
          ) : null}
          {canEnable && daemon.kind !== 'mise' ? (
            daemon.disabled ? (
              <Button size="xs" variant="ghost" icon="check" onPress={() => void runDaemonAction('enable', daemon)} disabled={busy !== null}>
                Enable
              </Button>
            ) : (
              <Button size="xs" variant="ghost" tone="warning" icon="close" onPress={() => void runDaemonAction('disable', daemon)} disabled={busy !== null}>
                Disable
              </Button>
            )
          ) : null}
          {daemon.source ? (
            <Button size="xs" variant="ghost" icon="file-text" onPress={() => void openFile(daemon.source as string)}>
              Definition
            </Button>
          ) : null}
      </Row>
    </ItemCard>
  )
}

function DaemonSection({ title, daemons, open = true }: { title: string; daemons: DaemonView[]; open?: boolean }) {
  if (!daemons.length) return null
  return (
    <Collapsible title={`${tr(title)} · ${daemons.length}`} defaultOpen={open}>
      <Stack gap="sm">
        {daemons.map((daemon) => (
          <DaemonCard key={daemon.id} daemon={daemon} />
        ))}
      </Stack>
    </Collapsible>
  )
}

function GroupCard({ group, state }: { group: DaemonGroupView; state: DaemonsState }) {
  const busy = read(daemonActionLoading)
  const members = state.daemons.filter((daemon) => group.members.includes(daemon.name) || group.members.includes(daemon.id))
  const running = members.filter(isActive).length
  return (
    <ItemCard>
      <Row justify="between" align="center" gap="sm" wrap>
      <Stack gap="none">
        <Text weight="medium" size="sm">
          {group.name} <Badge tone={running ? 'success' : 'neutral'}>{running}/{members.length || group.members.length} running</Badge>{' '}
          <Badge tone="neutral">{group.kind}</Badge>
        </Text>
        <Text muted size="xs">
          {group.members.join(', ') || 'no members'}
        </Text>
      </Stack>
      <Row gap="xs" wrap>
        <Button size="xs" icon="play" onPress={() => void runGroupAction('startGroup', group)} disabled={busy !== null}>
          Start group
        </Button>
        <Button size="xs" variant="outline" icon="stop" onPress={() => void runGroupAction('stopGroup', group)} disabled={busy !== null}>
          Stop group
        </Button>
        <Button size="xs" variant="outline" icon="refresh" onPress={() => void runGroupAction('restartGroup', group)} disabled={busy !== null}>
          Restart group
        </Button>
      </Row>
      </Row>
    </ItemCard>
  )
}

export default function DaemonsTab() {
  const state = read(daemonsState)
  const busy = read(daemonActionLoading)
  const projectDaemons = (state?.daemons ?? []).filter((daemon) => daemon.namespace !== 'global')
  const globalDaemons = (state?.daemons ?? []).filter((daemon) => daemon.namespace === 'global')
  const summary = {
    running: (state?.daemons ?? []).filter(isActive).length,
    failed: (state?.daemons ?? []).filter((daemon) => daemon.status === 'errored' || daemon.status === 'failed').length,
  }
  return (
    <Stack gap="md">
      <Row gap="xs" align="center" wrap>
        <IconButton
          icon="refresh"
          label="Refresh daemons"
          tooltip="Refresh daemons"
          variant="outline"
          disabled={read(daemonsLoading)}
          onPress={() => void action(async () => { await loadDaemons(); await loadDashboardAndCounts() })}
        />
        <Button icon="play" onPress={() => void runAll('start')} disabled={busy !== null || !projectDaemons.length}>
          Start project daemons
        </Button>
        <Button variant="outline" icon="stop" onPress={() => void runAll('stop')} disabled={busy !== null || !projectDaemons.length}>
          Stop project daemons
        </Button>
        <Button variant="outline" icon="terminal" onPress={() => void openTui()} disabled={busy !== null}>
          pitchfork Dashboard
        </Button>
        <Button variant="ghost" icon="globe" onPress={() => void openWebUi()} disabled={busy !== null || !state?.webUi}>
          pitchfork Web UI
        </Button>
      </Row>
      <Row gap="xs" align="center" wrap>
        <Badge tone={summary.running ? 'success' : 'neutral'}>{tr('{running} running', { running: summary.running })}</Badge>
        {summary.failed ? <Badge tone="danger">{tr('{failed} failed', { failed: summary.failed })}</Badge> : null}
        {state ? <Badge tone={state.supervisor === 'up' ? 'success' : 'neutral'}>{tr('supervisor {state}', { state: state.supervisor })}</Badge> : null}
      </Row>
      {read(daemonsLoading) && state ? <LoadingLine label="Inspecting mise and pitchfork daemons…" /> : null}
      {read(daemonsLoading) && !state ? <LoadingBlock label="Inspecting mise and pitchfork daemons…" rows={3} /> : null}
      {read(daemonsError) ? (
        <Callout tone="warning" title="Could not read daemon status">
          <Stack gap="xs">
            <Text size="sm">{read(daemonsError)}</Text>
            <Row>
              <Button size="xs" icon="refresh" onPress={() => void action(async () => { await loadDaemons(); await loadDashboardAndCounts() })} disabled={read(daemonsLoading)}>
                Retry
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : null}
      {state?.error ? (
        <Callout tone="warning" title="Daemon status">
          <Text size="sm">{state.error}</Text>
        </Callout>
      ) : null}
      {state && !state.miseDaemonsSupported ? (
        <Callout tone="neutral" title="mise [daemons] are unavailable">
          <Text size="sm">mise daemons need mise 2026.9.12+ with `experimental = true` in your mise settings. pitchfork.toml daemons still work without it.</Text>
        </Callout>
      ) : null}
      {state?.pitchfork && !state.pitchfork.supported ? (
        <Callout tone="warning" title={`pitchfork ${state.pitchfork.version} is older than 2.25.0`}>
          <Text size="sm">mise requires pitchfork 2.25.0 or newer for daemon supervision. Update it with `mise use -g pitchfork@latest`.</Text>
        </Callout>
      ) : null}
      {state && !state.pitchfork ? (
        <Callout tone="neutral" title="pitchfork is not installed">
          <Text size="sm">Daemon management needs pitchfork 2.25.0+. Install it with `mise use -g pitchfork` (or put it on PATH). mise daemons can still be listed and controlled when mise supports them.</Text>
        </Callout>
      ) : null}
      {state ? (
        <KeyValue
          items={[
            { label: 'pitchfork', value: state.pitchfork ? `${state.pitchfork.version} · ${state.pitchfork.path}` : 'not found', tone: state.pitchfork?.supported ? 'success' : state.pitchfork ? 'warning' : 'neutral', code: Boolean(state.pitchfork) },
            { label: 'Supervisor', value: state.supervisor, tone: state.supervisor === 'up' ? 'success' : state.supervisor === 'unknown' ? 'neutral' : 'neutral' },
            ...(state.webUi ? [{ label: 'Web UI', value: state.webUi, code: true }] : []),
          ]}
        />
      ) : null}
      {projectDaemons.length ? (
        <DaemonSection title="Daemons" daemons={projectDaemons} />
      ) : state && !read(daemonsLoading) && !read(daemonsError) ? (
        <EmptyHint
          icon="database"
          title="No daemons declared in this project"
          description="Declare [daemons.<name>] in mise.toml (with experimental = true) or in pitchfork.toml. Global pitchfork daemons appear below when configured."
        >
          <Button size="xs" variant="outline" icon="file-text" onPress={() => void openFile('mise.toml')}>
            Open mise.toml
          </Button>
        </EmptyHint>
      ) : null}
      {state?.groups.length ? (
        <Collapsible title={`${tr('Groups')} · ${state.groups.length}`} defaultOpen={true}>
          <Stack gap="md">
            {state.groups.map((group) => (
              <GroupCard key={`${group.kind}:${group.name}`} group={group} state={state} />
            ))}
          </Stack>
        </Collapsible>
      ) : null}
      <DaemonSection title="Shared servers" daemons={state?.sharedServers ?? []} open={false} />
      <DaemonSection title="Global daemons" daemons={globalDaemons} open={false} />
      {state?.daemons.length ? (
        <Callout tone="neutral" title="Daemon actions">
          <Text muted size="xs">
            Start/stop/restart runs mise daemons or pitchfork commands and reports errors here. Logs open a terminal following the daemon output. Reset data stops the daemon, removes its data folder and starts it again.
          </Text>
        </Callout>
      ) : null}
    </Stack>
  )
}
