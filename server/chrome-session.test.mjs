import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { chromeBrowserDefinitions, chromeTimeToMs, findChromeSession } from './chrome-session.mjs'
import { findBrowserSession, pickSession } from './browser-session.mjs'

let temporary
afterEach(() => {
  if (temporary) fs.rmSync(temporary, { recursive: true, force: true })
  temporary = null
})

function homeDir() {
  temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-chrome-session-'))
  return temporary
}

function chromeTimeFromMs(value) {
  return Math.round((value + 11644473600000) * 1000)
}

function encryptLinux(value, password = 'peanuts') {
  const key = crypto.pbkdf2Sync(password, 'saltysalt', 1, 16, 'sha1')
  const cipher = crypto.createCipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '))
  return Buffer.concat([Buffer.from('v10'), cipher.update(value, 'utf8'), cipher.final()])
}

function createChromeProfile(profilePath, { sessionValue = 'sessionid-value-1234567890', encrypted = true, expiry = chromeTimeFromMs(Date.now() + 3600_000), lastAccessed = chromeTimeFromMs(Date.now()), encrypt = encryptLinux } = {}) {
  fs.mkdirSync(path.join(profilePath, 'Network'), { recursive: true })
  const db = new DatabaseSync(path.join(profilePath, 'Network', 'Cookies'))
  db.exec(`CREATE TABLE cookies (
    host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT,
    expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, last_access_utc INTEGER, samesite INTEGER
  )`)
  const insert = db.prepare('INSERT INTO cookies (host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, last_access_utc, samesite) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  insert.run('.instagram.com', 'sessionid', encrypted ? '' : sessionValue, encrypted ? encrypt(sessionValue) : null, '/', expiry, 1, 1, lastAccessed, 1)
  insert.run('.instagram.com', 'csrftoken', 'csrf-value', null, '/', expiry, 1, 0, lastAccessed, 1)
  db.close()
}

function createFirefoxProfile(profilePath, { lastAccessed = Date.now() } = {}) {
  fs.mkdirSync(profilePath, { recursive: true })
  const db = new DatabaseSync(path.join(profilePath, 'cookies.sqlite'))
  db.exec('CREATE TABLE moz_cookies (name TEXT, value TEXT, expiry INTEGER, lastAccessed INTEGER, host TEXT)')
  const insert = db.prepare('INSERT INTO moz_cookies (name, value, expiry, lastAccessed, host) VALUES (?, ?, ?, ?, ?)')
  const expiry = Math.floor(Date.now() / 1000) + 3600
  insert.run('sessionid', 'firefox-session-value-1234567890', expiry, lastAccessed, '.instagram.com')
  insert.run('csrftoken', 'firefox-csrf', expiry, lastAccessed, '.instagram.com')
  db.close()
}

describe('Chrome browser definitions', () => {
  it('covers Chrome, Chromium, Edge, Brave, Vivaldi and Opera on each platform', () => {
    const windows = chromeBrowserDefinitions({ platform: 'win32', home: 'C:\\Users\\Argos', env: { LOCALAPPDATA: 'C:\\Users\\Argos\\AppData\\Local', APPDATA: 'C:\\Users\\Argos\\AppData\\Roaming' } })
    expect(windows.map((item) => item.name)).toEqual(['Chrome', 'Chromium', 'Edge', 'Brave', 'Vivaldi', 'Opera'])
    expect(windows[0].roots[0]).toBe(path.join('C:\\Users\\Argos\\AppData\\Local', 'Google', 'Chrome', 'User Data'))
    const linux = chromeBrowserDefinitions({ platform: 'linux', home: '/home/argos', env: { XDG_CONFIG_HOME: '/home/argos/.config' } })
    expect(linux[0].roots).toContain(path.join('/home/argos/.config', 'google-chrome'))
    expect(linux[1].roots).toContain(path.join('/home/argos', 'snap', 'chromium', 'common', 'chromium'))
    expect(linux[3].roots).toContain(path.join('/home/argos/.config', 'BraveSoftware', 'Brave-Browser'))
    const mac = chromeBrowserDefinitions({ platform: 'darwin', home: '/Users/argos', env: {} })
    expect(mac[0].roots[0]).toBe(path.join('/Users/argos', 'Library', 'Application Support', 'Google', 'Chrome'))
  })

  it('converts Chrome timestamps from 1601 to Unix milliseconds', () => {
    expect(chromeTimeToMs(chromeTimeFromMs(0))).toBe(0)
    expect(chromeTimeToMs(0)).toBe(0)
    expect(chromeTimeToMs(chromeTimeFromMs(1700000000000))).toBe(1700000000000)
  })
})

describe('Chrome session discovery', () => {
  it('decrypts a Linux v10 cookie and finds the session', () => {
    const home = homeDir()
    createChromeProfile(path.join(home, '.config', 'google-chrome', 'Default'))
    const session = findChromeSession({ platform: 'linux', home, env: { XDG_CONFIG_HOME: path.join(home, '.config') } })
    expect(session).toMatchObject({ source: 'chrome', browser: 'chrome', browserName: 'Chrome', profileName: 'Default', mode: 'cookies' })
    expect(session.profile).toMatchObject({ profileDirectory: 'Default' })
    expect(session.cookies.find((cookie) => cookie.name === 'sessionid')?.value).toBe('sessionid-value-1234567890')
    expect(session.cookies.find((cookie) => cookie.name === 'sessionid')?.httpOnly).toBe(true)
  })

  it('keeps a profile-only Chrome session when cookies are protected by app-bound encryption', () => {
    const home = homeDir()
    createChromeProfile(path.join(home, '.config', 'google-chrome', 'Default'), { encrypt: () => Buffer.concat([Buffer.from('v20'), crypto.randomBytes(48)]) })
    const session = findChromeSession({ platform: 'linux', home, env: { XDG_CONFIG_HOME: path.join(home, '.config') } })
    expect(session).toMatchObject({ browserName: 'Chrome', mode: 'profile' })
    expect(session.cookies).toEqual([])
    expect(session.profile).toMatchObject({ userDataRoot: path.join(home, '.config', 'google-chrome'), profileDirectory: 'Default' })
  })

  it('finds Chromium, Edge and Brave profiles with their names', () => {
    const home = homeDir()
    createChromeProfile(path.join(home, '.config', 'BraveSoftware', 'Brave-Browser', 'Profile 1'))
    const session = findChromeSession({ platform: 'linux', home, env: { XDG_CONFIG_HOME: path.join(home, '.config') } })
    expect(session).toMatchObject({ browserName: 'Brave', profileName: 'Profile 1' })
  })

  it('accepts plaintext cookies and rejects expired sessions', () => {
    const home = homeDir()
    createChromeProfile(path.join(home, '.config', 'chromium', 'Default'), { encrypted: false })
    expect(findChromeSession({ platform: 'linux', home, env: { XDG_CONFIG_HOME: path.join(home, '.config') } })?.browserName).toBe('Chromium')

    const expiredHome = homeDir()
    createChromeProfile(path.join(expiredHome, '.config', 'google-chrome', 'Default'), { expiry: chromeTimeFromMs(Date.now() - 60_000) })
    expect(findChromeSession({ platform: 'linux', home: expiredHome, env: { XDG_CONFIG_HOME: path.join(expiredHome, '.config') } })).toBeNull()
  })

  it.skipIf(process.platform !== 'win32')('decrypts a Windows DPAPI/AES-GCM cookie', () => {
    const home = homeDir()
    const local = path.join(home, 'LocalAppData')
    const root = path.join(local, 'Google', 'Chrome', 'User Data')
    const key = crypto.randomBytes(32)
    const powershell = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const protectedKey = execFileSync(powershell, [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      'Add-Type -AssemblyName System.Security; $k=[Convert]::FromBase64String($env:ARGOS_TEST_KEY); $p=[System.Security.Cryptography.ProtectedData]::Protect($k,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser); [Convert]::ToBase64String($p)',
    ], { encoding: 'utf8', env: { ...process.env, ARGOS_TEST_KEY: key.toString('base64') }, windowsHide: true }).trim()
    fs.mkdirSync(root, { recursive: true })
    const encryptedKey = Buffer.concat([Buffer.from('DPAPI'), Buffer.from(protectedKey, 'base64')]).toString('base64')
    fs.writeFileSync(path.join(root, 'Local State'), JSON.stringify({ os_crypt: { encrypted_key: encryptedKey } }))
    const encrypt = (value) => {
      const nonce = crypto.randomBytes(12)
      const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce)
      const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
      return Buffer.concat([Buffer.from('v10'), nonce, ciphertext, cipher.getAuthTag()])
    }
    createChromeProfile(path.join(root, 'Default'), { encrypt })
    const session = findChromeSession({ platform: 'win32', home, env: { LOCALAPPDATA: local, APPDATA: path.join(home, 'AppData', 'Roaming') } })
    expect(session).toMatchObject({ browserName: 'Chrome' })
    expect(session.cookies.find((cookie) => cookie.name === 'sessionid')?.value).toBe('sessionid-value-1234567890')
  })
})

describe('Browser session selection', () => {
  it('picks the most recently used browser session', () => {
    const firefox = { source: 'firefox', lastAccessed: 100, expiresAt: 500 }
    const chrome = { source: 'chrome', lastAccessed: 200, expiresAt: 400 }
    expect(pickSession([firefox, chrome]).source).toBe('chrome')
    expect(pickSession([{ ...firefox, lastAccessed: 300 }, chrome]).source).toBe('firefox')
    expect(pickSession([])).toBeNull()
  })

  it('detects Firefox and Chrome in the same home and selects the newest', () => {
    const home = homeDir()
    createFirefoxProfile(path.join(home, '.mozilla', 'firefox', 'firefox.default'), { lastAccessed: Date.now() - 60_000 })
    createChromeProfile(path.join(home, '.config', 'google-chrome', 'Default'), { lastAccessed: chromeTimeFromMs(Date.now()) })
    expect(findBrowserSession({ platform: 'linux', home, env: { XDG_CONFIG_HOME: path.join(home, '.config') } })?.browserName).toBe('Chrome')
  })
})
