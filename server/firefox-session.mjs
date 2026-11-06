import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const WANTED_COOKIES = [
  'sessionid',
  'csrftoken',
  'ds_user_id',
  'mid',
  'ig_did',
  'datr',
  'wd',
  'dpr',
  'ig_nrcb',
  'rur',
  'urlgen',
]

function profilesRoot() {
  if (process.platform === 'win32') return path.join(process.env.APPDATA ?? '', 'Mozilla', 'Firefox', 'Profiles')
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'Firefox', 'Profiles')
  return path.join(os.homedir(), '.mozilla', 'firefox')
}

function sqliteCandidates(profilePath) {
  return [
    path.join(profilePath, 'cookies.sqlite'),
    path.join(profilePath, 'cookies.sqlite-wal'),
    path.join(profilePath, 'cookies.sqlite-shm'),
  ]
}

function copyDatabase(source) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-firefox-'))
  const target = path.join(tempDir, 'cookies.sqlite')
  for (const candidate of sqliteCandidates(source)) {
    if (!fs.existsSync(candidate)) continue
    fs.copyFileSync(candidate, candidate.replace(path.join(source, 'cookies.sqlite'), target))
  }
  return { target, tempDir }
}

const COOKIE_QUERY = `select name, value, expiry, lastAccessed from moz_cookies
  where host in ('.instagram.com', 'instagram.com', 'www.instagram.com')`

function readRows(file) {
  let db
  let tempDir = null
  try {
    db = new DatabaseSync(file, { readOnly: true })
    return db.prepare(COOKIE_QUERY).all()
  } catch {
    const copy = copyDatabase(path.dirname(file))
    tempDir = copy.tempDir
    db = new DatabaseSync(copy.target, { readOnly: true })
    return db.prepare(COOKIE_QUERY).all()
  } finally {
    try { db?.close() } catch { /* ignore */ }
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

function normalizeExpiry(value) {
  const expiry = Number(value) || 0
  if (expiry <= 0) return 0
  return expiry > 1e12 ? expiry : expiry * 1000
}

function toPlaywrightCookies(rows) {
  const latest = new Map()
  for (const row of rows) {
    if (!WANTED_COOKIES.includes(row.name) || typeof row.value !== 'string' || !row.value) continue
    const expiry = normalizeExpiry(row.expiry)
    if (expiry > 0 && expiry <= Date.now()) continue
    const lastAccessed = Number(row.lastAccessed) || 0
    const current = latest.get(row.name)
    if (!current || lastAccessed > current.lastAccessed || (lastAccessed === current.lastAccessed && expiry > current.expiry)) {
      latest.set(row.name, { value: row.value, expiry, lastAccessed })
    }
  }

  const session = latest.get('sessionid')
  if (!session) return null

  return {
    cookies: [...latest.entries()].map(([name, entry]) => ({
      name,
      value: entry.value,
      domain: '.instagram.com',
      path: '/',
      secure: true,
      httpOnly: name === 'sessionid',
      sameSite: 'Lax',
      ...(entry.expiry > 0 ? { expires: Math.floor(entry.expiry / 1000) } : {}),
    })),
    expiresAt: session.expiry > 0 ? session.expiry : null,
  }
}

export function findFirefoxSession() {
  const root = profilesRoot()
  if (!root || !fs.existsSync(root)) return null

  let best = null
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const profilePath = path.join(root, entry.name)
    const cookieFile = path.join(profilePath, 'cookies.sqlite')
    if (!fs.existsSync(cookieFile)) continue

    try {
      const rows = readRows(cookieFile)
      const result = toPlaywrightCookies(rows)
      if (!result) continue
      if (!best || (result.expiresAt ?? 0) > (best.expiresAt ?? 0)) {
        best = { ...result, source: 'firefox', profileName: entry.name }
      }
    } catch {
      // Another profile may still be readable.
    }
  }

  return best
}

export function sessionStatus(session) {
  if (!session) return { connected: false, source: null, expiresAt: null, cookieCount: 0 }
  return {
    connected: true,
    source: session.source,
    expiresAt: session.expiresAt ?? null,
    cookieCount: session.cookies.length,
  }
}
