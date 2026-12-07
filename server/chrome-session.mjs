import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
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

const CHROME_EPOCH_OFFSET_MS = 11644473600000
const KEY_CACHE = new Map()
const INSTAGRAM_HOSTS = "('.instagram.com', 'instagram.com', 'www.instagram.com', '.www.instagram.com')"

function cacheKey(...parts) {
  return parts.join('\u0000')
}

function runQuiet(command, args, options = {}) {
  try {
    return execFileSync(command, args, {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      ...options,
    }).trim()
  } catch {
    return null
  }
}

function linuxRoots(home, env) {
  const config = env.XDG_CONFIG_HOME || path.join(home, '.config')
  return {
    chrome: [
      path.join(config, 'google-chrome'),
      path.join(config, 'google-chrome-beta'),
      path.join(config, 'google-chrome-unstable'),
      path.join(home, '.var', 'app', 'com.google.Chrome', 'config', 'google-chrome'),
    ],
    chromium: [
      path.join(config, 'chromium'),
      path.join(home, 'snap', 'chromium', 'common', 'chromium'),
      path.join(home, '.var', 'app', 'org.chromium.Chromium', 'config', 'chromium'),
    ],
    edge: [
      path.join(config, 'microsoft-edge'),
      path.join(config, 'microsoft-edge-beta'),
      path.join(home, '.var', 'app', 'com.microsoft.Edge', 'config', 'microsoft-edge'),
    ],
    brave: [
      path.join(config, 'BraveSoftware', 'Brave-Browser'),
      path.join(home, '.var', 'app', 'com.brave.Browser', 'config', 'BraveSoftware', 'Brave-Browser'),
    ],
    vivaldi: [path.join(config, 'vivaldi')],
    opera: [path.join(config, 'opera')],
  }
}

