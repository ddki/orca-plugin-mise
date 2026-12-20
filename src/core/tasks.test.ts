import { assert, test } from 'orca/testing'
import {
  buildAffectedRunFlags,
  formatBytes,
  formatCacheSummary,
  formatDuration,
  getAffectedTaskChoices,
  getLocalTaskName,
  getTaskNameParts,
  normalizeAffectedSelection,
  parseTaskInfoJson,
  parseUsageSpecText,
  renderDepsArray,
  resolveTaskReferences,
} from './tasks'
import type { MiseAffectedSelection, MiseTask } from './types'

const tasks: MiseTask[] = [
  { name: 'build', aliases: ['compile'], source: '/repo/mise.toml', description: 'Build' },
  { name: 'lint', source: '/repo/mise.toml', description: 'Lint' },
  { name: '//projects/frontend:test', aliases: ['node:frontend#test'], source: '/repo/projects/frontend/mise.toml', description: 'Frontend test' },
]

test('parses monorepo task names and local names', () => {
  assert.deepEqual(getTaskNameParts('build'), { configRoot: null, localName: 'build' })
  assert.deepEqual(getTaskNameParts('//projects/frontend:build:all'), { configRoot: 'projects/frontend', localName: 'build:all' })
  assert.equal(getLocalTaskName('//:docs:build'), 'docs:build')
})

test('resolves task dependency patterns including monorepo wildcards', () => {
  assert.deepEqual(resolveTaskReferences('build', tasks), ['build'])
  assert.deepEqual(resolveTaskReferences('compile', tasks), ['build'])
  assert.deepEqual(resolveTaskReferences('//projects/*:test', tasks), ['//projects/frontend:test'])
  assert.deepEqual(resolveTaskReferences('*', tasks, 'projects/frontend'), ['//projects/frontend:test'])
  assert.deepEqual(resolveTaskReferences('^build', tasks), [])
})

test('renders dependency arrays', () => {
  assert.equal(renderDepsArray(['a', ['b', '--flag'], { task: 'c', optional: true }]), 'a, b --flag, c (optional)')
})

test('parses usage spec JSON from mise tasks info', () => {
  const info = parseTaskInfoJson(
    JSON.stringify({
      name: 'deploy',
      description: 'Deploy the app',
      source: '/repo/mise.toml',
      run: ['echo one', 'echo two'],
      usage_spec: {
        name: 'deploy',
        bin: 'deploy',
        cmd: {
          args: [
            { name: 'environment', required: true, help: 'Target environment', choices: { choices: ['dev', 'prod'] } },
            { name: 'hidden', hide: true },
          ],
          flags: [
            { name: 'verbose', short: ['v'], long: ['verbose'], help: 'Verbose output' },
            { name: 'file', short: ['f'], long: ['file'], arg: { name: 'path', default: 'out.txt' } },
            { name: 'dry-run', long: ['dry-run'], default: false },
          ],
        },
      },
    })
  )
  assert.equal(info.name, 'deploy')
  assert.equal(info.run, 'echo one\necho two')
  assert.deepEqual(info.usageSpec.args, [
    { name: 'environment', required: true, help: 'Target environment', default: undefined, choices: ['dev', 'prod'], var: undefined },
  ])
  assert.deepEqual(info.usageSpec.flags.map((flag) => flag.name), ['--verbose', '--file', '--dry-run'])
  assert.equal(info.usageSpec.flags[1]?.arg, 'path')
  assert.equal(info.usageSpec.flags[1]?.default, 'out.txt')
})

test('parses usage spec text from file task headers', () => {
  const spec = parseUsageSpecText(`
    arg "<file>" help="File to process" default="input.txt"
    flag "-v --verbose" help="Verbose output"
    flag "-o --output <path>" help="Output file" default="out.txt"
  `)
  assert.equal(spec.args[0]?.name, 'file')
  assert.equal(spec.args[0]?.required, true)
  assert.equal(spec.args[0]?.default, 'input.txt')
  assert.equal(spec.flags[0]?.name, '--verbose')
  assert.equal(spec.flags[1]?.arg, 'path')
})

test('builds affected task choices and cache formatting', () => {
  const selection: MiseAffectedSelection = {
    base: 'origin/main',
    head: 'HEAD',
    projects: [
      { id: 'cargo:a', root: 'crates/a', reasons: [] },
      { id: 'node:web', root: 'web', reasons: [] },
    ],
    tasks: [
      { name: '//crates/a:test', projects: ['cargo:a'] },
      { name: '//web:test', projects: ['node:web'] },
      { name: 'node:web#build', projects: ['node:web'] },
    ],
  }
  assert.deepEqual(getAffectedTaskChoices(selection), [
    { name: 'test', projectRoots: ['crates/a', 'web'] },
    { name: 'build', projectRoots: ['web'] },
  ])
  assert.deepEqual(buildAffectedRunFlags('origin/main'), ['--affected', '--affected-base', 'origin/main'])
  assert.deepEqual(buildAffectedRunFlags(' '), ['--affected'])
  assert.equal(formatBytes(1536), '1.5 KB')
  assert.equal(formatDuration(1_500_000_000), '1.5s')
  assert.equal(formatCacheSummary([]), 'no entries')
  assert.equal(formatCacheSummary([{ key: 'k', current: true, size_bytes: 2048, restored_bytes: 1, execution_duration_ns: 1, last_accessed: 1, outputs: [] }]), '1 entry · 2 KB')
})

test('tolerates partial or older-mise affected selections', () => {
  assert.deepEqual(normalizeAffectedSelection(undefined), { base: '', head: '', projects: [], tasks: [] })
  assert.deepEqual(
    getAffectedTaskChoices({ base: 'HEAD~1', head: 'HEAD', projects: [], tasks: undefined as never }),
    []
  )
  const normalized = normalizeAffectedSelection({
    base: 'HEAD~1',
    head: 'HEAD',
    tasks: [{ name: '//app:build', projects: undefined }, '//app:test', null],
  })
  assert.deepEqual(normalized.projects, [])
  assert.deepEqual(normalized.tasks, [
    { name: '//app:build', projects: [] },
    { name: '//app:test', projects: [] },
  ])
  assert.deepEqual(getAffectedTaskChoices(normalized), [
    { name: 'build', projectRoots: [] },
    { name: 'test', projectRoots: [] },
  ])
  assert.deepEqual(
    getAffectedTaskChoices({
      base: '',
      head: '',
      projects: undefined as never,
      tasks: [{ name: '//:lint', projects: ['root'] }],
    }),
    [{ name: 'lint', projectRoots: ['root'] }]
  )
})
