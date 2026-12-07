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

export function firefoxProfileRoots({ platform = process.platform, home = os.homedir(), env = process.env } = {}) {
  const roots = []
  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(home, 'AppData', 'Roaming')
    roots.push(path.join(appData, 'Mozilla', 'Firefox', 'Profiles'))
  } else if (platform === 'darwin') {
    roots.push(path.join(home, 'Library', 'Application Support', 'Firefox', 'Profiles'))
  } else {
    roots.push(path.join(home, '.mozilla', 'firefox'))
    if (env.SNAP_USER_COMMON) roots.push(path.join(env.SNAP_USER_COMMON, '.mozilla', 'firefox'))
    roots.push(path.join(home, 'snap', 'firefox', 'common', '.mozilla', 'firefox'))
    roots.push(path.join(home, '.var', 'app', 'org.mozilla.firefox', '.mozilla', 'firefox'))
    if (env.XDG_DATA_HOME) roots.push(path.join(env.XDG_DATA_HOME, 'mozilla', 'firefox'))
  }
  return [...new Set(roots.filter(Boolean))]
}

export function profilesIniPaths(root, home = os.homedir()) {
  const file = path.join(root, 'profiles.ini')
  if (!fs.existsSync(file)) return []
  try {
    const text = fs.readFileSync(file, 'utf8')
    const paths = []
    for (const match of text.matchAll(/^Path=(.+)$/gm)) {
      const value = match[1].trim()
      if (!value) continue
      const expanded = value.startsWith('~/') ? path.join(home, value.slice(2)) : value
      paths.push(path.isAbsolute(expanded) ? expanded : path.join(root, expanded))
    }
    return [...new Set(paths)]
  } catch {
    return []
  }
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
    lastAccessed: session.lastAccessed ?? 0,
  }
}

export function findFirefoxSession({ platform = process.platform, home = os.homedir(), env = process.env } = {}) {
  const profiles = new Set()
  for (const root of firefoxProfileRoots({ platform, home, env })) {
    if (!fs.existsSync(root)) continue
    try {
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (entry.isDirectory()) profiles.add(path.join(root, entry.name))
      }
    } catch {
      // Another Firefox root may still be readable.
    }
    for (const profilePath of profilesIniPaths(root, home)) profiles.add(profilePath)
  }

  let best = null
  for (const profilePath of profiles) {
    const cookieFile = path.join(profilePath, 'cookies.sqlite')
    if (!fs.existsSync(cookieFile)) continue

    try {
      const rows = readRows(cookieFile)
      const result = toPlaywrightCookies(rows)
      if (!result) continue
      if (!best || (result.expiresAt ?? 0) > (best.expiresAt ?? 0)) {
        best = { ...result, source: 'firefox', browser: 'firefox', browserName: 'Firefox', profileName: path.basename(profilePath) }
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
