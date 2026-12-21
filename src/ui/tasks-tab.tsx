import {
  Badge,
  Box,
  Button,
  Callout,
  Checkbox,
  CodeView,
  Collapsible,
  Input,
  IconButton,
  KeyValue,
  Row,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  Textarea,
  Tree,
  atom,
  read,
  set,
  type TableRow,
  type TreeItem,
} from './i18n-ui'
import type { TaskInfo, TaskSummary, TaskTemplateInfo } from '../core/types'
import {
  ConfirmButton,
  EmptyHint,
  ItemCard,
  LoadingBlock,
  LoadingLine,
  SearchRow,
  formatBytes,
  openFile,
  shortPath,
} from './common'
import { tr } from './i18n'
import {
  action,
  currentWorkspaceId,
  dashboard,
  loadDashboardAndCounts,
  loadTasks,
  request,
  setNotice,
  taskAffected,
  taskAffectedLoading,
  taskArgValues,
  taskExplain,
  taskExplainLoading,
  taskFlagValues,
  taskFormDescription,
  taskFormDepends,
  taskFormFile,
  taskFormMode,
  taskFormName,
  taskFormOpen,
  taskFormRun,
  taskFormShebang,
  taskFormUsage,
  taskGraph,
  taskGraphLoading,
  taskGraphOpen,
  taskInfo,
  taskInfoLoading,
  taskSelected,
  taskTemplates,
  taskTemplatesOpen,
  taskValidation,
  tasks,
  tasksError,
  tasksGroupByProject,
  tasksIncludeHidden,
  tasksLoading,
  tasksSearch,
  trustWorkspaceConfigs,
} from './state'

const taskRunning = atom(false)
const taskActionLoading = atom(false)
const taskParamTask = atom<string | null>(null)
const taskParamLoading = atom(false)
const taskParamInfo = atom<{ info: TaskInfo | null; error?: string } | null>(null)
const taskParamRunning = atom(false)

function projectKey(task: TaskSummary): string {
  return read(tasksGroupByProject) ? task.projectLabel ?? task.projectKey ?? '.' : task.source || '.'
}

function makeTreeItems(tasksList: TaskSummary[], edges: Map<string, string[]>, prefix = '', depth = 0, pathSet: Set<string> = new Set()): TreeItem[] {
  return tasksList.map((task) => {
    const key = `${prefix}${task.name}`
    const deps = (edges.get(task.name) ?? []).filter((dep) => !pathSet.has(dep))
    const childSet = new Set([...pathSet, task.name])
    const children = depth < 4 && deps.length
      ? deps
          .map((dep) => tasksList.find((candidate) => candidate.name === dep))
          .filter((candidate): candidate is TaskSummary => Boolean(candidate))
          .map((candidate) => {
            const childKey = `${key}/${candidate.name}`
            const grandchildren = depth + 1 < 4
              ? makeTreeItems([candidate], edges, `${childKey}/`, depth + 1, childSet)
              : []
            return {
              key: childKey,
              label: candidate.name,
              description: candidate.description || undefined,
              children: grandchildren.length ? grandchildren : undefined,
            }
          })
      : undefined
    return {
      key,
      label: task.name,
      description: [task.description, task.projectLabel].filter(Boolean).join(' · ') || undefined,
      children: children?.length ? children : undefined,
    }
  })
}

function buildRunArguments(infoOverride?: TaskInfo | null): string[] {
  const info = infoOverride ?? read(taskInfo)?.info
  const args: string[] = []
  if (info) {
    for (const arg of info.usageSpec.args) {
      const value = read(taskArgValues)[arg.name] ?? ''
      if (value.trim()) args.push(value)
    }
    for (const flag of info.usageSpec.flags) {
      const value = read(taskFlagValues)[flag.name] ?? ''
      if (flag.arg) {
        if (value.trim()) args.push(flag.name, value)
      } else if (value === 'true') {
        args.push(flag.name)
      }
    }
  } else {
    const extra = read(taskArgValues).__extra ?? ''
    if (extra.trim()) args.push(...extra.trim().split(/\s+/))
  }
  return args
}

function validateRequiredArguments(info: TaskInfo | null | undefined, messageLabel = true): boolean {
  if (!info) return true
  for (const arg of info.usageSpec.args) {
    if (arg.required && !(read(taskArgValues)[arg.name] ?? '').trim()) {
      if (messageLabel) setNotice(tr('Required argument: {name}', { name: arg.name }), 'warning')
      return false
    }
  }
  return true
}

function closeTaskDetail(): void {
  set(taskSelected, null)
  set(taskInfo, null)
  set(taskExplain, null)
}

function closeTaskParams(): void {
  set(taskParamTask, null)
  set(taskParamInfo, null)
}

async function loadTaskDetail(name: string): Promise<void> {
  closeTaskParams()
  set(taskSelected, name)
  set(taskInfo, null)
  set(taskExplain, null)
  set(taskInfoLoading, true)
  try {
    const result = await request('mise.tasks.info', { workspaceId: currentWorkspaceId(), name }, { timeoutMs: 120_000 })
    set(taskInfo, result)
    const args: Record<string, string> = {}
    const flags: Record<string, string> = {}
    if (result.info) {
      for (const arg of result.info.usageSpec.args) args[arg.name] = arg.default ?? arg.choices?.[0] ?? ''
      for (const flag of result.info.usageSpec.flags) flags[flag.name] = flag.default ?? ''
    }
    set(taskArgValues, args)
    set(taskFlagValues, flags)
  } catch {
    set(taskInfo, null)
  } finally {
    set(taskInfoLoading, false)
  }
}

