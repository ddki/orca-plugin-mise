import path from 'node:path'
import { chmod, writeFile } from 'node:fs/promises'
import type { OrcaWorkerApi } from 'orca/worker'
import { parseToml, isTomlTable, tomlKey, type TomlTable, type TomlValue } from './toml'
import {
  RuntimeState,
  cleanErrorOutput,
  MIN_MISE_VERSION_FOR_AFFECTED_TASKS,
  MIN_MISE_VERSION_FOR_TASK_CACHE,
  MIN_MISE_VERSION_FOR_TASKS_VALIDATE,
} from './runtime'
import type {
  AffectedTaskChoice,
  MiseAffectedSelection,
  MiseProject,
  MiseTask,
  TaskCacheEntry,
  TaskCacheInfo,
  TaskInfo,
  TaskSummary,
  TaskTemplateInfo,
  TaskTemplateRef,
  TaskUsageSpec,
  TaskValidation,
} from './types'
import {
  MISE_CONFIG_NAME,
  MISE_CONFIG_DIR_NAME,
  displayPath,
  exists,
  isMiseNativeConfigPath,
  readText,
  writeText,
} from './workspace'

// --- task name helpers -----------------------------------------------------

export const MONOREPO_TASK_PREFIX = '//'

export function isMonorepoTaskName(name: string): boolean {
  return name.startsWith(MONOREPO_TASK_PREFIX)
}

export function getTaskNameParts(name: string): { configRoot: string | null; localName: string } {
  if (!isMonorepoTaskName(name)) return { configRoot: null, localName: name }
  const separatorIndex = name.indexOf(':')
  if (separatorIndex === -1) return { configRoot: name.slice(2), localName: '' }
  return { configRoot: name.slice(2, separatorIndex), localName: name.slice(separatorIndex + 1) }
}

export function getLocalTaskName(name: string): string {
  return getTaskNameParts(name).localName
}

export function getTaskLocalNames(task: MiseTask): string[] {
  const names = new Set<string>()
  for (const name of [task.name, ...(task.aliases ?? [])]) {
    if (isMonorepoTaskName(name)) {
      names.add(getLocalTaskName(name))
      continue
    }
    const hash = name.indexOf('#')
    names.add(hash === -1 ? name : name.slice(hash + 1))
  }
  return [...names].filter(Boolean)
}

export function getTaskConfigRoot(task: MiseTask): string | null {
  for (const name of [task.name, ...(task.aliases ?? [])]) {
    const { configRoot } = getTaskNameParts(name)
    if (configRoot !== null) return configRoot
  }
  return null
}

export function getTaskProjectLabel(task: MiseTask, workspaceRoot?: string): string {
  const configRoot = getTaskConfigRoot(task)
  if (configRoot !== null) return `${MONOREPO_TASK_PREFIX}${configRoot || ' monorepo root'}`
  const dir = path.dirname(task.source)
  const relative = workspaceRoot ? displayPath(dir, workspaceRoot) : dir
  return relative || '.'
}

export function getTaskProjectKey(task: MiseTask): string {
  return getTaskConfigRoot(task) ?? path.dirname(task.source)
}

export function renderDepsArray(deps: MiseTask['depends']): string {
  if (!deps) return ''
  return deps
    .map((dep) => {
      if (typeof dep === 'string') return dep
      if (Array.isArray(dep)) return dep.join(' ')
      return dep.optional ? `${dep.task} (optional)` : dep.task
    })
    .join(', ')
}

export function getDependsEntries(task: MiseTask): Array<{ name: string; kind: 'depends' | 'depends_post' | 'wait_for'; optional?: boolean }> {
  const result: Array<{ name: string; kind: 'depends' | 'depends_post' | 'wait_for'; optional?: boolean }> = []
  for (const kind of ['depends', 'depends_post', 'wait_for'] as const) {
    for (const dep of task[kind] ?? []) {
      if (typeof dep === 'string') result.push({ name: dep, kind })
      else if (Array.isArray(dep)) {
        if (dep[0]) result.push({ name: String(dep[0]), kind })
      } else if (dep && typeof dep === 'object' && dep.task) {
        result.push({ name: dep.task, kind, optional: dep.optional })
      }
    }
  }
  return result
}

// --- usage spec / task info parsing ---------------------------------------

type UsageSpecJsonArg = {
  name?: string
  usage?: string
  help?: string
  help_first_line?: string
  required?: boolean
  hide?: boolean
  default?: string | string[] | boolean
  choices?: { choices?: string[] }
  var?: string
}

