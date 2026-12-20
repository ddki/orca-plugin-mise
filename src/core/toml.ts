// A small, dependency-free TOML 1.0 reader used for mise and pitchfork config
// files. It covers the parts of TOML those files use: tables, arrays of tables,
// dotted/quoted keys, multiline strings, arrays, inline tables and numbers.
// Invalid input throws an Error with a line/column, which callers treat as the
// file being mid-edit.

export type TomlTable = { [key: string]: TomlValue };
export type TomlValue = string | number | boolean | TomlValue[] | TomlTable;

export class TomlParseError extends Error {
  constructor(
    message: string,
    public readonly line: number,
    public readonly column: number
  ) {
    super(`${message} at line ${line}, column ${column}`);
    this.name = 'TomlParseError';
  }
}

const BARE_KEY = /[A-Za-z0-9_-]/
const NUMBER = /^[+-]?(?:0x[0-9a-fA-F_]+|0o[0-7_]+|0b[01_]+|(?:\d[\d_]*)(?:\.\d[\d_]*)?(?:[eE][+-]?\d[\d_]*)?|inf|nan)$/
const DATE_LIKE = /^\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})?)?$/
const TIME_LIKE = /^\d{2}:\d{2}:\d{2}(?:\.\d+)?$/

class Parser {
  private index = 0
  private readonly length: number

  constructor(private readonly text: string) {
    this.length = text.length
  }

  parse(): TomlTable {
    const root: TomlTable = {}
    let current: TomlTable = root
    this.skipDocumentWhitespace()
    while (!this.eof()) {
      if (this.peek() === '[') {
        current = this.parseTableHeader(root)
      } else {
        this.parseKeyValue(current)
      }
      this.skipInlineWhitespace()
      if (this.peek() === '#') this.skipComment()
      if (!this.eof() && this.peek() !== '\n' && this.peek() !== '\r') {
        this.fail(`unexpected character ${JSON.stringify(this.peek())}`)
      }
      this.skipDocumentWhitespace()
    }
    return root
  }

  private eof(): boolean {
    return this.index >= this.length
  }

  private peek(offset = 0): string {
    return this.text[this.index + offset] ?? ''
  }

  private fail(message: string): never {
    const before = this.text.slice(0, this.index)
    const line = before.split(/\r?\n/).length
    const column = this.index - Math.max(before.lastIndexOf('\n'), before.lastIndexOf('\r')) 
    throw new TomlParseError(message, line, column)
  }

  private skipInlineWhitespace(): void {
    while (!this.eof() && (this.peek() === ' ' || this.peek() === '\t')) this.index++
  }

  private skipComment(): void {
    if (this.peek() !== '#') return
    while (!this.eof() && this.peek() !== '\n' && this.peek() !== '\r') this.index++
  }

  private skipDocumentWhitespace(): void {
    for (;;) {
      while (!this.eof() && (this.peek() === ' ' || this.peek() === '\t' || this.peek() === '\n' || this.peek() === '\r')) {
        this.index++
      }
      if (this.peek() === '#') {
        this.skipComment()
        continue
      }
      break
    }
  }

  private parseTableHeader(root: TomlTable): TomlTable {
    this.index++ // [
    const isArray = this.peek() === '['
    if (isArray) this.index++
    this.skipInlineWhitespace()
    const path = this.parseKeyPath()
    this.skipInlineWhitespace()
    if (this.peek() !== ']') this.fail('expected ]')
    this.index++
    if (isArray) {
      if (this.peek() !== ']') this.fail('expected ]]')
      this.index++
    }
    let table: TomlTable = root
    for (let i = 0; i < path.length - 1; i++) {
      const key = path[i] as string
      const existing = table[key]
      if (Array.isArray(existing)) {
        const last = existing[existing.length - 1]
        if (!isTable(last)) this.fail(`key ${path.slice(0, i + 1).join('.')} is not a table`)
        table = last
      } else if (isTable(existing)) {
        table = existing
      } else if (existing === undefined) {
        const created: TomlTable = {}
        table[key] = created
        table = created
      } else {
        this.fail(`key ${path.slice(0, i + 1).join('.')} is not a table`)
      }
    }
    const lastKey = path[path.length - 1] as string
    if (isArray) {
      const existing = table[lastKey]
      const array = Array.isArray(existing) ? existing : []
      if (!Array.isArray(existing)) table[lastKey] = array
      const created: TomlTable = {}
      array.push(created)
      return created
    }
    const existing = table[lastKey]
    if (isTable(existing)) return existing
    if (existing !== undefined) this.fail(`key ${path.join('.')} is not a table`)
    const created: TomlTable = {}
    table[lastKey] = created
    return created
  }

