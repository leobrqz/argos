import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { createUpdateService, detectUpdateMode } from './update-service.mjs'

const version = '1.1.0'
const release = {
  tag_name: 'v1.2.0',
  html_url: 'https://github.com/leobrqz/argos/releases/tag/v1.2.0',
  draft: false,
  prerelease: false,
  body: 'Notas da versão 1.2.0.',
  published_at: '2026-12-07T12:00:00Z',
  assets: [
    { name: 'Argos-Windows-x64.zip', size: 1234, browser_download_url: 'https://github.com/leobrqz/argos/releases/download/v1.2.0/Argos-Windows-x64.zip' },
    { name: 'argos-release.json', size: 456, browser_download_url: 'https://github.com/leobrqz/argos/releases/download/v1.2.0/argos-release.json' },
    { name: 'SHA256SUMS.txt', size: 200, browser_download_url: 'https://github.com/leobrqz/argos/releases/download/v1.2.0/SHA256SUMS.txt' },
  ],
}

let temporary
afterEach(() => {
  if (temporary) fs.rmSync(temporary, { recursive: true, force: true })
  temporary = null
})

function makeApp({ rootName = 'portable', installed = false } = {}) {
  temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-update-service-'))
  const root = path.join(temporary, rootName)
  const appRoot = path.join(root, 'app')
  fs.mkdirSync(path.join(appRoot, 'runtime'), { recursive: true })
  fs.mkdirSync(path.join(appRoot, 'server'), { recursive: true })
  fs.mkdirSync(path.join(appRoot, 'dist'), { recursive: true })
  fs.writeFileSync(path.join(appRoot, 'runtime', 'node.exe'), '')
  fs.writeFileSync(path.join(appRoot, 'server', 'index.mjs'), '')
  fs.writeFileSync(path.join(appRoot, 'dist', 'index.html'), '<!doctype html>')
  fs.writeFileSync(path.join(appRoot, 'package.json'), JSON.stringify({ version }))
  if (installed) {
    fs.mkdirSync(path.join(root, 'bin'), { recursive: true })
    fs.writeFileSync(path.join(root, 'bin', 'argos-server.cmd'), '@echo off\r\n')
  } else {
    fs.writeFileSync(path.join(root, 'argos-server.cmd'), '@echo off\r\n')
  }
  return { root, appRoot, dataDir: path.join(root, 'data') }
}

function response(payload, status = 200) {
  return new Response(typeof payload === 'string' ? payload : JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

describe('update mode detection', () => {
  it('recognizes a portable Windows package', () => {
    const { root, appRoot, dataDir } = makeApp()
    expect(detectUpdateMode({ appRoot, dataDir, platform: 'win32', env: {} })).toMatchObject({
      mode: 'portable',
      canCheck: true,
      canApply: true,
      installRoot: root,
    })
  })

  it('recognizes an installed package with bin wrappers', () => {
    const { root, appRoot, dataDir } = makeApp({ installed: true })
    expect(detectUpdateMode({ appRoot, dataDir, platform: 'win32', env: {} })).toMatchObject({
      mode: 'installed',
      canCheck: true,
      canApply: true,
      installRoot: root,
    })
  })

  it('does not apply updates in a development checkout', () => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-update-service-'))
    const appRoot = path.join(temporary, 'app')
    fs.mkdirSync(path.join(appRoot, 'server'), { recursive: true })
    fs.writeFileSync(path.join(appRoot, 'server', 'index.mjs'), '')
    expect(detectUpdateMode({ appRoot, dataDir: path.join(temporary, 'data'), platform: 'win32', env: {} })).toMatchObject({
      mode: 'development',
      canCheck: true,
      canApply: false,
    })
  })

  it('disables checks in file mode and Docker', () => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-update-service-'))
    const checkout = path.join(temporary, 'app')
    fs.mkdirSync(path.join(checkout, 'server'), { recursive: true })
    fs.writeFileSync(path.join(checkout, 'server', 'index.mjs'), '')
    expect(detectUpdateMode({ appRoot: checkout, dataDir: path.join(temporary, 'data'), platform: 'win32', env: { ARGOS_FILE_MODE: '1' } }).mode).toBe('file')
    const { appRoot, dataDir } = makeApp()
    expect(detectUpdateMode({ appRoot, dataDir, platform: 'win32', env: { ARGOS_DOCKER: '1' } }).mode).toBe('docker')
    expect(detectUpdateMode({ appRoot, dataDir, platform: 'win32', env: { ARGOS_DISABLE_UPDATE: '1' } }).mode).toBe('disabled')
    expect(detectUpdateMode({ appRoot, dataDir, platform: 'win32', env: { ARGOS_FILE_MODE: '1' } })).toMatchObject({
      mode: 'portable',
      canApply: true,
    })
  })

  it('refuses to apply when the data directory is inside the app', () => {
    const { appRoot } = makeApp()
    const result = detectUpdateMode({ appRoot, dataDir: path.join(appRoot, 'data'), platform: 'win32', env: {} })
    expect(result.canApply).toBe(false)
    expect(result.reason).toMatch(/dados/)
  })
})