type UsageSpecJsonFlag = {
  name?: string
  usage?: string
  help?: string
  help_first_line?: string
  short?: string[]
  long?: string[]
  hide?: boolean
  default?: string | string[] | boolean
  arg?: UsageSpecJsonArg
  negate?: string
  count?: boolean
}

type TaskInfoJson = {
  name?: string
  description?: string
  source?: string
  run?: string | string[]
  usage_spec?: {
    name?: string
    bin?: string
    cmd?: { args?: UsageSpecJsonArg[]; flags?: UsageSpecJsonFlag[] }
  }
}

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

export function parseTaskInfoJson(output: string): TaskInfo {
  const json = JSON.parse(output) as TaskInfoJson
  const spec: TaskUsageSpec = {
    name: json.usage_spec?.name ?? json.name ?? '',
    bin: json.usage_spec?.bin ?? '',
    flags: [],
    args: [],
  }
  for (const arg of json.usage_spec?.cmd?.args ?? []) {
    if (!arg.name || arg.hide) continue
    spec.args.push({
      name: arg.name,
      required: arg.required ?? false,
      help: arg.help_first_line ?? arg.help,
      default: typeof arg.default === 'string' || Array.isArray(arg.default) ? firstValue(arg.default) : undefined,
      choices: arg.choices?.choices,
      var: arg.var,
    })
  }
  for (const flag of json.usage_spec?.cmd?.flags ?? []) {
    if (flag.hide) continue
    const long = flag.long?.[0]
    const short = flag.short?.[0]
    const name = long ? `--${long}` : short ? `-${short}` : flag.name ? `--${flag.name}` : undefined
    if (!name) continue
    spec.flags.push({
      name,
      arg: flag.arg?.name,
      help: flag.help_first_line ?? flag.help,
      default: typeof flag.default === 'string' || Array.isArray(flag.default) ? firstValue(flag.default) : undefined,
      ...(flag.default === undefined && flag.arg?.default !== undefined
        ? { default: typeof flag.arg.default === 'string' || Array.isArray(flag.arg.default) ? firstValue(flag.arg.default) : undefined }
        : {}),
      choices: flag.arg?.choices?.choices,
      negate: flag.negate,
      count: flag.count,
    })
  }
  return {
    name: json.name ?? '',
    description: json.description || undefined,
    source: json.source ?? '',
    run: Array.isArray(json.run) ? json.run.join('\n') : (json.run ?? ''),
    usageSpec: spec,
  }
}

