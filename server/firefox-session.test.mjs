import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { findFirefoxSession, firefoxProfileRoots, profilesIniPaths } from './firefox-session.mjs'

let temporary
afterEach(() => {
  if (temporary) fs.rmSync(temporary, { recursive: true, force: true })
  temporary = null
})

function homeDir() {
  temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-firefox-session-'))
  return temporary
}

function createProfile(profilePath, { sessionExpiry = Math.floor(Date.now() / 1000) + 3600, sessionValue = 'sessionid-value-1234567890' } = {}) {
  fs.mkdirSync(profilePath, { recursive: true })
  const db = new DatabaseSync(path.join(profilePath, 'cookies.sqlite'))
  db.exec('CREATE TABLE moz_cookies (name TEXT, value TEXT, expiry INTEGER, lastAccessed INTEGER, host TEXT)')
  const insert = db.prepare('INSERT INTO moz_cookies (name, value, expiry, lastAccessed, host) VALUES (?, ?, ?, ?, ?)')
  const now = Date.now()
  insert.run('sessionid', sessionValue, sessionExpiry, now, '.instagram.com')
  insert.run('csrftoken', 'csrf-value', sessionExpiry, now, '.instagram.com')
  db.close()
}

describe('Firefox profile roots', () => {
  it('covers standard, Snap and Flatpak Linux profiles', () => {
    const home = '/home/argos'
    const roots = firefoxProfileRoots({ platform: 'linux', home, env: { SNAP_USER_COMMON: '/home/argos/snap/firefox/common', XDG_DATA_HOME: '/home/argos/.local/share' } })
    expect(roots).toContain(path.join(home, '.mozilla', 'firefox'))
    expect(roots).toContain(path.join(home, 'snap', 'firefox', 'common', '.mozilla', 'firefox'))
    expect(roots).toContain(path.join(home, '.var', 'app', 'org.mozilla.firefox', '.mozilla', 'firefox'))
    expect(roots).toContain(path.join('/home/argos/snap/firefox/common', '.mozilla', 'firefox'))
    expect(roots).toContain(path.join('/home/argos/.local/share', 'mozilla', 'firefox'))
  })

  it('covers Windows and macOS default roots', () => {
    const windows = firefoxProfileRoots({ platform: 'win32', home: 'C:\Users\Argos', env: { APPDATA: 'C:\Users\Argos\AppData\Roaming' } })
    expect(windows[0]).toBe(path.join('C:\Users\Argos\AppData\Roaming', 'Mozilla', 'Firefox', 'Profiles'))
    const mac = firefoxProfileRoots({ platform: 'darwin', home: '/Users/argos', env: {} })
    expect(mac[0]).toBe(path.join('/Users/argos', 'Library', 'Application Support', 'Firefox', 'Profiles'))
  })

  it('reads custom absolute profile paths from profiles.ini', () => {
    const home = homeDir()
    const root = path.join(home, '.mozilla', 'firefox')
    const custom = path.join(home, 'custom-firefox-profile')
    fs.mkdirSync(root, { recursive: true })
    fs.writeFileSync(path.join(root, 'profiles.ini'), `[Profile0]\nName=Custom\nIsRelative=0\nPath=${custom}\n`)
    expect(profilesIniPaths(root, home)).toContain(custom)
  })
})

describe('Firefox session discovery', () => {
  it('finds the standard Linux profile and returns Playwright cookies', () => {
    const home = homeDir()
    const profile = path.join(home, '.mozilla', 'firefox', 'abc.default-release')
    createProfile(profile)
    const session = findFirefoxSession({ platform: 'linux', home, env: {} })
    expect(session).toMatchObject({ source: 'firefox', profileName: 'abc.default-release' })
    expect(session.cookies.find((cookie) => cookie.name === 'sessionid')?.value).toBe('sessionid-value-1234567890')
    expect(session.cookies.find((cookie) => cookie.name === 'sessionid')?.httpOnly).toBe(true)
  })

  it('finds Snap and Flatpak profiles', () => {
    const snapHome = homeDir()
    createProfile(path.join(snapHome, 'snap', 'firefox', 'common', '.mozilla', 'firefox', 'snap.default'))
    expect(findFirefoxSession({ platform: 'linux', home: snapHome, env: {} })?.profileName).toBe('snap.default')

    const flatpakHome = homeDir()
    createProfile(path.join(flatpakHome, '.var', 'app', 'org.mozilla.firefox', '.mozilla', 'firefox', 'flatpak.default'))
    expect(findFirefoxSession({ platform: 'linux', home: flatpakHome, env: {} })?.profileName).toBe('flatpak.default')
  })

  it('finds a custom profile declared in profiles.ini', () => {
    const home = homeDir()
    const root = path.join(home, '.mozilla', 'firefox')
    const custom = path.join(home, 'custom-firefox-profile')
    fs.mkdirSync(root, { recursive: true })
    createProfile(custom)
    fs.writeFileSync(path.join(root, 'profiles.ini'), `[Profile0]\nName=Custom\nIsRelative=0\nPath=${custom}\n`)
    expect(findFirefoxSession({ platform: 'linux', home, env: {} })?.profileName).toBe('custom-firefox-profile')
  })

  it('ignores expired sessions and empty homes', () => {
    const home = homeDir()
    createProfile(path.join(home, '.mozilla', 'firefox', 'expired.default'), { sessionExpiry: Math.floor(Date.now() / 1000) - 60 })
    expect(findFirefoxSession({ platform: 'linux', home, env: {} })).toBeNull()
    expect(findFirefoxSession({ platform: 'linux', home: path.join(home, 'missing'), env: {} })).toBeNull()
  })
})
