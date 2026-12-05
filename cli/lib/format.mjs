export function createPalette(enabled = true) {
  const wrap = (code) => (value) => enabled ? `\u001b[${code}m${value}\u001b[0m` : String(value)
  return {
    enabled,
    bold: wrap('1'),
    dim: wrap('2'),
    green: wrap('32'),
    red: wrap('31'),
    yellow: wrap('33'),
    blue: wrap('34'),
    magenta: wrap('35'),
    cyan: wrap('36'),
    gray: wrap('90'),
  }
}

export function shouldUseColor({ json, color, noColor }) {
  if (json || noColor || 'NO_COLOR' in process.env) return false
  if (color === true) return true
  return Boolean(process.stdout.isTTY)
}

export function formatNumber(value) {
  if (value === null || value === undefined) return '—'
  return Number(value).toLocaleString('pt-BR')
}

export function formatDate(value) {
  if (!value) return '—'
  return new Date(Number(value)).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' })
}

export function formatDateTime(value) {
  if (!value) return '—'
  return new Date(Number(value)).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export function formatTime(value) {
  if (!value) return '—'
  return new Date(Number(value)).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

export function truncate(value, width) {
  const text = String(value ?? '')
  if (width <= 0 || text.length <= width) return text
  return `${text.slice(0, Math.max(0, width - 1))}…`
}

export function table(rows, columns, { color } = {}) {
  if (rows.length === 0) return ''
  const cells = rows.map((row) => columns.map((column) => {
    const value = typeof column.format === 'function' ? column.format(row) : row[column.key]
    return value === null || value === undefined ? '' : String(value)
  }))
  const widths = columns.map((column, index) => {
    const width = Math.max(column.label.length, ...cells.map((row) => row[index].length))
    return Math.min(column.maxWidth ?? 48, width)
  })
  const header = columns.map((column, index) => pad(column.align === 'right' ? 'right' : 'left', column.label, widths[index]))
  const lines = [header.map((cell) => color?.gray(cell) ?? cell).join('  ')]
  lines.push(widths.map((width) => '─'.repeat(width)).join('  '))
  for (const row of cells) {
    lines.push(row.map((cell, index) => pad(columns[index].align === 'right' ? 'right' : 'left', truncate(cell, widths[index]), widths[index])).join('  '))
  }
  return lines.join('\n')
}

function pad(align, value, width) {
  if (align === 'right') return String(value).padStart(width)
  return String(value).padEnd(width)
}

export function heading(title, color) {
  return color ? color.bold(title) : title
}

export function keyValue(entries, color) {
  const width = Math.max(0, ...entries.map(([key]) => key.length))
  return entries.map(([key, value]) => `${color?.gray(key) ?? key}${' '.repeat(Math.max(0, width - key.length))}  ${value}`).join('\n')
}

export function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
}

export function print(text = '') {
  process.stdout.write(`${text}\n`)
}

export function printError(text) {
  process.stderr.write(`${text}\n`)
}

export function statusColor(status, color) {
  if (!color) return status
  if (status === 'done' || status === 'ok' || status === 'open' || status === 'active') return color.green(status)
  if (status === 'error' || status === 'failed' || status === 'danger') return color.red(status)
  if (status === 'partial' || status === 'attention' || status === 'paused' || status === 'archived') return color.yellow(status)
  return color.gray(status)
}