  private parseKeyValue(target: TomlTable): void {
    const path = this.parseKeyPath()
    this.skipInlineWhitespace()
    if (this.peek() !== '=') this.fail('expected =')
    this.index++
    this.skipInlineWhitespace()
    const value = this.parseValue()
    let table = target
    for (const key of path.slice(0, -1)) {
      const existing = table[key]
      if (isTable(existing)) {
        table = existing
      } else if (existing === undefined) {
        const created: TomlTable = {}
        table[key] = created
        table = created
      } else {
        this.fail(`key ${key} is not a table`)
      }
    }
    table[path[path.length - 1] as string] = value
  }

  private parseKeyPath(): string[] {
    const parts: string[] = []
    for (;;) {
      this.skipInlineWhitespace()
      const ch = this.peek()
      if (ch === '"') {
        parts.push(this.parseBasicString(false))
      } else if (ch === "'") {
        parts.push(this.parseLiteralString(false))
      } else {
        const start = this.index
        while (!this.eof() && BARE_KEY.test(this.peek())) this.index++
        if (start === this.index) this.fail('expected a key')
        parts.push(this.text.slice(start, this.index))
      }
      this.skipInlineWhitespace()
      if (this.peek() !== '.') break
      this.index++
    }
    return parts
  }

  private parseValue(): TomlValue {
    const ch = this.peek()
    if (ch === '"') {
      if (this.peek(1) === '"' && this.peek(2) === '"') {
        this.index += 3
        return this.parseBasicString(true)
      }
      return this.parseBasicString(false)
    }
    if (ch === "'") {
      if (this.peek(1) === "'" && this.peek(2) === "'") {
        this.index += 3
        return this.parseLiteralString(true)
      }
      return this.parseLiteralString(false)
    }
    if (ch === '[') return this.parseArray()
    if (ch === '{') return this.parseInlineTable()
    return this.parseBareValue()
  }

  private parseBasicString(multiline: boolean): string {
    if (multiline) {
      if (this.peek() === '\r' && this.peek(1) === '\n') this.index += 2
      else if (this.peek() === '\n') this.index++
    } else {
      if (this.peek() !== '"') this.fail('expected "')
      this.index++
    }
    let out = ''
    for (;;) {
      if (this.eof()) this.fail('unterminated string')
      const ch = this.peek()
      if (multiline) {
        if (ch === '"' && this.peek(1) === '"' && this.peek(2) === '"') {
          this.index += 3
          // up to two additional quotes belong to the string
          while (this.peek() === '"') {
            out += '"'
            this.index++
          }
          return out
        }
      } else if (ch === '"') {
        this.index++
        return out
      }
      if (ch === '\\') {
        this.index++
        const esc = this.peek()
        if (multiline && (esc === '\n' || esc === '\r' || esc === ' ' || esc === '\t')) {
          // line-ending backslash trims newlines and following whitespace
          while (!this.eof() && (this.peek() === ' ' || this.peek() === '\t' || this.peek() === '\r' || this.peek() === '\n')) {
            this.index++
          }
          continue
        }
        out += this.parseEscape()
        continue
      }
      if (!multiline && (ch === '\n' || ch === '\r')) this.fail('newline in string')
      out += ch
      this.index++
    }
  }

