import fs from 'node:fs'
import path from 'node:path'

const DATA_DIR = path.join(process.cwd(), 'data')
const SESSION_FILE = path.join(DATA_DIR, 'session.json')

const COOKIE_NAMES = ['sessionid', 'csrftoken', 'ds_user_id']

export function parseManualInput(rawValue, csrfToken = '') {
  const raw = String(rawValue ?? '').trim()
  if (!raw) return null

  const parsed = new Map()
  if (raw.includes('=')) {
    for (const part of raw.split(';')) {
      const index = part.indexOf('=')
      if (index <= 0) continue
      const name = part.slice(0, index).trim()
      const value = part.slice(index + 1).trim().replace(/^"|"$/g, '')
      if (COOKIE_NAMES.includes(name) && value) parsed.set(name, value)
    }
  }

  if (!parsed.has('sessionid')) {
    parsed.set('sessionid', raw.replace(/^"|"$/g, ''))
  }
  if (csrfToken) parsed.set('csrftoken', String(csrfToken).trim())

  const sessionId = parsed.get('sessionid')
  if (!sessionId || sessionId.length < 20) return null

  const session = { sessionId, savedAt: Date.now(), source: 'manual' }
  if (parsed.get('csrftoken')) session.csrfToken = parsed.get('csrftoken')
  if (parsed.get('ds_user_id')) session.dsUserId = parsed.get('ds_user_id')
  return session
}

export function manualSessionToCookies(session) {
  if (!session?.sessionId) return null
  const values = new Map([
    ['sessionid', session.sessionId],
    ['csrftoken', session.csrfToken],
    ['ds_user_id', session.dsUserId],
  ])
  const cookies = COOKIE_NAMES.flatMap((name) => {
    const value = values.get(name)
    if (!value) return []
    return [{
      name,
      value,
      domain: '.instagram.com',
      path: '/',
      secure: true,
      httpOnly: name === 'sessionid',
      sameSite: 'Lax',
    }]
  })
  return { source: 'manual', cookies, expiresAt: null }
}

export function loadManualSession() {
  try {
    const raw = fs.readFileSync(SESSION_FILE, 'utf8')
    const parsed = JSON.parse(raw)
    if (!parsed?.sessionId || typeof parsed.sessionId !== 'string') return null
    return parsed
  } catch {
    return null
  }
}

export function saveManualSession(session) {
  fs.mkdirSync(DATA_DIR, { recursive: true })
  fs.writeFileSync(SESSION_FILE, JSON.stringify(session, null, 2), { mode: 0o600 })
}

export function clearManualSession() {
  try {
    fs.rmSync(SESSION_FILE, { force: true })
  } catch {
    // The file may already be gone.
  }
}