async function loadTaskParams(name: string): Promise<void> {
  closeTaskDetail()
  set(taskParamTask, name)
  set(taskParamInfo, null)
  set(taskParamLoading, true)
  try {
    const result = await request('mise.tasks.info', { workspaceId: currentWorkspaceId(), name }, { timeoutMs: 120_000 })
    set(taskParamInfo, result)
    const args: Record<string, string> = {}
    const flags: Record<string, string> = {}
    if (result.info) {
      for (const arg of result.info.usageSpec.args) args[arg.name] = arg.default ?? arg.choices?.[0] ?? ''
      for (const flag of result.info.usageSpec.flags) flags[flag.name] = flag.default ?? ''
    }
    set(taskArgValues, args)
    set(taskFlagValues, flags)
  } catch (error) {
    set(taskParamInfo, { info: null, error: error instanceof Error ? error.message : String(error) })
  } finally {
    set(taskParamLoading, false)
  }
}

function toggleTaskParams(name: string): void {
  if (read(taskParamTask) === name) {
    closeTaskParams()
    return
  }
  void loadTaskParams(name)
}

function toggleTaskDetail(name: string): void {
  if (read(taskSelected) === name) {
    closeTaskDetail()
    return
  }
  void loadTaskDetail(name)
}

async function runSelected(mode: 'run' | 'watch' | 'off' | 'force'): Promise<void> {
  const name = read(taskSelected)
  if (!name) return
  const info = read(taskInfo)?.info
  if (!validateRequiredArguments(info)) return
  set(taskRunning, true)
  try {
    await action(async () => {
      const result = await request('mise.tasks.run', {
        workspaceId: currentWorkspaceId(),
        name,
        args: buildRunArguments(),
        watch: mode === 'watch',
        cache: mode === 'off' ? 'off' : mode === 'force' ? 'force' : 'default',
      })
      setNotice(result.message, 'success')
    })
  } finally {
    set(taskRunning, false)
  }
}

async function runTaskByName(name: string): Promise<void> {
  set(taskRunning, true)
  try {
    await action(async () => {
      const result = await request('mise.tasks.run', { workspaceId: currentWorkspaceId(), name, args: [], cache: 'default' })
      setNotice(result.message, 'success')
    })
  } finally {
    set(taskRunning, false)
  }
}

async function runTaskWithParameters(name: string): Promise<void> {
  const info = read(taskParamInfo)?.info
  if (!validateRequiredArguments(info)) return
  set(taskParamRunning, true)
  try {
    await action(async () => {
      const result = await request('mise.tasks.run', {
        workspaceId: currentWorkspaceId(),
        name,
        args: buildRunArguments(info),
        cache: 'default',
      })
      setNotice(result.message, 'success')
      closeTaskParams()
    })
  } finally {
    set(taskParamRunning, false)
  }
}

function formatDependencies(deps: TaskSummary['depends']): string {
  if (!deps?.length) return ''
  return deps
    .map((dep) => (typeof dep === 'string' ? dep : Array.isArray(dep) ? dep.join(' ') : dep.task))
    .filter(Boolean)
    .join(', ')
}

function taskScript(task: TaskSummary | undefined, info: TaskInfo | null | undefined): string {
  if (info?.run) return info.run
  if (!task?.run?.length) return ''
  return task.run
    .map((entry) => {
      if (typeof entry === 'string') return entry
      if (entry.task) return `${entry.task}${entry.args?.length ? ` ${entry.args.join(' ')}` : ''}`
      if (entry.tasks?.length) return `mise run ${entry.tasks.join(' ')}${entry.args?.length ? ` ${entry.args.join(' ')}` : ''}`
      return ''
    })
    .filter(Boolean)
    .join('\n')
}

