// Localized wrappers around Orca's catalog components. They translate the
// English source strings in props and children by exact match or {placeholder}
// template, falling back to the original text when no translation exists.
import {
  Badge as OrcaBadge,
  Button as OrcaButton,
  Callout as OrcaCallout,
  Card as OrcaCard,
  Checkbox as OrcaCheckbox,
  CodeView as OrcaCodeView,
  Collapsible as OrcaCollapsible,
  EmptyState as OrcaEmptyState,
  Heading as OrcaHeading,
  IconButton as OrcaIconButton,
  Input as OrcaInput,
  KeyValue as OrcaKeyValue,
  Link as OrcaLink,
  List as OrcaList,
  ListItem as OrcaListItem,
  Select as OrcaSelect,
  Skeleton as OrcaSkeleton,
  Spinner as OrcaSpinner,
  Switch as OrcaSwitch,
  Table as OrcaTable,
  Text as OrcaText,
  Textarea as OrcaTextarea,
  type BadgeProps,
  type ButtonProps,
  type CalloutProps,
  type CardProps,
  type CheckboxProps,
  type CodeViewProps,
  type CollapsibleProps,
  type EmptyStateProps,
  type HeadingProps,
  type IconButtonProps,
  type InputProps,
  type KeyValueProps,
  type LinkProps,
  type ListItemProps,
  type ListProps,
  type OrcaNode,
  type SelectProps,
  type SkeletonProps,
  type SpinnerProps,
  type SwitchProps,
  type TableProps,
  type TextareaProps,
  type TextProps,
} from 'orca'
import { tr, trString } from './i18n'

// Layout primitives and hooks stay unbranded; their text children are always
// wrapped by one of the localized components below.
export {
  atom,
  Box,
  Code,
  derived,
  env,
  Fragment,
  Grid,
  h,
  mount,
  plugin,
  read,
  Row,
  Separator,
  set,
  settings,
  shell,
  Stack,
  Tab,
  Tabs,
  Toolbar,
  Tree,
  ui,
  update,
} from 'orca'
export type {
  Atom,
  IconName,
  JsonValue,
  OrcaNode,
  PanelContext,
  ReadonlyAtom,
  TableRow,
  Tone,
  TreeItem,
} from 'orca'

export function tn(node: OrcaNode): OrcaNode {
  if (typeof node === 'string') return trString(node)
  if (Array.isArray(node)) return node.map((entry) => tn(entry as OrcaNode))
  return node
}

function trOr<T extends string | undefined>(value: T): T {
  return (typeof value === 'string' ? trString(value) : value) as T
}

export function Text(props: TextProps) {
  return <OrcaText {...props}>{tn(props.children)}</OrcaText>
}

export function Heading(props: HeadingProps) {
  return <OrcaHeading {...props}>{tn(props.children)}</OrcaHeading>
}

export function Badge(props: BadgeProps) {
  return <OrcaBadge {...props}>{tn(props.children)}</OrcaBadge>
}

export function Button(props: ButtonProps) {
  return (
    <OrcaButton {...props} tooltip={trOr(props.tooltip)}>
      {tn(props.children)}
    </OrcaButton>
  )
}

export function IconButton(props: IconButtonProps) {
  return <OrcaIconButton {...props} label={trOr(props.label) ?? ''} tooltip={trOr(props.tooltip)} />
}

export function Callout(props: CalloutProps) {
  const toneIcon = props.icon ?? (
    props.tone === 'danger' ? 'error'
      : props.tone === 'warning' ? 'warning'
        : props.tone === 'success' ? 'check'
          : 'info'
  )
  return (
    <OrcaCallout {...props} icon={toneIcon} title={trOr(props.title)}>
      {tn(props.children)}
    </OrcaCallout>
  )
}

export function Card(props: CardProps) {
  return (
    <OrcaCard {...props} title={trOr(props.title)} description={trOr(props.description)}>
      {tn(props.children)}
    </OrcaCard>
  )
}

export function List(props: ListProps) {
  return <OrcaList {...props} label={trOr(props.label)}>{tn(props.children)}</OrcaList>
}

export function ListItem(props: ListItemProps) {
  return (
    <OrcaListItem {...props} title={trOr(props.title)} description={trOr(props.description)}>
      {tn(props.children)}
    </OrcaListItem>
  )
}

export function Input(props: InputProps) {
  return <OrcaInput {...props} label={trOr(props.label) ?? ''} placeholder={trOr(props.placeholder)} />
}

export function Textarea(props: TextareaProps) {
  return <OrcaTextarea {...props} label={trOr(props.label) ?? ''} placeholder={trOr(props.placeholder)} />
}

export function Switch(props: SwitchProps) {
  return <OrcaSwitch {...props} label={trOr(props.label) ?? ''} />
}

export function Checkbox(props: CheckboxProps) {
  return <OrcaCheckbox {...props} label={trOr(props.label) ?? ''} description={trOr(props.description)} />
}

export function Select(props: SelectProps) {
  return (
    <OrcaSelect
      {...props}
      label={trOr(props.label) ?? ''}
      placeholder={trOr(props.placeholder)}
      options={props.options.map((option) => ({ ...option, label: trString(option.label) }))}
    />
  )
}

export function Collapsible(props: CollapsibleProps) {
  return (
    <OrcaCollapsible {...props} title={trOr(props.title) ?? ''} description={trOr(props.description)}>
      {tn(props.children)}
    </OrcaCollapsible>
  )
}

export function Table(props: TableProps) {
  return (
    <OrcaTable
      {...props}
      label={trOr(props.label) ?? ''}
      emptyText={trOr(props.emptyText)}
      columns={props.columns.map((column) => ({ ...column, label: trString(column.label) }))}
      rows={props.rows.map((row) => ({
        ...row,
        cells: Object.fromEntries(
          Object.entries(row.cells).map(([key, value]) => [key, typeof value === 'string' ? trString(value) : value])
        ),
      }))}
    />
  )
}

export function CodeView(props: CodeViewProps) {
  return <OrcaCodeView {...props} label={trOr(props.label)} />
}

export function KeyValue(props: KeyValueProps) {
  return (
    <OrcaKeyValue
      {...props}
      label={trOr(props.label)}
      items={props.items.map((item) => ({
        ...item,
        label: trString(item.label),
        value: typeof item.value === 'string' && !item.code ? trString(item.value) : item.value,
      }))}
    />
  )
}

export function Spinner(props: SpinnerProps) {
  return <OrcaSpinner {...props} label={trOr(props.label) ?? ''} />
}

export function Skeleton(props: SkeletonProps) {
  return <OrcaSkeleton {...props} label={trOr(props.label)} />
}

export function EmptyState(props: EmptyStateProps) {
  return (
    <OrcaEmptyState {...props} title={trOr(props.title) ?? ''} description={trOr(props.description)}>
      {tn(props.children)}
    </OrcaEmptyState>
  )
}

export function Link(props: LinkProps) {
  return <OrcaLink {...props}>{tn(props.children)}</OrcaLink>
}

export { tr, trString }