export function parseUsageSpecText(text: string): TaskUsageSpec {
  const spec: TaskUsageSpec = { name: '', bin: '', flags: [], args: [] }
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const first = line.match(/^(\w+)\b(.*)$/)
    if (!first) continue
    const directive = first[1]
    const rest = first[2] ?? ''
    const quotedValue = (pattern: RegExp): string | undefined => {
      const match = rest.match(pattern)
      return match ? (match[2] ?? match[3] ?? match[1]) : undefined
    }
    const unquote = (value: string | undefined) => value?.replace(/^["']|["']$/g, '')
    if (directive === 'name') spec.name = unquote(rest.trim().split(/\s+/)[0]) ?? ''
    else if (directive === 'bin') spec.bin = unquote(rest.trim().split(/\s+/)[0]) ?? ''
    else if (directive === 'arg') {
      const usage = rest.match(/^\s*("[^"]*"|'[^']*'|\S+)/)
      const usageToken = usage ? unquote(usage[1]) : undefined
      const argMatch = usageToken?.match(/^[<[]([^>\]]+)[>\]]/)
      const argName = argMatch?.[1]
      if (argName) {
        const help = quotedValue(/\bhelp=("([^"]*)"|'([^']*)')/)
        const def = quotedValue(/\bdefault=("([^"]*)"|'([^']*)')/)
        const choices = [...rest.matchAll(/\bchoices\s+("([^"]*)"|'([^']*)')/g)].map((m) => m[2] ?? m[3] ?? '')
        spec.args.push({
          name: argName,
          required: (usageToken ?? '').startsWith('<'),
          help,
          default: def,
          choices: choices.length ? choices : undefined,
        })
      }
    } else if (directive === 'flag') {
      const usage = rest.match(/^\s*("[^"]*"|'[^']*'|\S+)/)
      const flagUsage = unquote(usage?.[1]) ?? ''
      const flagTokens = flagUsage.split(/\s+/).filter(Boolean)
      const long = flagTokens.find((token) => token.startsWith('--'))
      const short = flagTokens.find((token) => token.startsWith('-') && !token.startsWith('--'))
      const name = long ?? short
      if (name) {
        const help = quotedValue(/\bhelp=("([^"]*)"|'([^']*)')/)
        const def = quotedValue(/\bdefault=("([^"]*)"|'([^']*)')/)
        const choices = [...rest.matchAll(/\bchoices\s+("([^"]*)"|'([^']*)')/g)].map((m) => m[2] ?? m[3] ?? '')
        spec.flags.push({
          name,
          arg: flagUsage.match(/[[<]([^\]>]+)[\]>]/)?.[1],
          help,
          default: def,
          choices: choices.length ? choices : undefined,
        })
      }
    }
  }
  return spec
}

// --- config documents ------------------------------------------------------

export type TaskConfigDoc = {
  path: string
  parsed?: TomlTable
  error?: string
  tasks: Record<string, Record<string, unknown>>
  templates: Record<string, Record<string, unknown>>
}

function asRecord(value: TomlValue | undefined): Record<string, unknown> | undefined {
  return isTomlTable(value) ? (value as Record<string, unknown>) : undefined
}

export async function loadTaskConfigDocs(
  runtime: RuntimeState,
  workspace: Awaited<ReturnType<RuntimeState['resolveWorkspace']>>
): Promise<TaskConfigDoc[]> {
  if (!workspace) return []
  const root = workspace.path
  const configs = await runtime.configFiles(workspace)
  const sources = new Set<string>(configs.map((config) => config.path))
  for (const candidate of [
    path.join(root, 'mise.toml'),
    path.join(root, '.mise.toml'),
    path.join(root, 'mise.local.toml'),
    path.join(root, 'mise', 'config.toml'),
    path.join(root, '.config', 'mise', 'config.toml'),
  ]) {
    if (await exists(candidate)) sources.add(candidate)
  }
  const files = [...sources].sort().filter((file) => {
    if (!/\.toml$/i.test(file)) return false
    return isMiseNativeConfigPath(file) || configs.some((config) => path.resolve(config.path) === path.resolve(file))
  })
  return Promise.all(
    files.map(async (file): Promise<TaskConfigDoc> => {
      try {
        const parsed = parseToml(await readText(file))
        const tasksRaw = parsed.tasks
        const templatesRaw = parsed.task_templates
        const tasks: Record<string, Record<string, unknown>> = {}
        if (isTomlTable(tasksRaw)) {
          for (const [name, value] of Object.entries(tasksRaw)) {
            const record = asRecord(value)
            if (record) tasks[name] = record
          }
        }
        const templates: Record<string, Record<string, unknown>> = {}
        if (isTomlTable(templatesRaw)) {
          for (const [name, value] of Object.entries(templatesRaw)) {
            const record = asRecord(value)
            if (record) templates[name] = record
          }
        }
        return { path: file, parsed, tasks, templates }
      } catch (error) {
        return { path: file, error: error instanceof Error ? error.message : String(error), tasks: {}, templates: {} }
      }
    })
  )
}

function templateDetails(name: string, source: string, record: Record<string, unknown>): TaskTemplateInfo {
  const fields = Object.keys(record).filter((key) => key !== 'extends')
  return {
    name,
    source,
    fields,
    description: typeof record.description === 'string' ? record.description : undefined,
    run: typeof record.run === 'string' ? record.run : Array.isArray(record.run) ? record.run.map(String).join('\n') : undefined,
    usage: typeof record.usage === 'string' ? record.usage : undefined,
    extends: typeof record.extends === 'string' ? record.extends : undefined,
  }
}

export function collectTemplates(docs: TaskConfigDoc[]): TaskTemplateInfo[] {
  const templates = new Map<string, TaskTemplateInfo>()
  for (const doc of docs) {
    for (const [name, record] of Object.entries(doc.templates)) {
      // Later config files override earlier ones, matching mise's merge order.
      templates.set(name, templateDetails(name, doc.path, record))
    }
  }
  return [...templates.values()].sort((a, b) => a.name.localeCompare(b.name))
}

function taskRecordFor(task: MiseTask, docs: TaskConfigDoc[]): { doc?: TaskConfigDoc; record?: Record<string, unknown> } {
  const localNames = getTaskLocalNames(task)
  const sourceMatches = docs.filter((doc) => path.resolve(doc.path) === path.resolve(task.source))
  for (const doc of sourceMatches) {
    for (const name of localNames) {
      if (doc.tasks[name]) return { doc, record: doc.tasks[name] }
    }
  }
  for (const doc of docs) {
    for (const name of localNames) {
      if (doc.tasks[name]) return { doc, record: doc.tasks[name] }
    }
  }
  return {}
}

function cacheEnabledFromRecord(record: Record<string, unknown> | undefined): boolean {
  const cache = record?.cache
  if (!isTomlTable(cache)) return false
  return (cache as Record<string, unknown>).enabled === true
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index++
  }
  const rounded = index === 0 ? value : Math.round(value * 10) / 10
  return `${rounded} ${units[index]}`
}

export function formatDuration(nanoseconds: number): string {
  if (!Number.isFinite(nanoseconds) || nanoseconds <= 0) return '0ms'
  const ms = nanoseconds / 1_000_000
  if (ms < 1000) return `${Math.round(ms)}ms`
  const seconds = ms / 1000
  if (seconds < 60) return `${Math.round(seconds * 10) / 10}s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}m ${Math.round(seconds - minutes * 60)}s`
}

export function formatCacheSummary(entries: TaskCacheEntry[]): string {
  if (!entries.length) return 'no entries'
  const size = formatBytes(entries.reduce((total, entry) => total + (entry.size_bytes ?? 0), 0))
  return `${entries.length} ${entries.length === 1 ? 'entry' : 'entries'} · ${size}`
}

// --- dependency / affected helpers ----------------------------------------

function taskPatternToRegExp(pattern: string): RegExp {
  let source = ''
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i] as string
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        source += '.*'
        i++
      } else {
        source += '[^:]*'
      }
    } else if (ch === '?') {
      source += '[^:]'
    } else if (ch === '{') {
      const end = pattern.indexOf('}', i)
      if (end !== -1) {
        const options = pattern.slice(i + 1, end).split(',').map((option) => option.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        source += `(?:${options.join('|')})`
        i = end
      } else {
        source += '\\{'
      }
    } else {
      source += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    }
  }
  return new RegExp(`^${source}$`)
}