function runLanguage(script: string): 'javascript' | 'python' | 'shell' {
  if (/^\s*#!.*node/m.test(script) || /^\s*#!.*deno/m.test(script) || /^\s*#!.*bun/m.test(script)) return 'javascript'
  if (/^\s*#!.*python/m.test(script)) return 'python'
  return 'shell'
}

async function explainCache(): Promise<void> {
  const name = read(taskSelected)
  if (!name) return
  set(taskExplainLoading, true)
  set(taskExplain, null)
  try {
    set(taskExplain, await request('mise.tasks.explainCache', { workspaceId: currentWorkspaceId(), name }, { timeoutMs: 120_000 }))
  } catch {
    set(taskExplain, null)
  } finally {
    set(taskExplainLoading, false)
  }
}

async function clearCache(): Promise<void> {
  const name = read(taskSelected)
  if (!name) return
  set(taskActionLoading, true)
  try {
    await action(async () => {
      const result = await request('mise.tasks.clearCache', { workspaceId: currentWorkspaceId(), name })
      setNotice(result.message, 'success')
      await loadTasks()
    })
  } finally {
    set(taskActionLoading, false)
  }
}

async function createTask(): Promise<void> {
  const name = read(taskFormName).trim()
  if (!name) {
    setNotice('Task name is required', 'warning')
    return
  }
  set(taskActionLoading, true)
  try {
    await action(async () => {
      const mode = read(taskFormMode)
      const result = mode === 'toml'
        ? await request('mise.tasks.createToml', {
            workspaceId: currentWorkspaceId(),
            name,
            description: read(taskFormDescription).trim() || undefined,
            run: read(taskFormRun).trim() || undefined,
            depends: read(taskFormDepends).split(/[\n,]/).map((entry) => entry.trim()).filter(Boolean),
            usage: read(taskFormUsage).trim() || undefined,
            file: read(taskFormFile).trim() || undefined,
          })
        : await request('mise.tasks.createFile', {
            workspaceId: currentWorkspaceId(),
            name,
            description: read(taskFormDescription).trim() || undefined,
            run: read(taskFormRun).trim() || undefined,
            usage: read(taskFormUsage).trim() || undefined,
            shebang: read(taskFormShebang).trim() || undefined,
          })
      setNotice(result.message, 'success')
      set(taskFormOpen, false)
      set(taskFormName, '')
      set(taskFormDescription, '')
      set(taskFormRun, '')
      set(taskFormDepends, '')
      set(taskFormUsage, '')
      await loadTasks()
      await loadDashboardAndCounts()
    })
  } finally {
    set(taskActionLoading, false)
  }
}

async function loadGraph(): Promise<void> {
  set(taskGraphOpen, true)
  set(taskGraphLoading, true)
  try {
    set(taskGraph, await request('mise.tasks.graph', { workspaceId: currentWorkspaceId(), includeHidden: read(tasksIncludeHidden) }, { timeoutMs: 120_000 }))
  } catch {
    set(taskGraph, null)
  } finally {
    set(taskGraphLoading, false)
  }
}

async function loadAffected(): Promise<void> {
  set(taskAffectedLoading, true)
  try {
    set(taskAffected, await request('mise.tasks.affected', { workspaceId: currentWorkspaceId() }, { timeoutMs: 120_000 }))
  } catch {
    set(taskAffected, null)
  } finally {
    set(taskAffectedLoading, false)
  }
}

async function runAffected(taskName: string): Promise<void> {
  set(taskActionLoading, true)
  try {
    await action(async () => {
      const result = await request('mise.tasks.runAffected', { workspaceId: currentWorkspaceId(), task: taskName }, { timeoutMs: 120_000 })
      setNotice(result.message, 'success')
    })
  } finally {
    set(taskActionLoading, false)
  }
}

async function openAffectedTask(taskName: string): Promise<void> {
  set(taskAffected, null)
  await loadTaskDetail(taskName)
}

function CreateTaskForm() {
  if (!read(taskFormOpen)) return null
  const mode = read(taskFormMode)
  return (
    <Collapsible title={mode === 'toml' ? 'New TOML task' : 'New file task'} open defaultOpen={true}>
      <Stack gap="sm">
        <Select
          label="Task kind"
          value={mode}
          options={[
            { value: 'toml', label: 'TOML task in mise.toml' },
            { value: 'file', label: 'File task in mise-tasks/' },
          ]}
          onChange={(value) => set(taskFormMode, value === 'file' ? 'file' : 'toml')}
        />
        <Input label="Name" placeholder="build or //projects/app:build" value={read(taskFormName)} onChange={(value) => set(taskFormName, value)} />
        <Input label="Description" placeholder="Build the project" value={read(taskFormDescription)} onChange={(value) => set(taskFormDescription, value)} />
        <Input label="Dependencies (comma or newline separated)" placeholder="lint, test" value={read(taskFormDepends)} onChange={(value) => set(taskFormDepends, value)} />
        <Input label="Usage spec (optional)" placeholder={'arg "<file>" help="File to use"'} value={read(taskFormUsage)} onChange={(value) => set(taskFormUsage, value)} />
        {mode === 'file' ? (
          <Input label="Shebang" value={read(taskFormShebang)} onChange={(value) => set(taskFormShebang, value)} />
        ) : (
          <Input label="Config file (optional)" placeholder="mise.toml" value={read(taskFormFile)} onChange={(value) => set(taskFormFile, value)} />
        )}
        <Stack gap="xs">
          <Text muted size="xs">
            {mode === 'file' ? 'Script body' : 'Run command (single line or multiline shell script)'}
          </Text>
          <Textarea
            label="Run script"
            labelHidden
            rows={4}
            value={read(taskFormRun)}
            onChange={(value) => set(taskFormRun, value)}
            placeholder={mode === 'file' ? 'echo "running..."' : 'run = "echo running..."'}
          />
        </Stack>
        <Row gap="xs">
          <Button icon="add" onPress={() => void createTask()} disabled={read(taskActionLoading)}>
            Create {mode === 'file' ? 'file task' : 'TOML task'}
          </Button>
          <Button variant="ghost" onPress={() => set(taskFormOpen, false)}>
            Cancel
          </Button>
        </Row>
      </Stack>
    </Collapsible>
  )
}

function TaskArgumentFields({ info }: { info: TaskInfo }) {
  const args = read(taskArgValues)
  const flags = read(taskFlagValues)
  return (
    <Stack gap="sm">
      {info.usageSpec.args.map((arg) => (
        <Stack key={`arg-${arg.name}`} gap="xs">
          <Row gap="xs" align="center" wrap>
            <Text size="sm" weight="medium">
              {arg.name}
            </Text>
            {arg.required ? <Badge tone="warning">required</Badge> : null}
            {arg.default !== undefined ? (
              <Text muted size="xs">
                {tr('default: {value}', { value: arg.default })}
              </Text>
            ) : null}
          </Row>
          {arg.help ? (
            <Text muted size="xs">
              {arg.help}
            </Text>
          ) : null}
          {arg.choices?.length ? (
            <Select
              label={`Argument ${arg.name}`}
              labelHidden
              value={args[arg.name] ?? ''}
              options={[{ value: '', label: arg.required ? '(choose)' : '(skip)' }, ...arg.choices.map((choice) => ({ value: choice, label: choice }))]}
              onChange={(value) => set(taskArgValues, { ...args, [arg.name]: value })}
            />
          ) : (
            <Input
              label={`Argument ${arg.name}`}
              labelHidden
              placeholder={arg.default ?? `value for ${arg.name}`}
              value={args[arg.name] ?? ''}
              onChange={(value) => set(taskArgValues, { ...args, [arg.name]: value })}
            />
          )}
        </Stack>
      ))}
      {info.usageSpec.flags.map((flag) => (
        <Stack key={`flag-${flag.name}`} gap="xs">
          <Row gap="xs" align="center" wrap>
            <Text size="sm" weight="medium">
              {flag.name}
              {flag.arg ? ` <${flag.arg}>` : ''}
            </Text>
            {flag.default !== undefined ? (
              <Text muted size="xs">
                {tr('default: {value}', { value: String(flag.default) })}
              </Text>
            ) : null}
          </Row>
          {flag.help ? (
            <Text muted size="xs">
              {flag.help}
            </Text>
          ) : null}
          {flag.arg ? (
            flag.choices?.length ? (
              <Select
                label={`Flag ${flag.name}`}
                labelHidden
                value={flags[flag.name] ?? ''}
                options={[{ value: '', label: '(not set)' }, ...flag.choices.map((choice) => ({ value: choice, label: choice }))]}
                onChange={(value) => set(taskFlagValues, { ...flags, [flag.name]: value })}
              />
            ) : (
              <Input
                label={`Flag ${flag.name}`}
                labelHidden
                placeholder={flag.default ?? `value for ${flag.name}`}
                value={flags[flag.name] ?? ''}
                onChange={(value) => set(taskFlagValues, { ...flags, [flag.name]: value })}
              />
            )
          ) : (
            <Checkbox
              label={`Pass ${flag.name}`}
              checked={flags[flag.name] === 'true'}
              onChange={(checked) => set(taskFlagValues, { ...flags, [flag.name]: checked ? 'true' : '' })}
            />
          )}
        </Stack>
      ))}
    </Stack>
  )
}

function TaskParameterForm({ task }: { task: TaskSummary }) {
  const loading = read(taskParamLoading)
  const detail = read(taskParamInfo)
  const info = detail?.info
  const args = read(taskArgValues)
  const hasArguments = Boolean(info?.usageSpec && (info.usageSpec.args.length || info.usageSpec.flags.length))
  return (
    <Box direction="column" gap="sm" padding="sm" border="accent" radius="md" background="muted">
      <Row justify="between" align="center" gap="sm" wrap>
        <Text weight="semibold" size="sm">
          {tr('Run with parameters')} · {task.name}
        </Text>
        <Row gap="xs" align="center">
          <Button size="xs" icon="play" onPress={() => void runTaskWithParameters(task.name)} disabled={loading || read(taskParamRunning)}>
            {read(taskParamRunning) ? tr('Running…') : tr('Run with parameters')}
          </Button>
          <IconButton icon="close" label={tr('Close')} tooltip={tr('Close')} variant="ghost" size="xs" onPress={closeTaskParams} />
        </Row>
      </Row>
      {loading ? <LoadingLine label="Reading task parameters…" /> : null}
      {detail?.error ? (
        <Callout tone="warning" title="Could not read task info">
          <Stack gap="xs">
            <Text size="sm">{detail.error}</Text>
            <Row>
              <Button size="xs" icon="refresh" onPress={() => void loadTaskParams(task.name)}>
                Retry
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : null}
      {info ? (
        hasArguments && info.usageSpec ? (
          <TaskArgumentFields info={info} />
        ) : (
          <Input
            label="Extra arguments (optional)"
            placeholder="quote arguments containing spaces"
            value={args.__extra ?? ''}
            onChange={(value) => set(taskArgValues, { ...args, __extra: value })}
          />
        )
      ) : null}
    </Box>
  )
}

function TaskDetail({ inline = false }: { inline?: boolean }) {
  const name = read(taskSelected)
  const detail = read(taskInfo)
  const allTasks = read(tasks)
  const task = allTasks.find((entry) => entry.name === name)
  if (!name) return null
  const info = detail?.info
  const args = read(taskArgValues)
  const flags = read(taskFlagValues)
  const source = info?.source || task?.source
  const description = info?.description || task?.description
  const script = taskScript(task, info)
  const depends = formatDependencies(task?.depends)
  const waitFor = formatDependencies(task?.wait_for)
  const daemons = task?.daemons ? (Array.isArray(task.daemons) ? task.daemons.join(', ') : 'all') : ''
  const outputs = task?.outputs && Array.isArray(task.outputs) ? task.outputs.join(', ') : ''
  const detailItems: Array<{ label: string; value: string; code?: boolean }> = [
    { label: 'Project', value: task?.projectLabel || '.' },
    ...(source ? [{ label: 'Source', value: source, code: true }] : []),
    ...(depends ? [{ label: 'Depends', value: depends }] : []),
    ...(waitFor ? [{ label: 'Wait for', value: waitFor }] : []),
    ...(daemons ? [{ label: 'Daemons', value: daemons }] : []),
    ...(task?.secrets?.length ? [{ label: 'Secrets', value: task.secrets.join(', ') }] : []),
    ...(task?.timeout ? [{ label: 'Timeout', value: task.timeout }] : []),
    ...(task?.dir ? [{ label: 'Directory', value: task.dir, code: true }] : []),
    ...(task?.shell ? [{ label: 'Shell', value: task.shell }] : []),
    ...(task?.sources?.length ? [{ label: 'Sources', value: task.sources.join(', ') }] : []),
    ...(outputs ? [{ label: 'Outputs', value: outputs }] : []),
    ...(task?.extends ? [{ label: 'Extends', value: task.extends, code: true }] : []),
    ...(detail?.template ? [{ label: 'Template', value: detail.template.name, code: true }] : []),
    ...(detail?.cache ? [{ label: 'Cache entries', value: `${detail.cache.entries.length}` }] : []),
  ]
  const hasArguments = Boolean(info?.usageSpec && (info.usageSpec.args.length || info.usageSpec.flags.length))
  return (
    <Stack gap="md">
      {inline ? (
        <Row justify="between" align="center" gap="sm" wrap>
          <Text muted size="xs">
            {tr('Task details')}
          </Text>
          <Row gap="xs" align="center">
            {source ? (
              <Button size="xs" variant="outline" icon="file-text" tooltip={source} onPress={() => void openFile(source)}>
                Open source
              </Button>
            ) : null}
            <IconButton icon="close" label={tr('Close details')} tooltip={tr('Close details')} variant="ghost" size="xs" onPress={closeTaskDetail} />
          </Row>
        </Row>
      ) : (
        <>
          <Row justify="between" align="center" gap="sm" wrap>
            <Button size="xs" variant="ghost" onPress={closeTaskDetail}>
              Back to tasks
            </Button>
            <Row gap="xs" align="center" wrap>
              {allTasks.length > 1 ? (
                <Select
                  label="Switch task"
                  labelHidden
                  value={name}
                  options={allTasks.map((entry) => ({ value: entry.name, label: entry.name }))}
                  onChange={(value) => void loadTaskDetail(value)}
                />
              ) : null}
              {source ? (
                <Button size="xs" variant="outline" icon="file-text" tooltip={source} onPress={() => void openFile(source)}>
                  Open source
                </Button>
              ) : null}
            </Row>
          </Row>
          <ItemCard muted>
            <Row gap="xs" align="center" wrap>
              <Text weight="semibold" size="md">
                {name}
              </Text>
              {task?.hide ? <Badge tone="neutral">hidden</Badge> : null}
              {task?.cacheEnabled ? (
                <Badge tone="accent">
                  cache{task.cacheSummary ? ` · ${task.cacheSummary}` : ''}
                </Badge>
              ) : null}
              {task?.extends ? <Badge tone="neutral">extends {task.extends}</Badge> : null}
            </Row>
            {description ? (
              <Text size="sm">{description}</Text>
            ) : (
              <Text muted size="sm">
                No description
              </Text>
            )}
            {source ? (
              <Text muted size="xs">
                {source}
              </Text>
            ) : null}
          </ItemCard>
        </>
      )}
      {read(taskInfoLoading) ? <LoadingLine label="Reading task info…" /> : null}
      {detail?.error ? (
        <Callout tone="warning" title="Could not read task info">
          <Stack gap="xs">
            <Text size="sm">{detail.error}</Text>
            <Row>
              <Button size="xs" icon="refresh" onPress={() => void loadTaskDetail(name)}>
                Retry
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : null}
      <Row gap="xs" wrap>
        <Button icon="play" onPress={() => void runSelected('run')} disabled={read(taskRunning) || read(taskInfoLoading)}>
          {read(taskRunning) ? 'Running…' : 'Run task'}
        </Button>
        <Button variant="outline" icon="activity" onPress={() => void runSelected('watch')} disabled={read(taskRunning) || read(taskInfoLoading)}>
          Watch
        </Button>
        <Button variant="outline" onPress={() => void runSelected('off')} disabled={read(taskRunning) || read(taskInfoLoading)}>
          Run without cache
        </Button>
        <Button variant="outline" icon="zap" onPress={() => void runSelected('force')} disabled={read(taskRunning) || read(taskInfoLoading)}>
          Force run
        </Button>
      </Row>
      {hasArguments && info?.usageSpec ? (
        <Collapsible title="Arguments and flags" defaultOpen={true}>
          <TaskArgumentFields info={info} />
        </Collapsible>
      ) : (
        <Input
          label="Extra arguments (optional)"
          placeholder="quote arguments containing spaces"
          value={args.__extra ?? ''}
          onChange={(value) => set(taskArgValues, { ...args, __extra: value })}
        />
      )}
      {script ? (
        <CodeView label="Run script" code={script} language={runLanguage(script)} maxHeight="md" wrap />
      ) : !read(taskInfoLoading) ? (
        <Text muted size="sm">
          This task has no run script.
        </Text>
      ) : null}
      {detailItems.length ? (
        <Collapsible title="Task details" defaultOpen={true}>
          <KeyValue items={detailItems} />
        </Collapsible>
      ) : null}
      <Row gap="xs" wrap>
        <Button variant="ghost" icon="search" onPress={() => void explainCache()} disabled={read(taskExplainLoading)}>
          Explain cache key
        </Button>
        <ConfirmButton
          confirmKey={`task-clear-cache:${name}`}
          label="Clear cache"
          confirmLabel="Confirm clear cache"
          icon="delete"
          tone="danger"
          disabled={read(taskActionLoading)}
          onConfirm={clearCache}
        />
      </Row>
      {read(taskExplainLoading) ? <LoadingLine label="Explaining cache key…" /> : null}
      {read(taskExplain) ? (
        read(taskExplain)?.error ? (
          <Callout tone="warning" title="Could not explain cache key">
            <Text size="sm">{read(taskExplain)?.error}</Text>
          </Callout>
        ) : (
          <Stack gap="xs">
            {read(taskExplain)?.cacheKey ? <KeyValue items={[{ label: 'Cache key', value: read(taskExplain)?.cacheKey ?? '', code: true }]} /> : null}
            <CodeView label="Cache explanation" code={read(taskExplain)?.output ?? ''} language="text" maxHeight="md" wrap />
          </Stack>
        )
      ) : null}
      {detail?.cache?.entries?.length ? (
        <Collapsible title={`Cache entries (${detail.cache.entries.length})`} defaultOpen={false}>
          <Table
            label="Task cache entries"
            columns={[
              { key: 'key', label: 'Key', width: 'auto' },
              { key: 'current', label: 'Current', width: 'auto' },
              { key: 'size', label: 'Size', width: 'auto' },
              { key: 'outputs', label: 'Outputs', hideBelow: 'md', width: 'auto' },
            ]}
            rows={detail.cache.entries.map((entry) => ({
              key: entry.key,
              cells: {
                key: entry.key,
                current: entry.current ? 'yes' : 'no',
                size: formatBytes(entry.size_bytes),
                outputs: entry.outputs.join(', '),
              },
            }))}
            maxHeight="sm"
          />
        </Collapsible>
      ) : null}
    </Stack>
  )
}
function GraphSection() {
  if (!read(taskGraphOpen)) return null
  const graph = read(taskGraph)
  const edges = new Map<string, string[]>()
  for (const node of graph?.tasks ?? []) edges.set(node.name, node.resolvedDepends ?? [])
  const listedTasks = read(tasks)
  const treeItems = graph ? makeTreeItems(listedTasks, edges) : []
  return (
    <Collapsible title="Task and project dependency graph" open defaultOpen={true}>
      <Stack gap="sm">
        {read(taskGraphLoading) ? <LoadingLine label="Building dependency graph…" /> : null}
        {graph ? (
          <>
            {graph.projects.length ? (
              <Stack gap="xs">
                <Text weight="medium" size="sm">
                  Workspace projects ({graph.projects.length})
                </Text>
                {graph.projects.map((project) => (
                  <Callout key={project.id} tone="neutral" title={project.id}>
                    <Stack gap="xs">
                      <Text muted size="xs">
                        {project.root || '.'}
                        {project.provenance?.provider ? ` · ${project.provenance.provider}` : ''}
                      </Text>
                      {project.dependencies?.length ? (
                        <Text size="xs">depends on {project.dependencies.join(', ')}</Text>
                      ) : null}
                    </Stack>
                  </Callout>
                ))}
              </Stack>
            ) : null}
            {graph.tasks.length ? (
              <Tree label="Task dependency tree" items={treeItems} defaultExpanded={[listedTasks[0]?.name ?? '']} maxHeight="lg" />
            ) : (
              <EmptyHint
                icon="branch"
                title="No tasks to graph"
                description="Add tasks to mise.toml or file tasks and reopen the dependency graph."
              />
            )}
            <Button size="xs" variant="ghost" onPress={() => set(taskGraphOpen, false)}>
              Close graph
            </Button>
          </>
        ) : !read(taskGraphLoading) ? (
          <Text muted size="sm">
            Could not load the task graph.
          </Text>
        ) : null}
      </Stack>
    </Collapsible>
  )
}

function AffectedSection() {
  const data = read(taskAffected)
  if (!data && !read(taskAffectedLoading)) return null
  const selection = data?.selection
  const choices = data?.choices ?? []
  const projects = Array.isArray(selection?.projects) ? selection.projects : []
  return (
    <Collapsible title="Affected tasks" open defaultOpen={true}>
      <Stack gap="sm">
        {read(taskAffectedLoading) ? <LoadingLine label="Selecting affected projects…" /> : null}
        {data?.error ? (
          <Callout tone={data.supported ? 'warning' : 'neutral'} title={data.supported ? 'Could not compute affected tasks' : 'Affected tasks require mise 2026.10.6+'}>
            <Stack gap="xs">
              <Text size="sm">{data.error}</Text>
              <Row gap="xs">
                {data.supported ? (
                  <Button size="xs" icon="refresh" onPress={() => void loadAffected()} disabled={read(taskAffectedLoading)}>
                    Retry
                  </Button>
                ) : null}
                <Button size="xs" variant="ghost" onPress={() => set(taskAffected, null)}>
                  Close
                </Button>
              </Row>
            </Stack>
          </Callout>
        ) : null}
        {selection ? (
          <>
            <KeyValue
              items={[
                { label: 'Base', value: selection.base || '—', code: true },
                { label: 'Head', value: selection.head || '—', code: true },
                { label: 'Affected projects', value: projects.length },
                { label: 'Tasks', value: choices.length },
              ]}
            />
            {projects.length ? (
              <Stack gap="xs">
                <Text weight="medium" size="sm">
                  Affected projects
                </Text>
                {projects.map((project) => (
                  <ItemCard key={project.id || project.root}>
                    <Text size="sm" weight="medium">
                      {project.root ? `//${project.root}` : '// (monorepo root)'}
                    </Text>
                    {project.reasons?.length ? (
                      <Text muted size="xs">
                        {project.reasons.map((reason) => (reason.path ? `${reason.type}: ${reason.path}` : reason.type)).join(', ')}
                      </Text>
                    ) : null}
                  </ItemCard>
                ))}
              </Stack>
            ) : null}
            {choices.length ? (
              <Stack gap="xs">
                {choices.map((choice) => (
                  <ItemCard key={choice.name}>
                    <Row justify="between" align="center" gap="sm" wrap>
                    <Stack gap="none">
                      <Text weight="semibold" size="sm">
                        {choice.name}
                      </Text>
                      <Text muted size="xs">
                        {choice.projectRoots.length
                          ? choice.projectRoots.map((root) => (root ? `//${root}` : '// (monorepo root)')).join(', ')
                          : tr('Workspace root')}
                      </Text>
                    </Stack>
                    <Row gap="xs" align="center">
                      <Button size="xs" variant="outline" icon="info" onPress={() => void openAffectedTask(choice.name)}>
                        Details
                      </Button>
                      <Button size="xs" icon="play" onPress={() => void runAffected(choice.name)} disabled={read(taskActionLoading)}>
                        Run affected
                      </Button>
                    </Row>
                    </Row>
                  </ItemCard>
                ))}
              </Stack>
            ) : !projects.length ? (
              <Text muted size="sm">
                No affected projects match the current git changes.
              </Text>
            ) : (
              <Text muted size="sm">
                No tasks are affected by the current git changes.
              </Text>
            )}
          </>
        ) : null}
        <Button size="xs" variant="ghost" onPress={() => set(taskAffected, null)}>
          Close
        </Button>
      </Stack>
    </Collapsible>
  )
}

function TemplatesSection() {
  if (!read(taskTemplatesOpen)) return null
  const templates = read(taskTemplates)
  return (
    <Collapsible title="Task templates" open defaultOpen={true}>
      <Stack gap="sm">
        {templates.length ? (
          templates.map((template: TaskTemplateInfo) => (
            <Row key={`${template.name}|${template.source}`} justify="between" gap="sm" align="center">
              <Stack gap="none">
                <Text size="sm" weight="medium">
                  {template.name}
                </Text>
                <Text muted size="xs">
                  {template.fields.join(', ') || 'no fields'} · {template.source}
                </Text>
                {template.description ? <Text size="xs">{template.description}</Text> : null}
              </Stack>
              <Button size="xs" variant="ghost" icon="file-text" onPress={() => void openFile(template.source)}>
                Open
              </Button>
            </Row>
          ))
        ) : (
          <EmptyHint
            icon="layers"
            title="No task templates found"
            description="No [task_templates.*] tables found in mise config files. Add one, or set `extends` on a task."
          />
        )}
        <Button size="xs" variant="ghost" onPress={() => set(taskTemplatesOpen, false)}>
          Close
        </Button>
      </Stack>
    </Collapsible>
  )
}

function TaskCard({ task }: { task: TaskSummary }) {
  const selected = read(taskSelected) === task.name
  const paramOpen = read(taskParamTask) === task.name
  const groupedByProject = read(tasksGroupByProject)
  return (
    <ItemCard selected={selected || paramOpen}>
      <Row justify="between" align="center" gap="sm" wrap>
        <Stack gap="none">
          <Row gap="xs" align="center" wrap>
            <Text weight="semibold" size="sm">
              {task.name}
            </Text>
            {task.description ? (
              <Text muted size="xs">
                {task.description}
              </Text>
            ) : null}
            {task.hide ? <Badge tone="neutral">hidden</Badge> : null}
            {task.cacheEnabled ? <Badge tone="accent">cache</Badge> : null}
            {task.extends ? <Badge tone="neutral">extends {task.extends}</Badge> : null}
          </Row>
          {groupedByProject ? (
            <Text muted size="xs">
              {task.projectLabel ? `${task.projectLabel} · ` : ''}
              {shortPath(task.source, 2)}
            </Text>
          ) : null}
        </Stack>
        <Row gap="xs" align="center">
          <IconButton
            icon="wrench"
            label={tr('Parameters')}
            tooltip={tr('Parameters')}
            variant="ghost"
            size="xs"
            onPress={() => toggleTaskParams(task.name)}
          />
          <IconButton
            icon="info"
            label={tr('Details')}
            tooltip={tr('Details')}
            variant="outline"
            size="xs"
            onPress={() => toggleTaskDetail(task.name)}
          />
          <IconButton
            icon="play"
            label={tr('Run')}
            tooltip={tr('Run')}
            size="xs"
            onPress={() => void runTaskByName(task.name)}
            disabled={read(taskRunning)}
          />
        </Row>
      </Row>
      {selected ? <TaskDetail inline /> : null}
      {paramOpen ? <TaskParameterForm task={task} /> : null}
    </ItemCard>
  )
}

export default function TasksTab() {
  const all = read(tasks)
  const query = read(tasksSearch).trim().toLowerCase()
  const filtered = all.filter((task) => {
    if (!query) return true
    return `${task.name} ${task.aliases?.join(' ') ?? ''} ${task.description ?? ''} ${task.source}`.toLowerCase().includes(query)
  })
  const groups = new Map<string, TaskSummary[]>()
  for (const task of filtered) {
    const key = projectKey(task)
    const list = groups.get(key) ?? []
    list.push(task)
    groups.set(key, list)
  }
  const validation = read(taskValidation)
  const issueCount = (validation?.errors ?? 0) + (validation?.warnings ?? 0)
  const untrusted = read(dashboard)?.problems.untrustedConfigs ?? []
  const error = read(tasksError)
  return (
    <Stack gap="md">
      <SearchRow
        label="Search tasks"
        placeholder="Filter by name, alias, description or source"
        value={read(tasksSearch)}
        onChange={(value) => set(tasksSearch, value)}
        onRefresh={() => void action(async () => { await loadTasks(); await loadDashboardAndCounts() })}
        refreshing={read(tasksLoading)}
        refreshLabel="Refresh tasks"
      >
        <IconButton
          icon="add"
          label={tr('New task')}
          tooltip={tr('New task')}
          onPress={() => set(taskFormOpen, !read(taskFormOpen))}
        />
        <IconButton
          icon="branch"
          label={tr('Dependency graph')}
          tooltip={tr('Dependency graph')}
          variant="outline"
          onPress={() => void loadGraph()}
          disabled={read(taskGraphLoading)}
        />
        <IconButton
          icon="activity"
          label={tr('Affected tasks')}
          tooltip={tr('Affected tasks')}
          variant="outline"
          onPress={() => void loadAffected()}
          disabled={read(taskAffectedLoading)}
        />
        <IconButton
          icon="layers"
          label={tr('Templates ({count})', { count: read(taskTemplates).length })}
          tooltip={tr('Templates ({count})', { count: read(taskTemplates).length })}
          variant="ghost"
          onPress={() => set(taskTemplatesOpen, !read(taskTemplatesOpen))}
        />
      </SearchRow>
      <Row gap="md" align="center" wrap>
        <Switch
          label="Show hidden tasks"
          checked={read(tasksIncludeHidden)}
          onChange={(checked) => {
            set(tasksIncludeHidden, checked)
            void loadTasks()
          }}
        />
        <Switch
          label="Group by project"
          checked={read(tasksGroupByProject)}
          onChange={(checked) => set(tasksGroupByProject, checked)}
        />
        <Text muted size="xs">
          {tr('{shown} of {total} tasks', { shown: filtered.length, total: all.length })}
        </Text>
      </Row>
      <CreateTaskForm />
      {read(tasksLoading) && all.length ? <LoadingLine label="Reading mise tasks…" /> : null}
      {read(tasksLoading) && !all.length ? <LoadingBlock label="Reading mise tasks…" rows={3} /> : null}
      {untrusted.length && !all.length ? (
        <Callout tone="warning" title="Tasks are hidden because mise config files are not trusted">
          <Stack gap="xs">
            <Text size="sm">
              mise skips untrusted config files, so tasks defined in them are not scanned. Trust the workspace config files to load them.
            </Text>
            {untrusted.slice(0, 6).map((file) => (
              <Text key={file} muted size="xs">
                {file}
              </Text>
            ))}
            <Row gap="xs">
              <Button size="xs" icon="check" onPress={() => void action(trustWorkspaceConfigs)} disabled={read(tasksLoading)}>
                Trust and scan tasks
              </Button>
              <Button
                size="xs"
                variant="ghost"
                icon="refresh"
                onPress={() => void action(async () => { await loadTasks(); await loadDashboardAndCounts() })}
                disabled={read(tasksLoading)}
              >
                Refresh
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : error ? (
        <Callout tone="warning" title="Could not read mise tasks">
          <Stack gap="xs">
            <Text size="sm">{error}</Text>
            <Row>
              <Button
                size="xs"
                icon="refresh"
                onPress={() => void action(async () => { await loadTasks(); await loadDashboardAndCounts() })}
                disabled={read(tasksLoading)}
              >
                Retry
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : null}
      <GraphSection />
      <AffectedSection />
      <TemplatesSection />
      {issueCount ? (
        <Collapsible
          title={tr(
            `Task validation · {errors} ${(validation?.errors ?? 0) === 1 ? 'error' : 'errors'}, {warnings} ${(validation?.warnings ?? 0) === 1 ? 'warning' : 'warnings'}`,
            { errors: validation?.errors ?? 0, warnings: validation?.warnings ?? 0 }
          )}
          defaultOpen={(validation?.errors ?? 0) > 0}
        >
          <Stack gap="xs">
            {validation?.issues?.map((issue, index) => (
              <Callout key={`${issue.task}-${index}`} tone={issue.severity === 'error' ? 'danger' : issue.severity === 'warning' ? 'warning' : 'neutral'} title={`${issue.task} · ${issue.category}`}>
                <Stack gap="xs">
                  <Text size="sm">{issue.message}</Text>
                  {issue.details ? <Text muted size="xs">{issue.details}</Text> : null}
                  {(() => {
                    const sourceTask = all.find((task) => task.name === issue.task)
                    return sourceTask?.source ? (
                      <Row>
                        <Button size="xs" variant="ghost" icon="file-text" onPress={() => void openFile(sourceTask.source)}>
                          Open source
                        </Button>
                      </Row>
                    ) : null
                  })()}
                </Stack>
              </Callout>
            ))}
          </Stack>
        </Collapsible>
      ) : null}
      {filtered.length ? (
        <Stack gap="sm">
          {[...groups.entries()].map(([group, list]) => (
            <Collapsible
              key={group}
              title={`${read(tasksGroupByProject) ? group : shortPath(group || '.', 2)} · ${list.length}`}
              defaultOpen={true}
            >
              <Stack gap="xs">
                {list.map((task) => (
                  <TaskCard key={task.name} task={task} />
                ))}
              </Stack>
            </Collapsible>
          ))}
        </Stack>
      ) : !read(tasksLoading) && !error && !(untrusted.length && !all.length) ? (
        <EmptyHint
          icon="play"
          title={all.length ? 'No tasks match the search' : 'No mise tasks found'}
          description={all.length
            ? 'Try a different task name, alias, description or source, or clear the search.'
            : 'Create a task with New task, or add [tasks.<name>] to mise.toml or a file in mise-tasks/.'}
        >
          {all.length ? (
            <Button size="xs" variant="outline" onPress={() => set(tasksSearch, '')}>
              Clear search
            </Button>
          ) : (
            <Button size="xs" icon="add" onPress={() => set(taskFormOpen, true)}>
              New task
            </Button>
          )}
        </EmptyHint>
      ) : null}
    </Stack>
  )
}
