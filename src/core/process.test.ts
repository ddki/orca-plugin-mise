import { assert, test } from 'orca/testing'
import { discoverMiseEnvironment, runProcess } from './process'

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

test('runProcess streams stdout and stderr chunks to onOutput', async () => {
  const chunks: Array<{ chunk: string; stream: string }> = []
  const result = await runProcess(process.execPath, ['-e', 'console.log("hello"); console.error("warn")'], {
    onOutput: (chunk, stream) => chunks.push({ chunk, stream }),
  })
  assert.equal(result.code, 0)
  assert.ok(chunks.some((entry) => entry.stream === 'stdout' && entry.chunk.includes('hello')))
  assert.ok(chunks.some((entry) => entry.stream === 'stderr' && entry.chunk.includes('warn')))
})
