/**
 * A small, dependency-free YAML subset parser.
 *
 * Supports: block mappings, block sequences, sequences of mappings, quoted and
 * plain scalars, numbers, booleans, null, `#` comments, empty flow collections
 * and single-line flow collections (`[a, b]` / `{k: v}`), and multi-document
 * files separated by `---`.
 *
 * No anchors, no block scalars (`|`, `>`), no tags. That is enough for the
 * manifests this lab teaches with, and it lets learners get real error messages
 * with line numbers.
 */

export class YamlParseError extends Error {
  line: number

  constructor(message: string, line: number) {
    super(`yaml: line ${line}: ${message}`)
    this.name = 'YamlParseError'
    this.line = line
  }
}

interface Line {
  indent: number
  text: string
  no: number
}

function stripComment(raw: string): string {
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (ch === "'" && !inDouble) inSingle = !inSingle
    else if (ch === '"' && !inSingle) inDouble = !inDouble
    else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(raw[i - 1]))) {
      return raw.slice(0, i)
    }
  }
  return raw
}

function toLines(src: string): Line[] {
  const out: Line[] = []
  src.split(/\r?\n/).forEach((raw, index) => {
    const noComment = stripComment(raw)
    if (!noComment.trim()) return
    const indent = noComment.match(/^ */)?.[0].length ?? 0
    out.push({ indent, text: noComment.trimEnd().slice(indent), no: index + 1 })
  })
  return out
}

function splitTopLevel(input: string, separator: string): string[] {
  const parts: string[] = []
  let depth = 0
  let inSingle = false
  let inDouble = false
  let current = ''
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (ch === "'" && !inDouble) inSingle = !inSingle
    else if (ch === '"' && !inSingle) inDouble = !inDouble
    if (!inSingle && !inDouble) {
      if (ch === '[' || ch === '{') depth++
      if (ch === ']' || ch === '}') depth--
      if (ch === separator && depth === 0) {
        parts.push(current)
        current = ''
        continue
      }
    }
    current += ch
  }
  parts.push(current)
  return parts
}

function unquote(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length >= 2) {
    if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
      try {
        return JSON.parse(trimmed) as string
      } catch {
        return trimmed.slice(1, -1)
      }
    }
    if (trimmed.startsWith("'") && trimmed.endsWith("'")) return trimmed.slice(1, -1)
  }
  return trimmed
}

export function parseScalar(raw: string, lineNo: number): unknown {
  const value = raw.trim()
  if (!value) return null
  if (value === '[]') return []
  if (value === '{}') return {}
  if (value.startsWith('[') && value.endsWith(']')) {
    const inner = value.slice(1, -1).trim()
    if (!inner) return []
    return splitTopLevel(inner, ',').map((part) => parseScalar(part, lineNo))
  }
  if (value.startsWith('{') && value.endsWith('}')) {
    const inner = value.slice(1, -1).trim()
    const obj: Record<string, unknown> = {}
    if (!inner) return obj
    for (const part of splitTopLevel(inner, ',')) {
      const idx = findKeyColon(part)
      if (idx < 0) throw new YamlParseError(`could not find expected ':' in flow mapping`, lineNo)
      obj[unquote(part.slice(0, idx))] = parseScalar(part.slice(idx + 1), lineNo)
    }
    return obj
  }
  if (/^(true|false)$/i.test(value)) return value.toLowerCase() === 'true'
  if (/^(null|~)$/i.test(value)) return null
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value)
  return unquote(value)
}

/** Finds the colon that separates a key from its value (outside quotes/brackets). */
function findKeyColon(text: string): number {
  let inSingle = false
  let inDouble = false
  let depth = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === "'" && !inDouble) inSingle = !inSingle
    else if (ch === '"' && !inSingle) inDouble = !inDouble
    else if (!inSingle && !inDouble) {
      if (ch === '[' || ch === '{') depth++
      else if (ch === ']' || ch === '}') depth--
      else if (ch === ':' && depth === 0) {
        const next = text[i + 1]
        if (next === undefined || next === ' ' || next === '\t') return i
      }
    }
  }
  return -1
}

function isSequenceItem(text: string): boolean {
  return text === '-' || text.startsWith('- ')
}

