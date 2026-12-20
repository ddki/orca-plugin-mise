import { assert, test } from 'orca/testing'
import { detectUpdateMethod, MISE_UPDATE_DOCS, parseSelfUpdateInstructions } from './update'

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

test('parses packager self-update instructions from mise doctor output', () => {
  const winget = parseSelfUpdateInstructions(
    'version: 2026.12.10 windows-x64\nself_update_available: no\n\nself_update_instructions:\n  mise was installed by WinGet, update it with:\n\n    winget upgrade jdx.mise\n\nbuild_info:\n  Built: today\n'
  )
  assert.equal(winget.manager, 'WinGet')
  assert.equal(winget.commandText, 'winget upgrade jdx.mise')
  assert.match(winget.text ?? '', /installed by WinGet/)

  const apt = parseSelfUpdateInstructions(
    'self_update_available: no\nself_update_instructions:\n  To update mise from the APT repository, run:\n\n    sudo apt update && sudo apt install --only-upgrade mise\n\nshims_on_path: yes\n'
  )
  assert.equal(apt.manager, 'APT')
  assert.equal(apt.commandText, 'sudo apt update && sudo apt install --only-upgrade mise')
})

test('uses mise packager instructions for package managers we do not hardcode', () => {
  const info = detectUpdateMethod('/usr/bin/mise', false, 'linux', {
    text: 'To update mise from the APT repository, run:\n\n    sudo apt update && sudo apt install --only-upgrade mise',
    commandText: 'sudo apt update && sudo apt install --only-upgrade mise',
    manager: 'APT',
  })
  assert.equal(info.selfUpdateAvailable, false)
  assert.equal(info.manager, 'package-manager')
  assert.equal(info.command, undefined)
  assert.equal(info.commandText, 'sudo apt update && sudo apt install --only-upgrade mise')
  assert.equal(info.label, 'Update with APT')
  assert.match(info.instructions ?? '', /APT repository/)
})

test('keeps packager instructions when mise self-update is unavailable without a command', () => {
  const parsed = parseSelfUpdateInstructions('self_update_available: no\nself_update_instructions:\n  update mise the same way you installed it\n\nbuild_info:\n')
  assert.equal(parsed.commandText, undefined)
  const info = detectUpdateMethod('/usr/bin/mise', false, 'linux', parsed)
  assert.equal(info.manager, 'unknown')
  assert.equal(info.commandText, undefined)
  assert.match(info.instructions ?? '', /same way you installed it/)
})
