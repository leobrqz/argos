import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('playwright', () => ({
  firefox: { launchPersistentContext: vi.fn() },
  chromium: { launchPersistentContext: vi.fn() },
}))

import { chromium } from 'playwright'
import { scanInstagram } from './instagram.mjs'

let temporary
afterEach(() => {
  if (temporary) fs.rmSync(temporary, { recursive: true, force: true })
  temporary = null
  vi.clearAllMocks()
})

describe('Chrome scan browser', () => {
  it('uses the copied Chrome profile when cookies are app-bound protected', async () => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-instagram-browser-'))
    const userDataRoot = path.join(temporary, 'User Data')
    const profilePath = path.join(userDataRoot, 'Default')
    fs.mkdirSync(path.join(profilePath, 'Network'), { recursive: true })
    fs.writeFileSync(path.join(userDataRoot, 'Local State'), '{}')
    fs.writeFileSync(path.join(profilePath, 'Network', 'Cookies'), 'cookies')
    let copiedProfile = ''
    vi.mocked(chromium.launchPersistentContext).mockImplementation(async (directory) => {
      copiedProfile = String(directory)
      expect(fs.existsSync(path.join(copiedProfile, 'Default', 'Network', 'Cookies'))).toBe(true)
      expect(fs.existsSync(path.join(copiedProfile, 'Local State'))).toBe(true)
      throw new Error('stop after launch')
    })
    await expect(scanInstagram({
      username: 'argos_test',
      limit: 10,
      cookies: [],
      browser: 'chrome',
      profile: {
        userDataRoot,
        profilePath,
        profileDirectory: 'Default',
        executablePath: 'C:\Chrome\chrome.exe',
      },
    })).rejects.toThrow(/Não consegui abrir o navegador/)
    expect(chromium.launchPersistentContext).toHaveBeenCalledOnce()
    const options = vi.mocked(chromium.launchPersistentContext).mock.calls[0][1]
    expect(options?.executablePath).toBe('C:\Chrome\chrome.exe')
    expect(options?.args).toContain('--profile-directory=Default')
    expect(fs.existsSync(copiedProfile)).toBe(false)
  })

  it('rejects a protected Chrome profile without an installed browser', async () => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-instagram-browser-'))
    const userDataRoot = path.join(temporary, 'User Data')
    const profilePath = path.join(userDataRoot, 'Default')
    fs.mkdirSync(path.join(profilePath, 'Network'), { recursive: true })
    fs.writeFileSync(path.join(userDataRoot, 'Local State'), '{}')
    fs.writeFileSync(path.join(profilePath, 'Network', 'Cookies'), 'cookies')
    await expect(scanInstagram({
      username: 'argos_test',
      limit: 10,
      cookies: [],
      browser: 'chrome',
      profile: { userDataRoot, profilePath, profileDirectory: 'Default', executablePath: null },
    })).rejects.toThrow(/proteção de cookies/)
    expect(chromium.launchPersistentContext).not.toHaveBeenCalled()
  })
})
