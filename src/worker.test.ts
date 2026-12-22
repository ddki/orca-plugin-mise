import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

async function removeDirWithRetry(dir: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      await rm(dir, { recursive: true, force: true })
      return
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
}

async function makeWorkspace(): Promise<{ dir: string; host: ReturnType<typeof mockHost> }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'orca-mise-worker-'))
  await writeFile(path.join(dir, 'mise.toml'), '[env]\nFOO = "bar"\n\n[tasks.greet]\ndescription = "Greet"\nrun = "echo hello"\n', 'utf8')
  const host = mockHost({
    settings: {
      enable: true,
      binPath: 'mise',
      checkForNewMiseVersion: false,
      showNotificationIfMissingTools: false,
      commandTTLCacheSeconds: 0,
      updateEnvAutomatically: true,
      updateEnvAutomaticallyIncludePath: true,
    },
    results: {
      'workspace.readContext': { workspaceId: 'ws-1', branch: 'main', displayName: 'fixture', terminals: [] },
      'workspace.list': {
        workspaces: [
          { id: 'ws-1', kind: 'folder', name: 'fixture', path: dir, branch: 'main', hostId: null },
        ],
        truncated: false,
      },
      'terminal.create': { terminalId: 'term-1' },
      'terminal.focus': { focused: true },
      'editor.open': { opened: true },
    },
  })
  return { dir, host }
}

test('worker reads real mise data, creates tasks and env variables, and opens terminals', async () => {
  const { dir, host } = await makeWorkspace()
  const worker = await mountWorker(main, { host })
  try {
    const dashboard = await worker.request('mise.dashboard', {})
    assert.equal(dashboard.workspace?.id, 'ws-1')
    assert.equal(dashboard.enabled, true)
    assert.equal(dashboard.summaryPending, true)
    const hasMise = dashboard.mise.found
    if (!hasMise) {
      // mise is not installed on this machine: the dashboard still explains that clearly.
      assert.ok(dashboard.message)
      return
    }
    assert.equal(dashboard.mise.needsApproval, false)
    assert.ok(Array.isArray(dashboard.problems.untrustedConfigs))
    const trusted = await worker.request('mise.workspace.trust', {})
    assert.ok(trusted.trusted.some((file: string) => file.endsWith('mise.toml')))
    const counts = await worker.request('mise.dashboard.counts', {})
    assert.ok(counts.counts.tools >= 0)
    assert.ok(counts.counts.env >= 0)
    const tools = await worker.request('mise.tools.list', { all: false, includeMonorepo: false })
    assert.ok(Array.isArray(tools.tools))
    const envs = await worker.request('mise.env.list', { includeMonorepo: false })
    assert.equal(envs.envs.find((entry) => entry.name === 'FOO')?.value, 'bar')

    const created = await worker.request('mise.tasks.createToml', { name: 'ship', description: 'Ship it', run: 'echo shipping', depends: ['greet'] })
    assert.ok(created.path.endsWith('mise.toml'))
    assert.match(created.message, /ship/)
    const tasks = await worker.request('mise.tasks.list', { includeHidden: true, includeValidation: false })
    assert.ok(tasks.tasks.some((task) => task.name === 'ship' && task.description === 'Ship it'))
    assert.ok(tasks.tasks.some((task) => task.name === 'greet'))
    const info = await worker.request('mise.tasks.info', { name: 'ship' })
    assert.equal(info.info?.name, 'ship')
    assert.match(info.info?.run ?? '', /echo shipping/)

    const run = await worker.request('mise.tasks.run', { name: 'ship', args: ['one two'] })
    assert.match(run.command, /run ship/)
    assert.equal(run.terminalId, 'term-1')
    assert.ok(host.callsOf('terminal.create').length > 0)

    const fileTask = await worker.request('mise.tasks.createFile', { name: 'build', description: 'Build', run: 'echo build' })
    assert.ok(fileTask.path.endsWith(path.join('mise-tasks', 'build')))
    const tasksAfter = await worker.request('mise.tasks.list', { includeHidden: true, includeValidation: false })
    assert.ok(tasksAfter.tasks.some((task) => task.name === 'build'))

    const setEnv = await worker.request('mise.env.set', { name: 'NEW_VAR', value: '1' })
    assert.match(setEnv.command, /set --file/)
    assert.match(setEnv.command, /NEW_VAR=1/)

    const graph = await worker.request('mise.tasks.graph', { includeHidden: true })
    assert.ok(graph.tasks.some((task) => task.name === 'ship' && task.depends.includes('greet')))

    const registry = await worker.request('mise.tools.registry', { query: 'jq', limit: 5 })
    assert.ok(registry.entries.length <= 5)

    const startedJob = await worker.request('mise.tools.jobStart', { action: 'doctor' })
    assert.equal(startedJob.job.status, 'running')
    let job = startedJob.job
    for (let attempt = 0; attempt < 50 && job.status === 'running'; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 100))
      const jobs = await worker.request('mise.tools.jobs', {})
      job = jobs.jobs.find((entry) => entry.id === startedJob.job.id) ?? job
    }
    assert.notEqual(job.status, 'running')
    assert.ok(job.output.length > 0 || Boolean(job.message))

    const approval = await worker.request('mise.binary.approve', { approve: true })
    assert.equal(approval.ok, true)
    const logs = await worker.request('mise.logs', {})
    assert.ok(Array.isArray(logs.logs))
    const opened = await worker.request('mise.open', { path: path.join(dir, 'mise.toml') })
    assert.equal(opened.opened, true)
    assert.ok(host.callsOf('editor.open').some((call) => JSON.stringify(call).includes('mise.toml')))
  } finally {
    await worker.deactivate()
    await removeDirWithRetry(dir)
  }
})