export function resolveTaskReferences(pattern: string, tasks: MiseTask[], configRoot?: string | null): string[] {
  if (!pattern) return []
  if (pattern.startsWith('^')) return []
  const match = taskPatternToRegExp(pattern)
  const candidates = tasks.filter((task) => {
    const names = [task.name, ...(task.aliases ?? [])]
    if (configRoot === undefined) return names.some((name) => match.test(name))
    if (configRoot === null) {
      return names.some((name) => {
        const parts = getTaskNameParts(name)
        const local = parts.configRoot === null ? name : parts.localName
        return parts.configRoot === null && match.test(local)
      })
    }
    return names.some((name) => {
      const parts = getTaskNameParts(name)
      const local = parts.configRoot === null ? name : parts.localName
      return parts.configRoot === configRoot && match.test(local)
    })
  })
  return [...new Set(candidates.map((task) => task.name))]
}

export function normalizeAffectedSelection(raw: unknown): MiseAffectedSelection {
  const value = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const projectsRaw = Array.isArray(value.projects) ? value.projects : []
  const tasksRaw = Array.isArray(value.tasks) ? value.tasks : []
  const projects: MiseAffectedSelection['projects'] = []
  for (const entry of projectsRaw) {
    if (typeof entry === 'string') {
      projects.push({ id: entry, root: '', reasons: [] })
      continue
    }
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    const reasons = Array.isArray(item.reasons)
      ? item.reasons.flatMap((reason) => {
          if (!reason || typeof reason !== 'object') return []
          const known = reason as Record<string, unknown>
          return [{ type: typeof known.type === 'string' ? known.type : '', path: typeof known.path === 'string' ? known.path : undefined }]
        })
      : []
    projects.push({
      id: typeof item.id === 'string' ? item.id : String(item.id ?? ''),
      root: typeof item.root === 'string' ? item.root : '',
      reasons,
    })
  }
  const tasks: MiseAffectedSelection['tasks'] = []
  for (const entry of tasksRaw) {
    if (typeof entry === 'string') {
      tasks.push({ name: entry, projects: [] })
      continue
    }
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    tasks.push({
      name: typeof item.name === 'string' ? item.name : String(item.name ?? ''),
      projects: Array.isArray(item.projects) ? item.projects.map((project) => String(project)) : [],
    })
  }
  return {
    base: typeof value.base === 'string' ? value.base : '',
    head: typeof value.head === 'string' ? value.head : '',
    projects,
    tasks,
  }
}