  private parseEscape(): string {
    const esc = this.peek()
    this.index++
    switch (esc) {
      case 'b': return '\b'
      case 't': return '\t'
      case 'n': return '\n'
      case 'f': return '\f'
      case 'r': return '\r'
      case '"': return '"'
      case '\\': return '\\'
      case 'u':
      case 'U': {
        const length = esc === 'u' ? 4 : 8
        const hex = this.text.slice(this.index, this.index + length)
        if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length !== length) this.fail('invalid unicode escape')
        this.index += length
        return String.fromCodePoint(Number.parseInt(hex, 16))
      }
      default:
        this.fail(`invalid escape \\${esc}`)
    }
  }

  private parseLiteralString(multiline: boolean): string {
    if (multiline) {
      if (this.peek() === '\r' && this.peek(1) === '\n') this.index += 2
      else if (this.peek() === '\n') this.index++
    } else {
      if (this.peek() !== "'") this.fail("expected '")
      this.index++
    }
    let out = ''
    for (;;) {
      if (this.eof()) this.fail('unterminated string')
      const ch = this.peek()
      if (multiline) {
        if (ch === "'" && this.peek(1) === "'" && this.peek(2) === "'") {
          this.index += 3
          while (this.peek() === "'") {
            out += "'"
            this.index++
          }
          return out
        }
      } else if (ch === "'") {
        this.index++
        return out
      }
      if (!multiline && (ch === '\n' || ch === '\r')) this.fail('newline in string')
      out += ch
      this.index++
    }
  }

  private parseArray(): TomlValue[] {
    this.index++ // [
    const array: TomlValue[] = []
    for (;;) {
      this.skipDocumentWhitespace()
      if (this.peek() === ']') {
        this.index++
        return array
      }
      if (this.eof()) this.fail('unterminated array')
      array.push(this.parseValue())
      this.skipDocumentWhitespace()
      if (this.peek() === ',') {
        this.index++
        continue
      }
      if (this.peek() === ']') {
        this.index++
        return array
      }
      if (this.eof()) this.fail('unterminated array')
      this.fail('expected , or ] in array')
    }
  }

  private parseInlineTable(): TomlTable {
    this.index++ // {
    const table: TomlTable = {}
    for (;;) {
      this.skipDocumentWhitespace()
      if (this.peek() === '}') {
        this.index++
        return table
      }
      if (this.eof()) this.fail('unterminated inline table')
      this.parseKeyValue(table)
      this.skipInlineWhitespace()
      if (this.peek() === ',') {
        this.index++
        continue
      }
      if (this.peek() === '}') {
        this.index++
        return table
      }
      // allow a trailing newline before } like many TOML writers emit
      if (this.peek() === '\n' || this.peek() === '\r') {
        this.skipDocumentWhitespace()
        if (this.peek() === '}') {
          this.index++
          return table
        }
      }
      this.fail('expected , or } in inline table')
    }
  }

  private parseBareValue(): TomlValue {
    const start = this.index
    while (!this.eof()) {
      const ch = this.peek()
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === ',' || ch === ']' || ch === '}' || ch === '#') break
      this.index++
    }
    const raw = this.text.slice(start, this.index)
    if (!raw) this.fail('expected a value')
    if (raw === 'true') return true
    if (raw === 'false') return false
    if (NUMBER.test(raw)) {
      const cleaned = raw.replace(/_/g, '')
      if (/^[+-]?0x/i.test(cleaned)) return Number.parseInt(cleaned.replace(/^[+-]?0x/i, ''), 16) * (cleaned.startsWith('-') ? -1 : 1)
      if (/^[+-]?0o/i.test(cleaned)) return Number.parseInt(cleaned.replace(/^[+-]?0o/i, ''), 8) * (cleaned.startsWith('-') ? -1 : 1)
      if (/^[+-]?0b/i.test(cleaned)) return Number.parseInt(cleaned.replace(/^[+-]?0b/i, ''), 2) * (cleaned.startsWith('-') ? -1 : 1)
      if (/inf$/i.test(cleaned)) return cleaned.startsWith('-') ? -Infinity : Infinity
      if (/nan$/i.test(cleaned)) return Number.NaN
      return Number(cleaned)
    }
    if (DATE_LIKE.test(raw) || TIME_LIKE.test(raw)) return raw
    this.fail(`invalid value ${JSON.stringify(raw)}`)
  }
}

function isTable(value: unknown): value is TomlTable {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseToml(text: string): TomlTable {
  return new Parser(text.replace(/^\uFEFF/, '')).parse()
}

/** Read a nested table by path; returns undefined when absent or not a table. */
export function tableAt(root: TomlTable, path: readonly string[]): TomlTable | undefined {
  let current: TomlValue | undefined = root
  for (const key of path) {
    if (!isTable(current)) return undefined
    current = current[key]
  }
  return isTable(current) ? current : undefined
}

/** Read any nested value by path. */
export function valueAt(root: TomlTable, path: readonly string[]): TomlValue | undefined {
  let current: TomlValue | undefined = root
  for (const key of path) {
    if (!isTable(current)) return undefined
    current = current[key]
  }
  return current
}

export function isTomlTable(value: unknown): value is TomlTable {
  return isTable(value)
}

/** Quote a TOML key when it is not a plain bare key. */
export function tomlKey(key: string): string {
  return /^[A-Za-z0-9_-]+$/.test(key) ? key : JSON.stringify(key)
}

/** Render a scalar TOML value (strings, booleans, numbers, arrays). */
export function tomlValue(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return 'nan'
    if (value === Infinity) return 'inf'
    if (value === -Infinity) return '-inf'
    return String(value)
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (Array.isArray(value)) return `[${value.map(tomlValue).join(', ')}]`
  if (isTable(value)) {
    return `{ ${Object.entries(value).map(([key, item]) => `${tomlKey(key)} = ${tomlValue(item)}`).join(', ')} }`
  }
  return '""'
}
