import { assert, test } from 'orca/testing'
import { parseToml, tableAt, tomlKey, tomlValue, valueAt } from './toml'

test('parses mise style tables, dotted keys and inline options', () => {
  const config = parseToml(`
    # leading comment
    [tools]
    node = "24.1.0"
    python = { version = "3.12", venv = ".venv" }
    "npm:prettier" = "3.3.0"
    ripgrep = { version = "14", lazy = true }

    [tasks.build]
    description = "Build it"
    depends = ["lint", "test"]
    run = '''
echo "building"
'''

    [tasks.build.env]
    NODE_ENV = "production"
    "A.B" = 'literal'

    [env]
    _.file = ".env"
    FOO = "bar"

    [daemon_groups.web]
    daemons = ["api", "worker"]

    [[items]]
    name = "one"
    [[items]]
    name = "two"
  `)
  assert.equal(valueAt(config, ['tools', 'node']), '24.1.0')
  assert.equal(valueAt(config, ['tools', 'python', 'version']), '3.12')
  assert.equal(valueAt(config, ['tools', 'ripgrep', 'lazy']), true)
  assert.equal(valueAt(config, ['tools', 'npm:prettier']), '3.3.0')
  assert.equal(valueAt(config, ['tasks', 'build', 'description']), 'Build it')
  assert.deepEqual(valueAt(config, ['tasks', 'build', 'depends']), ['lint', 'test'])
  assert.equal(valueAt(config, ['tasks', 'build', 'run']), 'echo "building"\n')
  assert.equal(valueAt(config, ['tasks', 'build', 'env', 'NODE_ENV']), 'production')
  assert.equal(valueAt(config, ['tasks', 'build', 'env', 'A.B']), 'literal')
  assert.equal(valueAt(config, ['env', '_', 'file']), '.env')
  assert.deepEqual(valueAt(config, ['daemon_groups', 'web', 'daemons']), ['api', 'worker'])
  assert.deepEqual(valueAt(config, ['items']), [{ name: 'one' }, { name: 'two' }])
  assert.equal(tableAt(config, ['tasks', 'build'])?.description, 'Build it')
})

test('parses arrays, numbers, escapes and multiline strings', () => {
  const config = parseToml(`
    numbers = [1, 2.5, 0x10, 0o10, 0b101, -3, 1_000]
    flags = [true, false]
    escaped = "line\\nnext \\"quote\\" \\u0041"
    literal = 'C:\\Users\\me'
    multiline = """
line one
line two"""
    folded = """\\
      indented \\
      continued"""
  `)
  assert.deepEqual(valueAt(config, ['numbers']), [1, 2.5, 16, 8, 5, -3, 1000])
  assert.deepEqual(valueAt(config, ['flags']), [true, false])
  assert.equal(valueAt(config, ['escaped']), 'line\nnext "quote" A')
  assert.equal(valueAt(config, ['literal']), 'C:\\Users\\me')
  assert.equal(valueAt(config, ['multiline']), 'line one\nline two')
  assert.equal(valueAt(config, ['folded']), 'indented continued')
})

test('reports malformed TOML as an error with a location', () => {
  assert.throws(() => parseToml('[tools\nnode = "1"'), /line 1/)
  assert.throws(() => parseToml('a = [1, 2'), /unterminated array/)
  assert.throws(() => parseToml('a = "unterminated'), /unterminated string/)
  assert.throws(() => parseToml('a = @'), /invalid value/)
})

test('renders keys and values back to TOML', () => {
  assert.equal(tomlKey('build'), 'build')
  assert.equal(tomlKey('my task'), '"my task"')
  assert.equal(tomlKey('a.b'), '"a.b"')
  assert.equal(tomlValue('hello "world"'), '"hello \\"world\\""')
  assert.equal(tomlValue(['a', 'b']), '["a", "b"]')
  assert.equal(tomlValue({ version: '20', lazy: true }), '{ version = "20", lazy = true }')
})