export function getAffectedTaskChoices(selection: MiseAffectedSelection | null | undefined): AffectedTaskChoice[] {
  const projectList = Array.isArray(selection?.projects) ? selection.projects : []
  const taskList = Array.isArray(selection?.tasks) ? selection.tasks : []
  const rootsById = new Map(projectList.map((project) => [project.id, project.root]))
  const rootsByName = new Map<string, Set<string>>()
  for (const task of taskList) {
    let name = typeof task?.name === 'string' ? task.name : ''
    if (!name) continue
    if (name.startsWith('//')) name = getLocalTaskName(name)
    else {
      const hash = name.indexOf('#')
      if (hash !== -1) name = name.slice(hash + 1)
    }
    if (!name) continue
    const roots = rootsByName.get(name) ?? new Set<string>()
    const taskProjects = Array.isArray(task.projects) ? task.projects : []
    for (const projectId of taskProjects) {
      if (!projectId) continue
      roots.add(rootsById.get(projectId) ?? projectId)
    }
    rootsByName.set(name, roots)
  }
  return [...rootsByName]
    .map(([name, roots]) => ({ name, projectRoots: [...roots].sort() }))
    .sort((a, b) => b.projectRoots.length - a.projectRoots.length || a.name.localeCompare(b.name))
}

export function buildAffectedRunFlags(base: string | undefined): string[] {
  const trimmed = base?.trim()
  return trimmed ? ['--affected', '--affected-base', trimmed] : ['--affected']
}

// --- task service ----------------------------------------------------------

export class TasksService {
  constructor(
    private readonly runtime: RuntimeState,
    private readonly workspaceRootProvider: (workspaceId?: string) => Promise<{ workspace: Awaited<ReturnType<RuntimeState['resolveWorkspace']>>; root: string }>
  ) {}

  private async context(workspaceId?: string) {
    const { workspace, root } = await this.workspaceRootProvider(workspaceId)
    if (!workspace) throw new Error('No workspace is focused')
    return { workspace, root }
  }

  private async buildTasksArgs(workspace: Awaited<ReturnType<RuntimeState['resolveWorkspace']>>, includeHidden: boolean): Promise<string[]> {
    const args = ['tasks', 'ls', '--json']
    if (includeHidden) args.push('--hidden')
    if (await this.runtime.supports(workspace, [2025, 10, 3])) args.push('--all')
    return args
  }

  async list(
    workspaceId?: string,
    options: { includeHidden?: boolean; includeTemplates?: boolean; includeValidation?: boolean; includeDetails?: boolean } = {}
  ): Promise<{
    tasks: TaskSummary[]
    validation?: TaskValidation
    templates?: TaskTemplateInfo[]
    monorepo: boolean
    supported: boolean
    error?: string
  }> {
    const { workspace, root } = await this.context(workspaceId)
    const binary = this.runtime.binaryInfo(workspace)
    if (!binary.found) return { tasks: [], monorepo: false, supported: false }
    const includeDetails = options.includeDetails !== false
    const needsDocs = includeDetails || options.includeTemplates === true
    let listError: string | undefined
    const [rawResult, docs, cacheInfo, validation] = await Promise.all([
      (async (): Promise<MiseTask[] | null> => {
        try {
          const args = await this.buildTasksArgs(workspace, options.includeHidden ?? true)
          return await this.runtime.execMiseJson<MiseTask[]>(workspace, args)
        } catch (error) {
          listError = cleanErrorOutput(error instanceof Error ? error.message : String(error))
          this.runtime.log('warn', `tasks ls failed: ${listError}`)
          return null
        }
      })(),
      needsDocs ? loadTaskConfigDocs(this.runtime, workspace).catch(() => [] as TaskConfigDoc[]) : Promise.resolve([] as TaskConfigDoc[]),
      includeDetails ? this.cacheEntries(workspace).catch(() => [] as TaskCacheInfo[]) : Promise.resolve([] as TaskCacheInfo[]),
      options.includeValidation ? this.validate(workspaceId).catch(() => undefined) : Promise.resolve(undefined),
    ])
    if (rawResult === null) return { tasks: [], monorepo: false, supported: false, ...(listError ? { error: listError } : {}) }
    const rawTasks = rawResult
    const cacheByTask = new Map(cacheInfo.map((info) => [info.task, info]))
    const templates = collectTemplates(docs)
    const tasks: TaskSummary[] = rawTasks.map((task) => {
      const { record } = taskRecordFor(task, docs)
      const cacheEnabled = cacheEnabledFromRecord(record) || cacheByTask.has(task.name)
      const cache = cacheByTask.get(task.name)
      return {
        ...task,
        displayName: getLocalTaskName(task.name),
        projectLabel: getTaskProjectLabel(task, root),
        projectKey: getTaskProjectKey(task),
        cacheEnabled,
        cacheSummary: cache ? formatCacheSummary(cache.entries) : undefined,
        extends: typeof record?.extends === 'string' ? record.extends : undefined,
      }
    })
    const result: {
      tasks: TaskSummary[]
      validation?: TaskValidation
      templates?: TaskTemplateInfo[]
      monorepo: boolean
      supported: boolean
    } = {
      tasks,
      monorepo: tasks.some((task) => getTaskConfigRoot(task) !== null),
      supported: true,
    }
    if (options.includeTemplates) result.templates = templates
    if (options.includeValidation) result.validation = validation
    return result
  }

