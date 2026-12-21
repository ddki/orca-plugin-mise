import { assert, test } from 'orca/testing'
import { DEFAULT_SETTINGS, PluginSettings, miseDirectoryEnv } from './settings'

test('automaticallyTrustMiseConfigFiles defaults to false', () => {
  assert.equal(DEFAULT_SETTINGS.automaticallyTrustMiseConfigFiles, false)
  assert.equal(new PluginSettings().boolean('automaticallyTrustMiseConfigFiles'), false)
})

test('mise directory settings default to empty and map to MISE_* env vars', () => {
  assert.equal(DEFAULT_SETTINGS.miseDataDir, '')
  assert.equal(DEFAULT_SETTINGS.miseConfigDir, '')
  assert.deepEqual(miseDirectoryEnv(new PluginSettings()), {})
  const custom = {
    string: (key: string) => (key === 'miseDataDir' ? ' E:\\data\\mise ' : key === 'miseStateDir' ? 'E:\\state\\mise' : ''),
  } as unknown as Pick<PluginSettings, 'string'>
  assert.deepEqual(miseDirectoryEnv(custom), {
    MISE_DATA_DIR: 'E:\\data\\mise',
    MISE_STATE_DIR: 'E:\\state\\mise',
  })
})