function parseBlock(lines: Line[], start: number, indent: number): { value: unknown; next: number } {
  if (start >= lines.length) return { value: null, next: start }
  const first = lines[start]
  if (first.indent < indent) return { value: null, next: start }
  // a flow collection on its own line, e.g. "[]" under a key
  if (/^(\[.*\]|\{.*\})$/.test(first.text)) {
    return { value: parseScalar(first.text, first.no), next: start + 1 }
  }
  if (isSequenceItem(first.text)) return parseSequence(lines, start, first.indent)
  return parseMapping(lines, start, first.indent)
}

function parseSequence(lines: Line[], start: number, indent: number): { value: unknown[]; next: number } {
  const result: unknown[] = []
  let i = start
  while (i < lines.length) {
    const line = lines[i]
    if (line.indent < indent) break
    if (line.indent > indent) throw new YamlParseError('unexpected indentation', line.no)
    if (!isSequenceItem(line.text)) break
    const rest = line.text === '-' ? '' : line.text.slice(2).trim()
    if (!rest) {
      const nested = parseBlock(lines, i + 1, indent + 1)
      result.push(nested.value)
      i = nested.next
      continue
    }
    const colon = findKeyColon(rest)
    if (colon >= 0) {
      // a mapping that starts on the same line as the dash
      const mapIndent = indent + (line.text.length - rest.length)
      const patched: Line[] = [{ indent: mapIndent, text: rest, no: line.no }]
      let j = i + 1
      while (
        j < lines.length &&
        lines[j].indent >= mapIndent &&
        !(lines[j].indent === indent && isSequenceItem(lines[j].text))
      ) {
        patched.push(lines[j])
        j++
      }
      const parsed = parseMapping(patched, 0, mapIndent)
      result.push(parsed.value)
      i = j
      continue
    }
    result.push(parseScalar(rest, line.no))
    i++
  }
  return { value: result, next: i }
}

function parseMapping(lines: Line[], start: number, indent: number): { value: Record<string, unknown>; next: number } {
  const result: Record<string, unknown> = {}
  let i = start
  while (i < lines.length) {
    const line = lines[i]
    if (line.indent < indent) break
    if (line.indent > indent) throw new YamlParseError('unexpected indentation', line.no)
    if (isSequenceItem(line.text)) break
    const colon = findKeyColon(line.text)
    if (colon < 0) throw new YamlParseError(`could not find expected ':'`, line.no)
    const key = unquote(line.text.slice(0, colon))
    const rawValue = line.text.slice(colon + 1).trim()
    if (!rawValue) {
      const nested = parseBlock(lines, i + 1, indent + 1)
      if (nested.next === i + 1) {
        result[key] = null
        i = i + 1
        continue
      }
      result[key] = nested.value
      i = nested.next
      continue
    }
    result[key] = parseScalar(rawValue, line.no)
    i++
  }
  return { value: result, next: i }
}

/** Parses a single YAML document. */
export function parseYaml(src: string): Record<string, any> {
  const lines = toLines(src)
  if (!lines.length) return {}
  const { value } = parseBlock(lines, 0, lines[0].indent)
  if (value === null) return {}
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new YamlParseError('a manifest must be a mapping with at least kind and metadata', lines[0].no)
  }
  return value as Record<string, any>
}

/** Parses a possibly multi-document YAML file. */
export function parseYamlDocs(src: string): Record<string, any>[] {
  const documents: string[] = []
  let current: string[] = []
  for (const raw of src.split(/\r?\n/)) {
    if (/^---\s*$/.test(raw)) {
      documents.push(current.join('\n'))
      current = []
      continue
    }
    if (/^\.\.\.\s*$/.test(raw)) continue
    current.push(raw)
  }
  documents.push(current.join('\n'))
  return documents
    .filter((doc) => doc.split(/\r?\n/).some((line) => stripComment(line).trim()))
    .map((doc) => parseYaml(doc))
}

/** Validates the shape every manifest needs before we hand it to the cluster. */
export function validateDocs(docs: Record<string, any>[]): string | null {
  if (!docs.length) return 'error: no objects passed to apply'
  for (const [index, doc] of docs.entries()) {
    if (!doc || typeof doc !== 'object') return `error: document ${index + 1} is not a mapping`
    if (!doc.kind) return `error: document ${index + 1} is missing "kind"`
    if (!doc.metadata || typeof doc.metadata !== 'object') {
      return `error: document ${index + 1} is missing "metadata"`
    }
    if (!doc.metadata.name) return `error: document ${index + 1} is missing metadata.name`
  }
  return null
}
