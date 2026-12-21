import { assert, test } from 'orca/testing'
import { DEFAULT_SETTINGS, PluginSettings } from './settings'

test('automaticallyTrustMiseConfigFiles defaults to false', () => {
  assert.equal(DEFAULT_SETTINGS.automaticallyTrustMiseConfigFiles, false)
  assert.equal(new PluginSettings().boolean('automaticallyTrustMiseConfigFiles'), false)
})

test('recoverMiseDirectories defaults to true', () => {
  assert.equal(DEFAULT_SETTINGS.recoverMiseDirectories, true)
  assert.equal(new PluginSettings().boolean('recoverMiseDirectories'), true)
})