export function chromeBrowserDefinitions({ platform = process.platform, home = os.homedir(), env = process.env } = {}) {
  const definitions = []
  const add = (id, name, roots, keychainService, keyringApp, executables = []) => {
    const uniqueRoots = [...new Set(roots.filter(Boolean))]
    if (uniqueRoots.length) definitions.push({ id, name, roots: uniqueRoots, keychainService, keyringApp, executables: [...new Set(executables.filter(Boolean))] })
  }

  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
    const roaming = env.APPDATA || path.join(home, 'AppData', 'Roaming')
    const programFiles = env.PROGRAMFILES || 'C:\Program Files'
    const programFilesX86 = env['PROGRAMFILES(X86)'] || 'C:\Program Files (x86)'
    add('chrome', 'Chrome', [path.join(local, 'Google', 'Chrome', 'User Data')], 'Chrome Safe Storage', 'chrome', [
      path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ])
    add('chromium', 'Chromium', [path.join(local, 'Chromium', 'User Data')], 'Chromium Safe Storage', 'chromium', [
      path.join(local, 'Chromium', 'Application', 'chrome.exe'),
      path.join(programFiles, 'Chromium', 'Application', 'chrome.exe'),
    ])
    add('edge', 'Edge', [path.join(local, 'Microsoft', 'Edge', 'User Data')], 'Microsoft Edge Safe Storage', 'microsoft-edge', [
      path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ])
    add('brave', 'Brave', [path.join(local, 'BraveSoftware', 'Brave-Browser', 'User Data')], 'Brave Safe Storage', 'brave', [
      path.join(programFiles, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      path.join(local, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    ])
    add('vivaldi', 'Vivaldi', [path.join(local, 'Vivaldi', 'User Data')], 'Vivaldi Safe Storage', 'vivaldi', [
      path.join(local, 'Vivaldi', 'Application', 'vivaldi.exe'),
      path.join(programFiles, 'Vivaldi', 'Application', 'vivaldi.exe'),
    ])
    add('opera', 'Opera', [path.join(roaming, 'Opera Software', 'Opera Stable')], 'Opera Safe Storage', 'opera', [
      path.join(local, 'Programs', 'Opera', 'opera.exe'),
      path.join(programFiles, 'Opera', 'opera.exe'),
    ])
  } else if (platform === 'darwin') {
    const support = path.join(home, 'Library', 'Application Support')
    add('chrome', 'Chrome', [path.join(support, 'Google', 'Chrome')], 'Chrome Safe Storage', 'chrome', ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'])
    add('chromium', 'Chromium', [path.join(support, 'Chromium')], 'Chromium Safe Storage', 'chromium', ['/Applications/Chromium.app/Contents/MacOS/Chromium'])
    add('edge', 'Edge', [path.join(support, 'Microsoft Edge')], 'Microsoft Edge Safe Storage', 'microsoft-edge', ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'])
    add('brave', 'Brave', [path.join(support, 'BraveSoftware', 'Brave-Browser')], 'Brave Safe Storage', 'brave', ['/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'])
    add('vivaldi', 'Vivaldi', [path.join(support, 'Vivaldi')], 'Vivaldi Safe Storage', 'vivaldi', ['/Applications/Vivaldi.app/Contents/MacOS/Vivaldi'])
    add('opera', 'Opera', [path.join(support, 'com.operasoftware.Opera')], 'Opera Safe Storage', 'opera', ['/Applications/Opera.app/Contents/MacOS/Opera'])
  } else {
    const roots = linuxRoots(home, env)
    const flatpak = path.join(home, '.local', 'share', 'flatpak', 'exports', 'bin')
    add('chrome', 'Chrome', roots.chrome, 'Chrome Safe Storage', 'chrome', [
      '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/local/bin/google-chrome',
      path.join(flatpak, 'com.google.Chrome'), '/var/lib/flatpak/exports/bin/com.google.Chrome',
    ])
    add('chromium', 'Chromium', roots.chromium, 'Chromium Safe Storage', 'chromium', [
      '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/local/bin/chromium',
      path.join(flatpak, 'org.chromium.Chromium'), '/var/lib/flatpak/exports/bin/org.chromium.Chromium',
    ])
    add('edge', 'Edge', roots.edge, 'Microsoft Edge Safe Storage', 'microsoft-edge', [
      '/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable',
      path.join(flatpak, 'com.microsoft.Edge'), '/var/lib/flatpak/exports/bin/com.microsoft.Edge',
    ])
    add('brave', 'Brave', roots.brave, 'Brave Safe Storage', 'brave', [
      '/usr/bin/brave-browser', '/usr/bin/brave',
      path.join(flatpak, 'com.brave.Browser'), '/var/lib/flatpak/exports/bin/com.brave.Browser',
    ])
    add('vivaldi', 'Vivaldi', roots.vivaldi, 'Vivaldi Safe Storage', 'vivaldi', ['/usr/bin/vivaldi', path.join(flatpak, 'com.vivaldi.Vivaldi')])
    add('opera', 'Opera', roots.opera, 'Opera Safe Storage', 'opera', ['/usr/bin/opera', path.join(flatpak, 'com.opera.Opera')])
  }
  return definitions
}

export function chromeTimeToMs(value) {
  const numeric = Number(value) || 0
  if (numeric <= 0) return 0
  return Math.floor(numeric / 1000) - CHROME_EPOCH_OFFSET_MS
}

function windowsKey(root) {
  const localStatePath = path.join(root, 'Local State')
  let stat
  let localState
  try {
    stat = fs.statSync(localStatePath)
    localState = JSON.parse(fs.readFileSync(localStatePath, 'utf8'))
  } catch {
    return null
  }
  const encryptedKey = localState?.os_crypt?.encrypted_key
  if (typeof encryptedKey !== 'string' || !encryptedKey) return null
  const key = cacheKey('windows', localStatePath, stat.mtimeMs)
  if (KEY_CACHE.has(key)) return KEY_CACHE.get(key)

  let raw
  try {
    raw = Buffer.from(encryptedKey, 'base64')
  } catch {
    return null
  }
  const protectedBytes = raw.subarray(0, 5).toString('latin1') === 'DPAPI' ? raw.subarray(5) : raw
  const powershell = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const script = [
    'Add-Type -AssemblyName System.Security',
    '$p=[Convert]::FromBase64String($env:ARGOS_CHROME_PROTECTED)',
    '$k=[System.Security.Cryptography.ProtectedData]::Unprotect($p,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Convert]::ToBase64String($k)',
  ].join('; ')
  const output = runQuiet(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
    env: { ...process.env, ARGOS_CHROME_PROTECTED: protectedBytes.toString('base64') },
    timeout: 10000,
  })
  if (!output) return null
  try {
    const aesKey = Buffer.from(output, 'base64')
    if (aesKey.length !== 16 && aesKey.length !== 32) return null
    KEY_CACHE.set(key, aesKey)
    return aesKey
  } catch {
    return null
  }
}

function macPassword(definition) {
  const key = cacheKey('darwin', definition.id, definition.keychainService)
  if (KEY_CACHE.has(key)) return KEY_CACHE.get(key)
  const output = runQuiet('security', ['find-generic-password', '-w', '-s', definition.keychainService], { timeout: 5000 })
  const password = output || 'peanuts'
  KEY_CACHE.set(key, password)
  return password
}

function linuxPassword(definition) {
  const key = cacheKey('linux', definition.id, definition.keyringApp)
  if (KEY_CACHE.has(key)) return KEY_CACHE.get(key)
  const queries = [
    ['lookup', 'xdg:schema', 'chrome_libsecret_os_crypt_password_v2', 'application', definition.keyringApp],
    ['lookup', 'application', definition.keyringApp],
  ]
  for (const query of queries) {
    const output = runQuiet('secret-tool', query, { timeout: 2500 })
    if (output) {
      KEY_CACHE.set(key, output)
      return output
    }
  }
  KEY_CACHE.set(key, 'peanuts')
  return 'peanuts'
}

function keyInfoFor(definition, root, platform) {
  if (platform === 'win32') return { aesKey: windowsKey(root) }
  if (platform === 'darwin') return { password: macPassword(definition) }
  return { password: linuxPassword(definition) }
}

function deriveCbcKey(password, iterations) {
  return crypto.pbkdf2Sync(password, 'saltysalt', iterations, 16, 'sha1')
}

function decryptCbc(payload, password, iterations) {
  const decipher = crypto.createDecipheriv('aes-128-cbc', deriveCbcKey(password, iterations), Buffer.alloc(16, ' '))
  return Buffer.concat([decipher.update(payload), decipher.final()]).toString('utf8')
}

function decryptGcm(payload, aesKey) {
  if (payload.length < 12 + 16) return null
  const nonce = payload.subarray(0, 12)
  const tag = payload.subarray(payload.length - 16)
  const ciphertext = payload.subarray(12, payload.length - 16)
  const algorithm = aesKey.length === 32 ? 'aes-256-gcm' : 'aes-128-gcm'
  const decipher = crypto.createDecipheriv(algorithm, aesKey, nonce)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
}

export function decryptChromeValue(value, { platform = process.platform, keyInfo = {} } = {}) {
  const buffer = Buffer.isBuffer(value) ? value : Buffer.from(value ?? '')
  if (buffer.length < 3) return buffer.toString('utf8')
  const prefix = buffer.subarray(0, 3).toString('latin1')
  if (!['v10', 'v11', 'v20'].includes(prefix)) return buffer.toString('utf8')
  const payload = buffer.subarray(3)

  if (platform === 'win32') {
    if (!keyInfo.aesKey) return null
    try { return decryptGcm(payload, keyInfo.aesKey) } catch { return null }
  }

  if (!keyInfo.password) return null
  const iterations = platform === 'darwin' ? 1003 : 1
  try {
    return decryptCbc(payload, keyInfo.password, iterations)
  } catch {
    try { return decryptGcm(payload, deriveCbcKey(keyInfo.password, iterations)) } catch { return null }
  }
}

function cookieFileFor(profilePath) {
  const candidates = [
    path.join(profilePath, 'Network', 'Cookies'),
    path.join(profilePath, 'Cookies'),
  ]
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null
}

function copyDatabase(source) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-chrome-'))
  const target = path.join(tempDir, 'Cookies')
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const candidate = `${source}${suffix}`
    if (fs.existsSync(candidate)) fs.copyFileSync(candidate, `${target}${suffix}`)
  }
  return { target, tempDir }
}