  async validate(workspaceId?: string): Promise<TaskValidation | undefined> {
    const { workspace } = await this.context(workspaceId)
    if (!(await this.runtime.supports(workspace, MIN_MISE_VERSION_FOR_TASKS_VALIDATE))) return undefined
    try {
      const result = await this.runtime.execMise(workspace, ['tasks', 'validate', '--json'], { allowFailure: true })
      const text = result.stdout.trim()
      if (!text) return undefined
      return JSON.parse(text) as TaskValidation
    } catch (error) {
      this.runtime.log('warn', `tasks validate failed: ${String(error)}`)
      return undefined
    }
  }

  async info(workspaceId: string | undefined, name: string): Promise<{ info: TaskInfo | null; cache?: TaskCacheInfo | null; template?: TaskTemplateInfo | null; error?: string }> {
    const { workspace } = await this.context(workspaceId)
    try {
      let info: TaskInfo
      try {
        const stdout = await this.runtime.execMiseText(workspace, ['tasks', 'info', '--json', name])
        info = parseTaskInfoJson(stdout)
      } catch {
        const text = await this.runtime.execMiseText(workspace, ['tasks', 'info', name])
        info = parseTaskInfoFallback(text)
      }
      const docs = await loadTaskConfigDocs(this.runtime, workspace)
      const tasks = await this.runtime.execMiseJson<MiseTask[]>(workspace, await this.buildTasksArgs(workspace, true)).catch(() => [] as MiseTask[])
      const task = tasks.find((candidate) => candidate.name === name || candidate.aliases?.includes(name))
      let template: TaskTemplateInfo | null = null
      let cache: TaskCacheInfo | null = null
      if (task) {
        const { record } = taskRecordFor(task, docs)
        const extendsName = typeof record?.extends === 'string' ? record.extends : undefined
        if (extendsName) template = collectTemplates(docs).find((entry) => entry.name === extendsName) ?? null
      }
      try {
        const cacheInfo = await this.cacheEntries(workspace)
        cache = cacheInfo.find((entry) => entry.task === name) ?? null
      } catch {
        cache = null
      }
      return { info, cache, template }
    } catch (error) {
      return { info: null, error: error instanceof Error ? error.message : String(error) }
    }
  }

  buildRunArgs(input: { name: string; args?: string[]; runFlags?: string[]; watch?: boolean; cache?: 'default' | 'off' | 'force' }): string[] {
    const args = input.args?.filter((arg) => arg !== undefined && arg !== '') ?? []
    if (input.watch) return ['watch', input.name, ...args]
    const flags = [...(input.runFlags ?? [])]
    if (input.cache === 'off') flags.push('--task-cache', 'off')
    if (input.cache === 'force') flags.push('--force')
    return ['run', ...flags, input.name, ...args]
  }

  async cacheEntries(workspace: Awaited<ReturnType<RuntimeState['resolveWorkspace']>>): Promise<TaskCacheInfo[]> {
    if (!workspace || !(await this.runtime.supports(workspace, MIN_MISE_VERSION_FOR_TASK_CACHE))) return []
    try {
      const text = await this.runtime.execMiseText(workspace, ['cache', 'task', '*', '--json'])
      return text ? (JSON.parse(text) as TaskCacheInfo[]) : []
    } catch {
      return []
    }
  }

  async cache(workspaceId?: string): Promise<TaskCacheInfo[]> {
    const { workspace } = await this.context(workspaceId)
    return this.cacheEntries(workspace)
  }

