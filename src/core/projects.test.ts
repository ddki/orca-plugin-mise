import { assert, test } from 'orca/testing'
import { buildProjectsData, configsFromLsAllSources, formatToolVersion, parseToolVersionsContent } from './projects'

test('parses .tool-versions and formats tool declarations', () => {
  assert.deepEqual(parseToolVersionsContent('# comment\nnodejs 20.11.0 18.0.0\npython 3.12.0 # trailing\n'), {
    nodejs: '20.11.0 18.0.0',
    python: '3.12.0',
  })
  assert.equal(formatToolVersion('20'), '20')
  assert.equal(formatToolVersion(['20', '22']), '20, 22')
  assert.equal(formatToolVersion({ version: '3.12', venv: '.venv' }), '3.12')
})

test('groups config files into projects and flags overrides of global tools', () => {
  const configs = configsFromLsAllSources({
    node: [{ version: '22.1.0', installed: true, sources: [{ type: 'mise.toml', path: '/home/me/.config/mise/config.toml', requested_version: '22' }, { type: 'mise.toml', path: '/repo/mise.toml', requested_version: '24' }] }],
    python: [{ version: '3.12.0', installed: true, sources: [{ type: 'mise.toml', path: '/repo/projects/api/mise.toml', requested_version: '3.12' }] }],
  })
  const data = buildProjectsData(configs, { homeDir: '/home/me' })
  assert.equal(data.configFiles.length, 3)
  assert.equal(data.configFiles.find((file) => file.path.includes('.config'))?.global, true)
  const repo = data.projects.find((project) => project.rootDir === '/repo')
  assert.equal(repo?.tools.find((tool) => tool.name === 'node')?.globalVersion, '22')
  assert.equal(repo?.tools.find((tool) => tool.name === 'node')?.overridesGlobal, true)
  assert.equal(repo?.tools.find((tool) => tool.name === 'node')?.resolvedVersion, '22.1.0')
  assert.equal(data.projects.find((project) => project.rootDir === '/repo/projects/api')?.tools[0]?.name, 'python')
})

test('groups idiomatic and mise config files of the same project together', () => {
  const data = buildProjectsData(
    [
      { path: '/repo/.nvmrc', tools: { node: '22' } },
      { path: '/repo/mise.toml', tools: { node: '24', python: '3.12' } },
      { path: '/repo/mise.local.toml', tools: { python: '3.13' } },
    ],
    { homeDir: '/home/me' }
  )
  const project = data.projects[0]
  assert.equal(project?.rootDir, '/repo')
  assert.equal(project?.configs.length, 3)
  assert.equal(project?.hasMiseConfig, true)
  assert.equal(project?.tools.find((tool) => tool.name === 'node')?.version, '24')
  assert.equal(project?.tools.find((tool) => tool.name === 'python')?.version, '3.13')
})
