import { read, set, type OrcaNode } from 'orca'
import { Badge, Button, Callout, Code, Row, Spinner, Stack, Text } from './i18n-ui'
import { errorText, notice, request, setNotice, currentWorkspaceId, type Tone } from './state'

export function NoticeBar() {
  const current = read(notice)
  if (!current) return null
  return (
    <Callout title={current.tone === 'danger' ? 'Error' : current.tone === 'warning' ? 'Warning' : current.tone === 'success' ? 'Done' : 'Notice'} tone={current.tone}>
      <Stack gap="xs">
        <Text size="sm">{current.text}</Text>
        <Row>
          <Button size="xs" variant="ghost" onPress={() => set(notice, null)}>
            Dismiss
          </Button>
        </Row>
      </Stack>
    </Callout>
  )
}

export function LoadingLine({ label = 'Loading…' }: { label?: string }) {
  return (
    <Row gap="sm" align="center">
      <Spinner label={label} />
      <Text muted size="sm">
        {label}
      </Text>
    </Row>
  )
}

export function EmptyHint({ title, description }: { title: string; description?: string }) {
  return (
    <Callout tone="neutral" title={title}>
      {description ? (
        <Text muted size="sm">
          {description}
        </Text>
      ) : null}
    </Callout>
  )
}

export function StatusBadge({ text, tone = 'neutral' }: { text: string; tone?: Tone }) {
  return <Badge tone={tone}>{text}</Badge>
}

export function mono(value: string): OrcaNode {
  return <Code>{value}</Code>
}

export async function openFile(path: string, line?: number): Promise<void> {
  try {
    const result = await request('mise.open', { workspaceId: currentWorkspaceId(), path, ...(line ? { line } : {}) })
    if (!result.opened) setNotice(result.message, 'warning')
  } catch (error) {
    setNotice(errorText(error), 'danger')
  }
}

export function formatTime(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString()
  } catch {
    return String(ms)
  }
}

export function toolTone(installed: boolean, active: boolean): Tone {
  if (!installed) return 'warning'
  return active ? 'success' : 'neutral'
}