  async explainCache(workspaceId: string | undefined, name: string): Promise<{ output: string; cacheKey?: string; error?: string }> {
    const { workspace } = await this.context(workspaceId)
    try {
      const result = await this.runtime.execMise(workspace, ['run', '--dry-run', '--task-cache-explain-json', name], { allowFailure: true })
      const text = [result.stdout, result.stderr].filter(Boolean).join('\n').trim()
      let cacheKey: string | undefined
      for (const line of result.stdout.split(/\r?\n/)) {
        if (!line.trim().startsWith('{')) continue
        try {
          const parsed = JSON.parse(line) as { task?: string; cache_key?: string }
          if (parsed.task === name && parsed.cache_key) cacheKey = parsed.cache_key
        } catch {
          // not JSON
        }
      }
      if (!text) {
        const fallback = await this.runtime.execMise(workspace, ['run', '--dry-run', '--task-cache-explain', name], { allowFailure: true })
        return { output: [fallback.stdout, fallback.stderr].filter(Boolean).join('\n').trim(), cacheKey }
      }
      return { output: text, cacheKey }
    } catch (error) {
      return { output: '', error: error instanceof Error ? error.message : String(error) }
    }
  }

  async graph(workspaceId: string | undefined, includeHidden: boolean): Promise<{ projects: MiseProject[]; tasks: Array<{ name: string; aliases: string[]; source: string; description: string; depends: string[]; dependsPost: string[]; waitFor: string[]; projectLabel: string; hidden: boolean; resolvedDepends: string[] }>; available: boolean }> {
    const { workspace, root } = await this.context(workspaceId)
    const list = await this.list(workspaceId, { includeHidden, includeTemplates: false })
    const projects: MiseProject[] = []
    try {
      const result = await this.runtime.execMiseJson<{ projects?: MiseProject[] }>(workspace, ['tasks', 'graph', '--json'])
      projects.push(...(result?.projects ?? []))
    } catch {
      // older mise: only the task graph is available
    }
    const graphTasks = list.tasks.map((task) => {
      const deps = getDependsEntries(task)
      const configRoot = getTaskConfigRoot(task)
      const resolvedDepends = deps.flatMap((dep) =>
        dep.kind === 'depends' ? resolveTaskReferences(dep.name, list.tasks, configRoot) : []
      )
      return {
        name: task.name,
        aliases: task.aliases ?? [],
        source: task.source,
        description: task.description,
        depends: deps.filter((dep) => dep.kind === 'depends').map((dep) => dep.name),
        dependsPost: deps.filter((dep) => dep.kind === 'depends_post').map((dep) => dep.name),
        waitFor: deps.filter((dep) => dep.kind === 'wait_for').map((dep) => dep.name),
        projectLabel: getTaskProjectLabel(task, root),
        hidden: task.hide === true,
        resolvedDepends: [...new Set(resolvedDepends)],
      }
    })
    return { projects, tasks: graphTasks, available: true }
  }

  async affected(workspaceId: string | undefined, base?: string): Promise<{ selection?: MiseAffectedSelection; choices: AffectedTaskChoice[]; error?: string; supported: boolean }> {
    const { workspace } = await this.context(workspaceId)
    if (!(await this.runtime.supports(workspace, MIN_MISE_VERSION_FOR_AFFECTED_TASKS))) {
      return { choices: [], supported: false, error: 'Requires mise 2026.10.6 or later' }
    }
    try {
      const effectiveBase = base ?? this.runtime.settings.string('affectedBase')
      const raw = await this.runtime.execMiseJson<unknown>(workspace, ['run', ...buildAffectedRunFlags(effectiveBase), '--affected-json', '*'], { cache: false })
      const selection = normalizeAffectedSelection(raw)
      return { selection, choices: getAffectedTaskChoices(selection), supported: true }
    } catch (error) {
      return {
        choices: [],
        supported: true,
        error: error instanceof Error ? cleanErrorOutput(error.message) : String(error),
      }
    }
  }

  async templateRefs(workspaceId: string | undefined, name: string): Promise<{ template?: TaskTemplateInfo; references: TaskTemplateRef[] }> {
    const { workspace } = await this.context(workspaceId)
    const docs = await loadTaskConfigDocs(this.runtime, workspace)
    const template = collectTemplates(docs).find((entry) => entry.name === name)
    const references: TaskTemplateRef[] = []
    for (const doc of docs) {
      for (const [taskName, record] of Object.entries(doc.tasks)) {
        if (record.extends === name) references.push({ task: taskName, source: doc.path })
      }
    }
    return { template, references }
  }

