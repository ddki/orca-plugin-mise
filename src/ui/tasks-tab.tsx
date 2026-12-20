import {
  Badge,
  Button,
  Callout,
  Checkbox,
  CodeView,
  Collapsible,
  Input,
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
import type { TaskSummary, TaskTemplateInfo } from '../core/types'
import { EmptyHint, LoadingLine, openFile } from './common'
import { tr } from './i18n'
import {
  action,
  currentWorkspaceId,
  loadDashboard,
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
  tasksGroupByProject,
  tasksIncludeHidden,
  tasksLoading,
  tasksSearch,
} from './state'

const taskRunning = atom(false)
const taskActionLoading = atom(false)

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

function buildRunArguments(): string[] {
  const info = read(taskInfo)?.info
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

async function loadTaskDetail(name: string): Promise<void> {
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

async function runSelected(mode: 'run' | 'watch' | 'off' | 'force'): Promise<void> {
  const name = read(taskSelected)
  if (!name) return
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
      await loadDashboard()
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

function TaskDetail() {
  const name = read(taskSelected)
  const detail = read(taskInfo)
  const task = read(tasks).find((entry) => entry.name === name)
  if (!name) return null
  const info = detail?.info
  const args = read(taskArgValues)
  const flags = read(taskFlagValues)
  return (
    <Stack gap="sm">
      <Row justify="between" align="center" gap="sm" wrap>
        <Row gap="xs" align="center" wrap>
          <Text weight="semibold">{name}</Text>
          {task?.hide ? <Badge tone="neutral">hidden</Badge> : null}
          {task?.cacheEnabled ? <Badge tone="accent">cache {task.cacheSummary ?? ''}</Badge> : null}
          {task?.extends ? <Badge tone="neutral">extends {task.extends}</Badge> : null}
        </Row>
        <Row gap="xs">
          <Button size="xs" variant="ghost" icon="file-text" onPress={() => { const source = info?.source || task?.source; if (source) void openFile(source) }}>
            Open source
          </Button>
          <Button size="xs" variant="ghost" icon="close" onPress={() => { set(taskSelected, null); set(taskInfo, null); set(taskExplain, null) }}>
            Close
          </Button>
        </Row>
      </Row>
      {read(taskInfoLoading) ? <LoadingLine label="Reading task info…" /> : null}
      {detail?.error ? (
        <Callout tone="warning" title="Could not read task info">
          <Text size="sm">{detail.error}</Text>
        </Callout>
      ) : null}
      <KeyValue
        items={[
          { label: 'Description', value: info?.description || task?.description || '—' },
          { label: 'Source', value: info?.source || task?.source || '—', code: true },
          { label: 'Project', value: task?.projectLabel ?? '—' },
          { label: 'Depends', value: task?.depends?.length ? task.depends.map((dep) => (typeof dep === 'string' ? dep : Array.isArray(dep) ? dep.join(' ') : dep.task)).join(', ') : '—' },
          { label: 'Wait for', value: task?.wait_for?.length ? task.wait_for.map((dep) => (typeof dep === 'string' ? dep : Array.isArray(dep) ? dep.join(' ') : dep.task)).join(', ') : '—' },
          ...(task?.daemons ? [{ label: 'Daemons', value: Array.isArray(task.daemons) ? task.daemons.join(', ') : task.daemons ? 'all' : '—' }] : []),
          ...(task?.secrets?.length ? [{ label: 'Secrets', value: task.secrets.join(', ') }] : []),
          ...(task?.timeout ? [{ label: 'Timeout', value: task.timeout }] : []),
          ...(detail?.template ? [{ label: 'Template', value: detail.template.name, code: true }] : []),
          ...(detail?.cache ? [{ label: 'Cache entries', value: `${detail.cache.entries.length} (${detail.cache.entries.reduce((total, entry) => total + (entry.size_bytes ?? 0), 0)} bytes)` }] : []),
        ]}
      />
      {info?.run ? <CodeView label="Run" code={info.run} language={/^\s*#!.*node/m.test(info.run) ? 'javascript' : /^\s*#!.*python/m.test(info.run) ? 'python' : 'shell'} maxHeight="md" wrap /> : null}
      {info?.usageSpec && (info.usageSpec.args.length || info.usageSpec.flags.length) ? (
        <Stack gap="sm">
          <Text weight="medium" size="sm">
            Task arguments
          </Text>
          {info.usageSpec.args.map((arg) => (
            <Stack key={arg.name} gap="xs">
              <Text size="sm">
                {arg.name}
                {arg.required ? ' *' : ''}
              </Text>
              {arg.help ? <Text muted size="xs">{arg.help}</Text> : null}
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
            <Stack key={flag.name} gap="xs">
              <Text size="sm">
                {flag.name}
                {flag.arg ? ` <${flag.arg}>` : ''}
              </Text>
              {flag.help ? <Text muted size="xs">{flag.help}</Text> : null}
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
      ) : (
        <Input
          label="Extra arguments (optional)"
          placeholder="quote arguments containing spaces"
          value={args.__extra ?? ''}
          onChange={(value) => set(taskArgValues, { ...args, __extra: value })}
        />
      )}
      <Row gap="xs" wrap>
        <Button icon="play" onPress={() => void runSelected('run')} disabled={read(taskRunning)}>
          Run task
        </Button>
        <Button variant="outline" icon="activity" onPress={() => void runSelected('watch')} disabled={read(taskRunning)}>
          Watch
        </Button>
        <Button variant="outline" onPress={() => void runSelected('off')} disabled={read(taskRunning)}>
          Run without cache
        </Button>
        <Button variant="outline" icon="zap" onPress={() => void runSelected('force')} disabled={read(taskRunning)}>
          Force run
        </Button>
        <Button variant="ghost" icon="search" onPress={() => void explainCache()} disabled={read(taskExplainLoading)}>
          Explain cache key
        </Button>
        <Button variant="ghost" tone="danger" icon="delete" onPress={() => void clearCache()} disabled={read(taskActionLoading)}>
          Clear cache
        </Button>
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
                size: `${entry.size_bytes} B`,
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
              <Text muted size="sm">
                No tasks to graph.
              </Text>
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
  return (
    <Collapsible title="Affected tasks" open defaultOpen={true}>
      <Stack gap="sm">
        {read(taskAffectedLoading) ? <LoadingLine label="Selecting affected projects…" /> : null}
        {data?.error ? (
          <Callout tone={data.supported ? 'warning' : 'neutral'} title={data.supported ? 'Could not compute affected tasks' : 'Affected tasks require mise 2026.10.6+'}>
            <Text size="sm">{data.error}</Text>
          </Callout>
        ) : null}
        {data?.selection ? (
          <>
            <KeyValue
              items={[
                { label: 'Base', value: data.selection.base, code: true },
                { label: 'Head', value: data.selection.head, code: true },
                { label: 'Affected projects', value: data.selection.projects.length },
                { label: 'Tasks', value: data.choices.length },
              ]}
            />
            {data.choices.length ? (
              <Stack gap="xs">
                {data.choices.map((choice) => (
                  <Row key={choice.name} justify="between" align="center" gap="sm">
                    <Stack gap="none">
                      <Text weight="medium" size="sm">
                        {choice.name}
                      </Text>
                      <Text muted size="xs">
                        {choice.projectRoots.map((root) => (root ? `//${root}` : '// (root)')).join(', ')}
                      </Text>
                    </Stack>
                    <Button size="xs" icon="play" onPress={() => void runAffected(choice.name)} disabled={read(taskActionLoading)}>
                      Run affected
                    </Button>
                  </Row>
                ))}
              </Stack>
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
          <Text muted size="sm">
            No [task_templates.*] tables found in mise config files. Add one, or set `extends` on a task.
          </Text>
        )}
        <Button size="xs" variant="ghost" onPress={() => set(taskTemplatesOpen, false)}>
          Close
        </Button>
      </Stack>
    </Collapsible>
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
  return (
    <Stack gap="md">
      <Row gap="xs" align="end" wrap>
        <Input label="Search tasks" labelHidden placeholder="Filter by name, alias, description or source" value={read(tasksSearch)} onChange={(value) => set(tasksSearch, value)} />
        <Button variant="outline" icon="refresh" onPress={() => void action(async () => { await loadTasks(); await loadDashboard() })} disabled={read(tasksLoading)}>
          Refresh
        </Button>
        <Button variant="outline" icon="add" onPress={() => set(taskFormOpen, !read(taskFormOpen))}>
          New task
        </Button>
        <Button variant="outline" icon="branch" onPress={() => void loadGraph()} disabled={read(taskGraphLoading)}>
          Dependency graph
        </Button>
        <Button variant="outline" icon="play" onPress={() => void loadAffected()} disabled={read(taskAffectedLoading)}>
          Affected tasks
        </Button>
        <Button variant="ghost" icon="layers" onPress={() => set(taskTemplatesOpen, !read(taskTemplatesOpen))}>
          {tr('Templates ({count})', { count: read(taskTemplates).length })}
        </Button>
      </Row>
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
      {read(tasksLoading) ? <LoadingLine label="Reading mise tasks…" /> : null}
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
                <Text size="sm">{issue.message}</Text>
                {issue.details ? <Text muted size="xs">{issue.details}</Text> : null}
              </Callout>
            ))}
          </Stack>
        </Collapsible>
      ) : null}
      {filtered.length ? (
        <Stack gap="sm">
          {[...groups.entries()].map(([group, list]) => (
            <Collapsible key={group} title={`${read(tasksGroupByProject) ? group : group || '.'} · ${list.length}`} defaultOpen={true}>
              <Stack gap="xs">
                {list.map((task) => (
                  <Row key={task.name} justify="between" align="center" gap="sm">
                    <Stack gap="none">
                      <Row gap="xs" align="center" wrap>
                        <Text weight={read(taskSelected) === task.name ? 'semibold' : 'medium'} size="sm">
                          {task.name}
                        </Text>
                        {task.hide ? <Badge tone="neutral">hidden</Badge> : null}
                        {task.cacheEnabled ? <Badge tone="accent">cache</Badge> : null}
                      </Row>
                      {task.description ? (
                        <Text muted size="xs">
                          {task.description}
                        </Text>
                      ) : null}
                      <Text muted size="xs">
                        {task.source}
                      </Text>
                    </Stack>
                    <Button size="xs" variant={read(taskSelected) === task.name ? 'solid' : 'outline'} onPress={() => void loadTaskDetail(task.name)}>
                      {read(taskSelected) === task.name ? 'Selected' : 'Details'}
                    </Button>
                    <Button size="xs" icon="play" onPress={() => { void loadTaskDetail(task.name); void action(async () => { set(taskSelected, task.name); set(taskRunning, true); try { const result = await request('mise.tasks.run', { workspaceId: currentWorkspaceId(), name: task.name, args: [], cache: 'default' }); setNotice(result.message, 'success') } finally { set(taskRunning, false) } }) }}>
                      Run
                    </Button>
                  </Row>
                ))}
              </Stack>
            </Collapsible>
          ))}
        </Stack>
      ) : !read(tasksLoading) ? (
        <EmptyHint
          title={all.length ? 'No tasks match the search' : 'No mise tasks found'}
          description="Create a task with New task, or add [tasks.<name>] to mise.toml or a file in mise-tasks/."
        />
      ) : null}
      <TaskDetail />
      <GraphSection />
      <AffectedSection />
      <TemplatesSection />
    </Stack>
  )
}