test('a workspace binary inside the workspace is refused until approved', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'orca-mise-binary-'))
  try {
    const binDir = path.join(dir, 'bin')
    await import('node:fs/promises').then((fs) => fs.mkdir(binDir, { recursive: true }))
    await writeFile(path.join(binDir, 'mise'), '#!/bin/sh\necho "mise 2026.10.21"\n', 'utf8')
    await writeFile(path.join(dir, 'mise.toml'), '[env]\nA = "1"\n', 'utf8')
    const host = mockHost({
      settings: {
        enable: true,
        binPath: './bin/mise',
        checkForNewMiseVersion: false,
        showNotificationIfMissingTools: false,
      },
      results: {
        'workspace.readContext': { workspaceId: 'ws-2', branch: 'main', displayName: 'binary', terminals: [] },
        'workspace.list': {
          workspaces: [{ id: 'ws-2', kind: 'folder', name: 'binary', path: dir, branch: 'main', hostId: null }],
          truncated: false,
        },
      },
    })
    const worker = await mountWorker(main, { host })
    try {
      const dashboard = await worker.request('mise.dashboard', {})
      assert.equal(dashboard.mise.workspaceBinary, true)
      assert.equal(dashboard.mise.needsApproval, true)
      const before = await worker.request('mise.tools.list', {})
      assert.deepEqual(before.tools, [])
      const approved = await worker.request('mise.binary.approve', { approve: true })
      assert.equal(approved.mise?.needsApproval, false)
      const revoked = await worker.request('mise.binary.approve', { approve: false })
      assert.equal(revoked.mise?.needsApproval, true)
    } finally {
      await worker.deactivate()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('worker translates messages according to the plugin language setting', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'orca-mise-i18n-'))
  try {
    await writeFile(path.join(dir, 'mise.toml'), '[env]\nA = "1"\n', 'utf8')
    const host = mockHost({
      settings: {
        enable: true,
        language: 'zh-CN',
        binPath: 'mise',
        checkForNewMiseVersion: false,
        showNotificationIfMissingTools: false,
      },
      results: {
        'workspace.readContext': { workspaceId: 'ws-i18n', branch: 'main', displayName: 'i18n', terminals: [] },
        'workspace.list': {
          workspaces: [{ id: 'ws-i18n', kind: 'folder', name: 'i18n', path: dir, branch: 'main', hostId: null }],
          truncated: false,
        },
      },
    })
    const worker = await mountWorker(main, { host })
    try {
      const created = await worker.request('mise.tasks.createToml', { name: 'zh-task', run: 'echo zh' })
      assert.match(created.message, /已在/)
      assert.match(created.message, /zh-task/)
      const dashboard = await worker.request('mise.dashboard', {})
      assert.equal(dashboard.workspace?.name, 'i18n')
    } finally {
      await worker.deactivate()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
