import { assert, test } from 'orca/testing'
import { findEnvVarLine } from './env'

test('finds environment variable definitions in TOML and env files', () => {
  assert.equal(findEnvVarLine('[env]\nFOO = "bar"\nBAZ = "qux"\n', 'BAZ'), 3)
  assert.equal(findEnvVarLine('[env]\n  "API_URL" = "https://example.com"\n', 'API_URL'), 2)
  assert.equal(findEnvVarLine('A=1\nexport B=2\n', 'B'), 2)
  assert.equal(findEnvVarLine('env = { FOO = "bar" }\n', 'FOO'), 1)
  assert.equal(findEnvVarLine('OTHER_FOO = "bar"\n', 'FOO'), undefined)
  assert.equal(findEnvVarLine('FOO = "bar"\n', 'FOO_BAR'), undefined)
})