describe('update service', () => {
  it('checks the official release and exposes the candidate', async () => {
    const { appRoot, dataDir } = makeApp()
    const service = createUpdateService({
      appRoot,
      dataDir,
      currentVersion: version,
      platform: 'win32',
      arch: 'x64',
      env: {},
      startAutomatically: false,
      fetchImpl: async () => response(release),
    })
    const snapshot = await service.check()
    expect(snapshot).toMatchObject({
      status: 'available',
      currentVersion: version,
      availableVersion: '1.2.0',
      mode: 'portable',
      canCheck: true,
      canApply: true,
      downloaded: false,
    })
    expect(snapshot.notes).toContain('Notas da versão')
    expect(snapshot.releaseUrl).toBe('https://github.com/leobrqz/argos/releases/tag/v1.2.0')
  })

  it('reports up to date when the current version is not older', async () => {
    const { appRoot, dataDir } = makeApp()
    const service = createUpdateService({
      appRoot,
      dataDir,
      currentVersion: '1.2.0',
      platform: 'win32',
      arch: 'x64',
      env: {},
      startAutomatically: false,
      fetchImpl: async () => response(release),
    })
    expect((await service.check()).status).toBe('upToDate')
  })

  it('maps GitHub rate limits to a readable state', async () => {
    const { appRoot, dataDir } = makeApp()
    const service = createUpdateService({
      appRoot,
      dataDir,
      currentVersion: version,
      platform: 'win32',
      arch: 'x64',
      env: {},
      startAutomatically: false,
      fetchImpl: async () => response({ message: 'rate limited' }, 429),
    })
    const snapshot = await service.check()
    expect(snapshot.status).toBe('error')
    expect(snapshot.error).toMatchObject({ code: 'rate_limited' })
  })

  it('requires a verified download before applying', async () => {
    const { appRoot, dataDir } = makeApp()
    const service = createUpdateService({
      appRoot,
      dataDir,
      currentVersion: version,
      platform: 'win32',
      arch: 'x64',
      env: {},
      startAutomatically: false,
      fetchImpl: async () => response(release),
    })
    await expect(service.apply()).rejects.toThrow(/Baixe e verifique/)
  })

  it.skipIf(process.platform !== 'win32')('downloads, verifies and extracts a real release package', async () => {
    const { root, appRoot, dataDir } = makeApp()
    const staging = path.join(temporary, 'new-package')
    const newApp = path.join(staging, 'app')
    fs.mkdirSync(path.join(newApp, 'runtime'), { recursive: true })
    fs.mkdirSync(path.join(newApp, 'server'), { recursive: true })
    fs.mkdirSync(path.join(newApp, 'dist'), { recursive: true })
    fs.writeFileSync(path.join(newApp, 'runtime', 'node.exe'), 'runtime')
    fs.writeFileSync(path.join(newApp, 'server', 'index.mjs'), 'server')
    fs.writeFileSync(path.join(newApp, 'dist', 'index.html'), '<!doctype html>')
    fs.writeFileSync(path.join(newApp, 'package.json'), JSON.stringify({ version: '1.2.0' }))
    fs.writeFileSync(path.join(newApp, 'marcador.txt'), 'nova versão')
    const zip = path.join(temporary, 'Argos-Windows-x64.zip')
    const tar = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'tar.exe')
    execFileSync(tar, ['-a', '-c', '-f', zip, '-C', staging, '.'])
    const bytes = fs.readFileSync(zip)
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex')
    const manifestText = JSON.stringify({
      format: 'argos-release',
      name: 'argos',
      version: '1.2.0',
      artifacts: [{ platform: 'win32-x64', name: 'Argos-Windows-x64.zip', bytes: bytes.length, sha256 }],
    })
    const packageUrl = 'https://github.com/leobrqz/argos/releases/download/v1.2.0/Argos-Windows-x64.zip'
    const manifestUrl = 'https://github.com/leobrqz/argos/releases/download/v1.2.0/argos-release.json'
    const feed = {
      ...release,
      assets: [
        { name: 'Argos-Windows-x64.zip', size: bytes.length, browser_download_url: packageUrl },
        { name: 'argos-release.json', size: Buffer.byteLength(manifestText), browser_download_url: manifestUrl },
      ],
    }
    const service = createUpdateService({
      appRoot,
      dataDir,
      currentVersion: version,
      platform: 'win32',
      arch: 'x64',
      env: {},
      startAutomatically: false,
      fetchImpl: async (url) => {
        if (url === 'https://api.github.com/repos/leobrqz/argos/releases/latest') return response(feed)
        if (url === manifestUrl) return response(manifestText)
        if (url === packageUrl) return new Response(bytes, { status: 200 })
        throw new Error(`URL inesperada no teste: ${url}`)
      },
    })
    await service.check()
    expect(service.snapshot().status).toBe('available')
    service.download()
    const deadline = Date.now() + 10000
    while (Date.now() < deadline && !['downloaded', 'error'].includes(service.snapshot().status)) {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    const snapshot = service.snapshot()
    expect(snapshot.status).toBe('downloaded')
    expect(snapshot.downloaded).toBe(true)
    const updates = path.join(root, '.updates')
    const work = fs.readdirSync(updates).find((name) => name.startsWith('1.2.0-'))
    expect(work).toBeTruthy()
    expect(fs.readFileSync(path.join(updates, work, 'extract', 'app', 'marcador.txt'), 'utf8')).toBe('nova versão')
    service.dispose()
  })

  it('does not allow download in development', () => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-update-service-'))
    const appRoot = path.join(temporary, 'app')
    fs.mkdirSync(path.join(appRoot, 'server'), { recursive: true })
    fs.writeFileSync(path.join(appRoot, 'server', 'index.mjs'), '')
    const service = createUpdateService({
      appRoot,
      dataDir: path.join(temporary, 'data'),
      currentVersion: version,
      platform: 'win32',
      arch: 'x64',
      env: {},
      startAutomatically: false,
      fetchImpl: async () => response(release),
    })
    expect(service.snapshot().mode).toBe('development')
    expect(service.snapshot().canApply).toBe(false)
  })
})