const COOKIE_QUERY = `select host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, last_access_utc, samesite
  from cookies where host_key in ${INSTAGRAM_HOSTS}`

function queryRows(db) {
  const statement = db.prepare(COOKIE_QUERY)
  statement.setReadBigInts(true)
  return statement.all()
}

function readRows(file) {
  let db
  let tempDir = null
  try {
    db = new DatabaseSync(file, { readOnly: true })
    return queryRows(db)
  } catch {
    const copy = copyDatabase(file)
    tempDir = copy.tempDir
    db = new DatabaseSync(copy.target, { readOnly: true })
    return queryRows(db)
  } finally {
    try { db?.close() } catch { /* ignore */ }
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

function sameSite(value) {
  const numeric = Number(value)
  if (numeric === 0) return 'None'
  if (numeric === 1) return 'Lax'
  if (numeric === 2) return 'Strict'
  return undefined
}

function rowsToSession(rows, { platform, keyInfo }) {
  const latest = new Map()
  let sessionRow = null
  for (const row of rows) {
    if (!WANTED_COOKIES.includes(row.name)) continue
    const expiry = chromeTimeToMs(row.expires_utc)
    if (expiry > 0 && expiry <= Date.now()) continue
    const lastAccessed = chromeTimeToMs(row.last_access_utc)
    if (row.name === 'sessionid' && (!sessionRow || lastAccessed > sessionRow.lastAccessed || (lastAccessed === sessionRow.lastAccessed && expiry > sessionRow.expiry))) {
      sessionRow = { expiry, lastAccessed }
    }
    let value = typeof row.value === 'string' ? row.value : ''
    if (!value && row.encrypted_value) {
      try {
        value = decryptChromeValue(row.encrypted_value, { platform, keyInfo }) ?? ''
      } catch {
        value = ''
      }
    }
    if (!value) continue
    const current = latest.get(row.name)
    if (!current || lastAccessed > current.lastAccessed || (lastAccessed === current.lastAccessed && expiry > current.expiry)) {
      latest.set(row.name, {
        value,
        expiry,
        lastAccessed,
        domain: String(row.host_key || '.instagram.com'),
        path: String(row.path || '/'),
        secure: Boolean(row.is_secure),
        httpOnly: Boolean(row.is_httponly),
        sameSite: sameSite(row.samesite),
      })
    }
  }

  const session = latest.get('sessionid')
  if (!session) {
    if (sessionRow) {
      return {
        cookies: [],
        expiresAt: sessionRow.expiry > 0 ? sessionRow.expiry : null,
        lastAccessed: sessionRow.lastAccessed,
        profileOnly: true,
      }
    }
    return null
  }
  const cookies = [...latest.entries()].map(([name, entry]) => ({
    name,
    value: entry.value,
    domain: entry.domain,
    path: entry.path,
    secure: entry.secure,
    httpOnly: entry.httpOnly,
    ...(entry.sameSite ? { sameSite: entry.sameSite } : {}),
    ...(entry.expiry > 0 ? { expires: Math.floor(entry.expiry / 1000) } : {}),
  }))
  return {
    cookies,
    expiresAt: session.expiry > 0 ? session.expiry : null,
    lastAccessed: session.lastAccessed,
    profileOnly: false,
  }
}

export function findChromeSession({ platform = process.platform, home = os.homedir(), env = process.env } = {}) {
  let best = null
  const seen = new Set()
  for (const definition of chromeBrowserDefinitions({ platform, home, env })) {
    for (const root of definition.roots) {
      if (!fs.existsSync(root)) continue
      const profiles = new Set([root])
      try {
        for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
          if (entry.isDirectory()) profiles.add(path.join(root, entry.name))
        }
      } catch {
        // Another browser profile may still be readable.
      }
      const readable = []
      for (const profilePath of profiles) {
        const cookieFile = cookieFileFor(profilePath)
        if (cookieFile && !seen.has(cookieFile)) readable.push({ profilePath, cookieFile })
      }
      if (readable.length === 0) continue
      const keyInfo = keyInfoFor(definition, root, platform)
      for (const { profilePath, cookieFile } of readable) {
        seen.add(cookieFile)
        try {
          const rows = readRows(cookieFile)
          const result = rowsToSession(rows, { platform, keyInfo })
          if (!result) continue
          const executablePath = definition.executables.find((candidate) => fs.existsSync(candidate)) ?? null
          const profile = definition.id === 'opera' || profilePath === root
            ? null
            : { userDataRoot: root, profilePath, profileDirectory: path.basename(profilePath), executablePath }
          if (result.profileOnly && !profile) continue
          if (!best || (result.lastAccessed ?? 0) > (best.lastAccessed ?? 0) || ((result.lastAccessed ?? 0) === (best.lastAccessed ?? 0) && (result.expiresAt ?? 0) > (best.expiresAt ?? 0))) {
            best = {
              ...result,
              source: 'chrome',
              browser: 'chrome',
              browserName: definition.name,
              profileName: path.basename(profilePath),
              mode: result.profileOnly ? 'profile' : 'cookies',
              profile,
            }
          }
        } catch {
          // Another browser profile may still be readable.
        }
      }
    }
  }
  return best
}
