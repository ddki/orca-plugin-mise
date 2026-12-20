import { assert, test } from 'orca/testing'
import { detectUpdateMethod, MISE_UPDATE_DOCS } from './update'

test('uses mise self-update when the binary can update itself', () => {
  const info = detectUpdateMethod('/usr/local/bin/mise', true, 'linux')
  assert.equal(info.selfUpdateAvailable, true)
  assert.equal(info.manager, 'self')
  assert.deepEqual(info.command, ['self-update', '-y'])
  assert.equal(info.label, 'Update mise')
  assert.equal(info.helpUrl, MISE_UPDATE_DOCS)
})

test('uses winget for a WinGet installation that cannot self-update', () => {
  const binary = 'C:\\Users\\me\\AppData\\Local\\Microsoft\\WinGet\\Packages\\jdx.mise_Microsoft.Winget.Source_8wekyb3d8bbwe\\mise\\bin\\mise.exe'
  const info = detectUpdateMethod(binary, false, 'win32')
  assert.equal(info.selfUpdateAvailable, false)
  assert.equal(info.manager, 'winget')
  assert.equal(info.packageId, 'jdx.mise')
  assert.deepEqual(info.command, ['winget', 'upgrade', 'jdx.mise'])
  assert.equal(info.label, 'Update with winget')
})

test('uses the package manager command for Homebrew, Scoop and Chocolatey', () => {
  const brew = detectUpdateMethod('/opt/homebrew/Cellar/mise/2026.10.21/bin/mise', false, 'darwin')
  assert.equal(brew.manager, 'homebrew')
  assert.deepEqual(brew.command, ['brew', 'upgrade', 'mise'])
  assert.equal(brew.label, 'Update with Homebrew')

  const scoop = detectUpdateMethod('C:\\Users\\me\\scoop\\apps\\mise\\current\\mise.exe', false, 'win32')
  assert.equal(scoop.manager, 'scoop')
  assert.deepEqual(scoop.command, ['scoop', 'update', 'mise'])

  const choco = detectUpdateMethod('C:\\ProgramData\\chocolatey\\bin\\mise.exe', false, 'win32')
  assert.equal(choco.manager, 'chocolatey')
  assert.deepEqual(choco.command, ['choco', 'upgrade', 'mise', '-y'])
})

test('points at the update documentation when the package manager is unknown', () => {
  const info = detectUpdateMethod('/usr/bin/mise', false, 'linux')
  assert.equal(info.selfUpdateAvailable, false)
  assert.equal(info.manager, 'unknown')
  assert.equal(info.command, undefined)
  assert.equal(info.label, 'How to update mise')
  assert.equal(info.helpUrl, MISE_UPDATE_DOCS)
})
