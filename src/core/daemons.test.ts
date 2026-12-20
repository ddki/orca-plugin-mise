import { assert, test } from 'orca/testing'
import {
  declaredGroups,
  groupDaemons,
  isResettableDataDir,
  mergeDaemons,
  mergeGroups,
  newlyFailedDaemons,
  parsePitchforkVersion,
  summarizeDaemons,
} from './daemons'
import type { DaemonView } from './types'

test('merges mise, pitchfork and provider daemons with supervisor state', () => {
  const merged = mergeDaemons(
    [
      { id: 'shop/api', name: 'api', status: 'stopped', root: '/repo', source: '/repo/mise.toml', port: 3000, proxy: 'http' },
    ],
    [{ id: 'shop/worker' }],
    [
      { id: 'shop/api', namespace: 'shop', name: 'api', status: 'running', pid: 42, active_port: 3010, url: 'http://localhost:3010' },
      { id: 'global/db', namespace: 'global', name: 'db', status: 'running' },
    ]
  )
  assert.equal(merged[0]?.name, 'api')
  assert.equal(merged[0]?.status, 'running')
  assert.equal(merged[0]?.port, 3010)
  assert.equal(merged[0]?.url, 'http://localhost:3010')
  assert.equal(merged.find((daemon) => daemon.name === 'worker')?.status, 'available')
  assert.equal(merged.find((daemon) => daemon.name === 'db')?.namespace, 'global')
})

test('merges groups, expands nested groups and handles auto session entries', () => {
  const miseGroups = mergeGroups([
    ...declaredGroups({ daemon_groups: { web: ['api', 'worker'], all: ['web', 'db'] } }, 'mise', '/repo/mise.toml'),
    ...declaredGroups({ daemon_groups: { web: ['admin'] } }, 'mise', '/repo/sub/mise.toml'),
  ])
  const web = miseGroups.find((group) => group.name === 'web')
  assert.deepEqual(web?.members, ['api', 'worker', 'admin'])
  const daemons: DaemonView[] = [
    { id: 'shop/api', name: 'api', namespace: 'shop', kind: 'mise', status: 'stopped', disabled: false },
    { id: 'shop/worker', name: 'worker', namespace: 'shop', kind: 'mise', status: 'stopped', disabled: false },
    { id: 'shop/admin', name: 'admin', namespace: 'shop', kind: 'mise', status: 'stopped', disabled: false },
  ]
  const all = miseGroups.find((group) => group.name === 'all')
  assert.deepEqual(groupDaemons(all!, miseGroups, daemons).map((daemon) => daemon.name).sort(), ['admin', 'api', 'worker'])
})

test('reports failures and summaries', () => {
  const daemons: DaemonView[] = [
    { id: 'a', name: 'a', namespace: 'p', kind: 'mise', status: 'running', disabled: false },
    { id: 'b', name: 'b', namespace: 'p', kind: 'mise', status: 'errored', disabled: false },
  ]
  assert.deepEqual(summarizeDaemons(daemons), { running: 1, failed: 1, text: '1 running · 1 failed' })
  const failed = newlyFailedDaemons(new Map([['b', 'running']]), daemons)
  assert.deepEqual(failed.map((daemon) => daemon.id), ['b'])
})

test('checks pitchfork versions and resettable data directories', () => {
  assert.deepEqual(parsePitchforkVersion('pitchfork 2.31.0'), [2, 31, 0])
  assert.equal(isResettableDataDir('/home/me/.local/share/mise/daemons/postgres', ['/home/me', '/repo']), true)
  assert.equal(isResettableDataDir('/home/me', ['/home/me']), false)
  assert.equal(isResettableDataDir('/repo', ['/repo']), false)
  assert.equal(isResettableDataDir('/repo/data/postgres', ['/repo']), true)
  assert.equal(isResettableDataDir('relative/data', ['/repo']), false)
})
