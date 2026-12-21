import { assert, test } from 'orca/testing'
import { discoverMiseEnvironment } from './process'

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
