const BOOLEAN_FLAGS = new Set([
  'json', 'quiet', 'no-color', 'color', 'yes', 'wait', 'no-wait', 'save', 'no-save',
  'private', 'public', 'disabled', 'enabled', 'all', 'alerted-only', 'communities',
  'help', 'version', 'debug', 'required', 'headless', 'runs', 'clear-items', 'with-deps',
])

const REPEATABLE_FLAGS = new Set(['item', 'handle', 'account', 'event', 'weekday', 'weekdays'])

export function parseArgv(argv = []) {
  const positionals = []
  const flags = {}
  let rest = false
  for (let index = 0; index < argv.length; index += 1) {
    const raw = argv[index]
    if (rest) {
      positionals.push(raw)
      continue
    }
    if (raw === '--') {
      rest = true
      continue
    }
    if (raw === '-h') { flags.help = true; continue }
    if (raw === '-v') { flags.version = true; continue }
    if (raw === '-j') { flags.json = true; continue }
    if (raw === '-q') { flags.quiet = true; continue }
    if (raw === '-y') { flags.yes = true; continue }
    if (raw.startsWith('--')) {
      const token = raw.slice(2)
      const equalIndex = token.indexOf('=')
      const key = equalIndex >= 0 ? token.slice(0, equalIndex) : token
      let value
      if (equalIndex >= 0) value = token.slice(equalIndex + 1)
      else if (BOOLEAN_FLAGS.has(key)) value = true
      else if (index + 1 < argv.length && !argv[index + 1].startsWith('-')) {
        value = argv[index + 1]
        index += 1
      } else value = true
      if (REPEATABLE_FLAGS.has(key)) {
        if (!Array.isArray(flags[key])) flags[key] = []
        flags[key].push(String(value))
      } else {
        flags[key] = value
      }
      continue
    }
    positionals.push(raw)
  }
  return { positionals, flags }
}

export function stringFlag(flags, key, fallback = '') {
  const value = flags[key]
  return typeof value === 'string' ? value : fallback
}

export function booleanFlag(flags, key) {
  return flags[key] === true || flags[key] === 'true' || flags[key] === '1'
}

export function numberFlag(flags, key, fallback) {
  const value = Number(flags[key])
  return Number.isFinite(value) ? value : fallback
}

export function listFlag(flags, key) {
  const value = flags[key]
  if (Array.isArray(value)) return value
  if (typeof value === 'string') return value.split(',').map((item) => item.trim()).filter(Boolean)
  return []
}

export function requireArg(positionals, index, message) {
  const value = positionals[index]
  if (!value) throw new Error(message)
  return value
}

export function parseDurationDays(value, fallback = 30) {
  if (!value) return fallback
  if (typeof value === 'number') return value
  const text = String(value).trim().toLowerCase()
  const match = /^(\d+)\s*(d|dia|dias|w|semana|semanas)?$/.exec(text)
  if (!match) return fallback
  const amount = Number(match[1])
  if (match[2]?.startsWith('w') || match[2]?.startsWith('semana')) return amount * 7
  return amount
}

export function parseSince(value) {
  if (!value) return 0
  const text = String(value).trim()
  if (/^\d+$/.test(text)) {
    const number = Number(text)
    if (number === 0) return 0
    return number > 1000000000000 ? number : number > 1000000000 ? number * 1000 : Date.now() - number * 86400000
  }
  const parsed = Date.parse(text)
  return Number.isFinite(parsed) ? parsed : 0
}

export function splitHandles(value) {
  return String(value ?? '').split(',').map((handle) => handle.trim().replace(/^@+/, '').toLowerCase()).filter(Boolean)
}
