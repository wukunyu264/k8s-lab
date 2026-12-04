/** Minimal YAML writer + syntax highlighter (no external dependency). */

function scalar(v: unknown): string {
  if (v === null || v === undefined) return 'null'
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  const s = String(v)
  if (s === '') return '""'
  const needsQuote =
    /^(true|false|null|yes|no|on|off|~)$/i.test(s) ||
    /^-?\d+(\.\d+)?$/.test(s) ||
    /^[\s]|[\s]$/.test(s) ||
    /[:#\[\]{}&*!|>'"%@`,]/.test(s)
  return needsQuote ? JSON.stringify(s) : s
}

export function toYaml(value: unknown, indent = 0): string {
  const pad = ' '.repeat(indent)
  if (Array.isArray(value)) {
    if (!value.length) return `${pad}[]`
    return value
      .map((item) => {
        if (item !== null && typeof item === 'object') {
          const body = toYaml(item, indent + 2)
          return `${pad}- ${body.slice(indent + 2)}`
        }
        return `${pad}- ${scalar(item)}`
      })
      .join('\n')
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    if (!entries.length) return `${pad}{}`
    return entries
      .map(([k, v]) => {
        const emptyCollection =
          v !== null && typeof v === 'object' && Object.keys(v as object).length === 0
        if (v !== null && typeof v === 'object' && !emptyCollection) {
          return `${pad}${k}:\n${toYaml(v, indent + 2)}`
        }
        if (emptyCollection) {
          return `${pad}${k}: ${Array.isArray(v) ? '[]' : '{}'}`
        }
        return `${pad}${k}: ${scalar(v)}`
      })
      .join('\n')
  }
  return `${pad}${scalar(value)}`
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function hlValue(raw: string): string {
  if (!raw) return ''
  let value = raw
  let comment = ''
  const hash = raw.indexOf(' #')
  if (hash >= 0) {
    value = raw.slice(0, hash)
    comment = raw.slice(hash)
  }
  let cls = 'y-plain'
  const trimmed = value.trim()
  if (/^".*"$/.test(trimmed) || /^'.*'$/.test(trimmed)) cls = 'y-string'
  else if (/^(true|false|null|~)$/i.test(trimmed)) cls = 'y-bool'
  else if (/^-?\d+(\.\d+)?$/.test(trimmed)) cls = 'y-num'
  else if (trimmed === '' ) cls = 'y-plain'
  const body = value ? `<span class="${cls}">${esc(value)}</span>` : ''
  const tail = comment ? `<span class="y-comment">${esc(comment)}</span>` : ''
  return body + tail
}

function highlightLine(line: string): string {
  if (!line.trim()) return ''
  if (/^\s*#/.test(line)) return `<span class="y-comment">${esc(line)}</span>`

  // "- key: value"
  let m = line.match(/^(\s*)(- )([^:\s][^:]*):(\s*)([\s\S]*)$/)
  if (m) {
    return (
      esc(m[1]) +
      `<span class="y-dash">${esc(m[2])}</span>` +
      `<span class="y-key">${esc(m[3])}</span>` +
      `<span class="y-punct">:</span>` +
      esc(m[4]) +
      hlValue(m[5] || '')
    )
  }
  // "key: value"
  m = line.match(/^(\s*)([^:\s][^:]*):(\s*)([\s\S]*)$/)
  if (m) {
    return (
      esc(m[1]) +
      `<span class="y-key">${esc(m[2])}</span>` +
      `<span class="y-punct">:</span>` +
      esc(m[3]) +
      hlValue(m[4] || '')
    )
  }
  // "- value"
  m = line.match(/^(\s*)(- )([\s\S]*)$/)
  if (m) {
    return esc(m[1]) + `<span class="y-dash">${esc(m[2])}</span>` + hlValue(m[3] || '')
  }
  return esc(line)
}

export function highlightYaml(src: string): string {
  return src.split('\n').map(highlightLine).join('\n')
}
