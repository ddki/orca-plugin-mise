import { assert, test } from 'orca/testing'
import { discoverMiseEnvironment, parseRegistryMiseDirectories } from './process'

test('discoverMiseEnvironment keeps XDG and MISE variables from the worker environment', async () => {
  const key = 'MISE_TEST_DISCOVERY_VAR'
  const previous = process.env[key]
  process.env[key] = '1'
  try {
    const env = await discoverMiseEnvironment()
    assert.equal(env[key], '1')
  } finally {
    if (previous === undefined) delete process.env[key]
    else process.env[key] = previous
  }
})

test('registry directory recovery only reads safe path variables, never tokens', () => {
  const output = [
    '',
    'HKEY_CURRENT_USER\\Environment',
    '    XDG_DATA_HOME    REG_SZ    E:\\data',
    '    MISE_CONFIG_DIR    REG_SZ    %XDG_DATA_HOME%\\mise\\config',
    '    MISE_GITHUB_TOKEN    REG_SZ    secret-token',
    '    MISE_HTTP_TIMEOUT    REG_SZ    30',
    '    PATH    REG_EXPAND_SZ    C:\\bin',
    '',
  ].join('\r\n')
  const env = parseRegistryMiseDirectories(output, {})
  assert.equal(env.XDG_DATA_HOME, 'E:\\data')
  assert.equal(env.MISE_CONFIG_DIR, 'E:\\data\\mise\\config')
  assert.equal(env.MISE_GITHUB_TOKEN, undefined)
  assert.equal(env.MISE_HTTP_TIMEOUT, undefined)
  assert.equal(env.PATH, undefined)
})