  async createTomlTask(workspaceId: string | undefined, input: { name: string; description?: string; run?: string; depends?: string[]; usage?: string; hide?: boolean; file?: string }): Promise<{ path: string; message: string }> {
    const { workspace, root } = await this.context(workspaceId)
    const name = input.name.trim()
    if (!name) throw new Error('Task name is required')
    const file = input.file ? path.resolve(root, input.file) : path.join(root, 'mise.toml')
    const relative = displayPath(file, root)
    const existing = (await exists(file)) ? await readText(file) : ''
    if (existing.trim()) {
      try {
        const parsed = parseToml(existing)
        if (isTomlTable(parsed.tasks) && Object.prototype.hasOwnProperty.call(parsed.tasks, name)) {
          throw new Error(`Task "${name}" already exists in ${relative}`)
        }
      } catch (error) {
        if (error instanceof Error && error.message.includes('already exists')) throw error
        // An unparsable file is left alone; the user may be mid-edit.
        throw new Error(`Cannot add a task: ${relative} does not parse`)
      }
    }
    const lines: string[] = []
    lines.push('')
    lines.push(`[tasks.${tomlKey(name)}]`)
    if (input.description?.trim()) lines.push(`description = ${JSON.stringify(input.description.trim())}`)
    if (input.depends?.length) lines.push(`depends = [${input.depends.map((dep) => JSON.stringify(dep)).join(', ')}]`)
    if (input.usage?.trim()) {
      const usage = input.usage.trim()
      lines.push(usage.includes("'''") ? `usage = ${JSON.stringify(usage)}` : `usage = '''\n${usage}\n'''`)
    }
    const run = input.run?.trim() || 'echo "running..."'
    if (run.includes("'''") || run.includes('\n') === false) lines.push(`run = ${JSON.stringify(run)}`)
    else lines.push(`run = '''\n${run}\n'''`)
    if (input.hide) lines.push('hide = true')
    lines.push('')
    const prefix = existing.trim() ? (existing.endsWith('\n') ? '\n' : '\n\n') : ''
    await writeText(file, `${existing}${prefix}${lines.slice(1).join('\n')}`)
    this.runtime.invalidate()
    return { path: file, message: `Created task "${name}" in ${relative}` }
  }

  async createFileTask(workspaceId: string | undefined, input: { name: string; description?: string; run?: string; usage?: string; shebang?: string; dir?: string }): Promise<{ path: string; message: string }> {
    const { workspace, root } = await this.context(workspaceId)
    const name = input.name.trim()
    if (!name) throw new Error('Task name is required')
    const segments = name.split('/').filter(Boolean)
    if (segments.some((segment) => segment === '.' || segment === '..' || segment.includes('\\') || /[<>:"|?*]/.test(segment))) {
      throw new Error('Invalid task name')
    }
    const taskDir = input.dir ? path.resolve(root, input.dir) : path.join(root, 'mise-tasks')
    const file = path.join(taskDir, ...segments)
    if (await exists(file)) throw new Error(`File task already exists: ${displayPath(file, root)}`)
    const shebang = input.shebang?.trim() || '#!/usr/bin/env bash'
    const lines: string[] = [shebang.startsWith('#!') ? shebang : `#!${shebang}`]
    if (input.description?.trim()) lines.push(`#MISE description=${JSON.stringify(input.description.trim())}`)
    if (input.usage?.trim()) {
      for (const usageLine of input.usage.trim().split(/\r?\n/)) lines.push(`#USAGE ${usageLine}`)
    }
    lines.push('')
    lines.push(input.run?.trim() || 'echo "running..."')
    lines.push('')
    await writeText(file, `${lines.join('\n')}\n`)
    if (process.platform !== 'win32') {
      try {
        await chmod(file, 0o755)
      } catch {
        // best effort
      }
    }
    this.runtime.invalidate()
    return { path: file, message: `Created file task ${displayPath(file, root)}` }
  }
}

function parseTaskInfoFallback(output: string): TaskInfo {
  const lines = output.split(/\r?\n/)
  let name = ''
  let description: string | undefined
  let source = ''
  const runLines: string[] = []
  let collectingRun = false
  let usageLines: string[] = []
  let collectingUsage = false
  for (const raw of lines) {
    const line = raw.trim()
    if (line.startsWith('Task:')) name = line.slice(5).trim()
    else if (line.startsWith('Description:')) description = line.slice(12).trim()
    else if (line.startsWith('Source:')) source = line.slice(7).trim()
    else if (line.startsWith('Run:')) {
      collectingRun = true
      collectingUsage = false
    } else if (line.startsWith('Usage Spec:')) {
      collectingRun = false
      collectingUsage = true
    } else if (collectingRun) runLines.push(line)
    else if (collectingUsage) usageLines.push(line)
  }
  return {
    name,
    description,
    source,
    run: runLines.join('\n').trim(),
    usageSpec: parseUsageSpecText(usageLines.join('\n')),
  }
}
