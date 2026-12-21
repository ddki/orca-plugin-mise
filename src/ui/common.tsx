import { atom, read, set, type OrcaNode } from 'orca'
import {
  Badge,
  Box,
  Button,
  Callout,
  Code,
  EmptyState,
  IconButton,
  Input,
  Row,
  Skeleton,
  Spinner,
  Stack,
  Text,
  type IconName,
} from './i18n-ui'
import { errorText, notice, request, setNotice, currentWorkspaceId, type Tone } from './state'

export function NoticeBar() {
  const current = read(notice)
  if (!current) return null
  return (
    <Callout
      title={current.tone === 'danger' ? 'Error' : current.tone === 'warning' ? 'Warning' : current.tone === 'success' ? 'Done' : 'Notice'}
      tone={current.tone}
    >
      <Stack gap="xs">
        <Row justify="between" align="start" gap="sm">
          <Text size="sm">{current.text}</Text>
          <IconButton icon="close" label="Dismiss" tooltip="Dismiss" variant="ghost" size="xs" onPress={() => set(notice, null)} />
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

export function LoadingBlock({ label, rows = 2 }: { label: string; rows?: number }) {
  return (
    <Box direction="column" gap="xs" padding="sm" border radius="md" background="card">
      <Row gap="sm" align="center">
        <Spinner label={label} />
        <Text muted size="sm">
          {label}
        </Text>
      </Row>
      <Skeleton shape="text" lines={rows} label={label} />
    </Box>
  )
}

export function EmptyHint({
  title,
  description,
  icon = 'info',
  children,
}: {
  title: string
  description?: string
  icon?: IconName
  children?: OrcaNode
}) {
  return (
    <EmptyState title={title} description={description} icon={icon}>
      {children}
    </EmptyState>
  )
}

export function StatusBadge({ text, tone = 'neutral' }: { text: string; tone?: Tone }) {
  return <Badge tone={tone}>{text}</Badge>
}

export function ItemCard({
  children,
  muted = false,
  selected = false,
}: {
  children: OrcaNode
  muted?: boolean
  selected?: boolean
}) {
  return (
    <Box
      direction="column"
      gap="xs"
      padding="sm"
      border={selected ? 'accent' : true}
      radius="md"
      background={muted ? 'muted' : 'card'}
    >
      {children}
    </Box>
  )
}

export function SearchRow({
  label,
  placeholder,
  value,
  onChange,
  onRefresh,
  refreshing = false,
  refreshLabel = 'Refresh',
  children,
}: {
  label: string
  placeholder: string
  value: string
  onChange: (value: string) => void
  onRefresh?: () => void
  refreshing?: boolean
  refreshLabel?: string
  children?: OrcaNode
}) {
  return (
    <Row gap="xs" align="end" wrap>
      <Input
        label={label}
        labelHidden
        type="search"
        placeholder={placeholder}
        value={value}
        onChange={onChange}
      />
      {onRefresh ? (
        <IconButton
          icon="refresh"
          label={refreshLabel}
          tooltip={refreshLabel}
          variant="outline"
          disabled={refreshing}
          onPress={onRefresh}
        />
      ) : null}
      {children}
    </Row>
  )
}

const pendingConfirm = atom<string | null>(null)

export function ConfirmButton({
  confirmKey,
  label,
  confirmLabel,
  icon,
  tone = 'danger',
  variant = 'ghost',
  size = 'xs',
  iconOnly = false,
  disabled = false,
  onConfirm,
}: {
  confirmKey: string
  label: string
  confirmLabel: string
  icon?: IconName
  tone?: Tone
  variant?: 'solid' | 'outline' | 'ghost'
  size?: 'xs' | 'sm' | 'md'
  iconOnly?: boolean
  disabled?: boolean
  onConfirm: () => void | Promise<void>
}) {
  if (read(pendingConfirm) === confirmKey) {
    return (
      <Row gap="xs" align="center" wrap>
        <Button
          size={size}
          tone={tone}
          icon="check"
          disabled={disabled}
          onPress={() => {
            set(pendingConfirm, null)
            void onConfirm()
          }}
        >
          {confirmLabel}
        </Button>
        <Button size={size} variant="ghost" onPress={() => set(pendingConfirm, null)}>
          Cancel
        </Button>
      </Row>
    )
  }
  if (iconOnly) {
    return (
      <IconButton
        icon={icon ?? 'delete'}
        label={label}
        tooltip={label}
        variant={variant}
        tone={tone}
        size={size}
        disabled={disabled}
        onPress={() => set(pendingConfirm, confirmKey)}
      />
    )
  }
  return (
    <Button
      size={size}
      variant={variant}
      tone={tone}
      icon={icon}
      disabled={disabled}
      onPress={() => set(pendingConfirm, confirmKey)}
    >
      {label}
    </Button>
  )
}

export function shortPath(value: string, segments = 2): string {
  const parts = value.split(/[\\/]/).filter(Boolean)
  return parts.slice(-segments).join('/') || value
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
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
