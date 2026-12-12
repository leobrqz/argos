import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  UpdateError,
  compareVersions,
  isNewerVersion,
  isPathInside,
  normalizeRelease,
  parseChecksums,
  parseStableVersion,
  platformAssetName,
  platformKey,
  renderPosixApplyScript,
  renderWindowsApplyLauncher,
  renderWindowsApplyScript,
  safePowerShellString,
  sha256File,
  validateManifest,
} from './update-core.mjs'

const version = '1.1.0'
const release = {
  tag_name: 'v1.2.0',
  html_url: 'https://github.com/leobrqz/argos/releases/tag/v1.2.0',
  draft: false,
  prerelease: false,
  body: '## Novidades\n\n- Atualização automática.',
  published_at: '2026-12-07T12:00:00Z',
  assets: [
    {
      name: 'Argos-Windows-x64.zip',
      size: 1234,
      browser_download_url: 'https://github.com/leobrqz/argos/releases/download/v1.2.0/Argos-Windows-x64.zip',
    },
    {
      name: 'argos-release.json',
      size: 456,
      browser_download_url: 'https://github.com/leobrqz/argos/releases/download/v1.2.0/argos-release.json',
    },
    {
      name: 'SHA256SUMS.txt',
      size: 200,
      browser_download_url: 'https://github.com/leobrqz/argos/releases/download/v1.2.0/SHA256SUMS.txt',
    },
  ],
}

const manifest = {
  format: 'argos-release',
  name: 'argos',
  version: '1.2.0',
  platform: 'win32-x64',
  artifacts: [
    {
      platform: 'win32-x64',
      name: 'Argos-Windows-x64.zip',
      bytes: 1234,
      sha256: 'a'.repeat(64),
    },
  ],
}

describe('update version helpers', () => {
  it('parses stable versions and compares them', () => {
    expect(parseStableVersion('v1.2.3')).toEqual([1, 2, 3])
    expect(parseStableVersion('1.2')).toBeNull()
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0)
    expect(compareVersions('1.2.4', '1.2.3')).toBe(1)
    expect(compareVersions('1.1.9', '1.2.0')).toBe(-1)
    expect(isNewerVersion('2.0.0', '1.9.9')).toBe(true)
    expect(isNewerVersion('1.9.9', '2.0.0')).toBe(false)
  })

  it('maps supported platforms and assets', () => {
    expect(platformKey('win32', 'x64')).toBe('win32-x64')
    expect(platformKey('linux', 'x64')).toBe('linux-x64')
    expect(platformKey('darwin', 'arm64')).toBeNull()
    expect(platformAssetName('win32-x64')).toBe('Argos-Windows-x64.zip')
    expect(platformAssetName('linux-x64')).toBe('Argos-Linux-x64.tar.gz')
  })
})

describe('release metadata', () => {
  it('selects the official Windows package and keeps release notes', () => {
    const candidate = normalizeRelease(release, { currentVersion: version, platform: 'win32', arch: 'x64' })
    expect(candidate).toMatchObject({
      version: '1.2.0',
      tag: 'v1.2.0',
      platform: 'win32-x64',
      releaseUrl: 'https://github.com/leobrqz/argos/releases/tag/v1.2.0',
      notes: '## Novidades\n\n- Atualização automática.',
    })
    expect(candidate.package.name).toBe('Argos-Windows-x64.zip')
    expect(candidate.manifest.name).toBe('argos-release.json')
    expect(candidate.checksums.name).toBe('SHA256SUMS.txt')
  })

  it('does not offer the same or an older version', () => {
    expect(normalizeRelease(release, { currentVersion: '1.2.0', platform: 'win32', arch: 'x64' })).toBeNull()
    expect(normalizeRelease(release, { currentVersion: '1.3.0', platform: 'win32', arch: 'x64' })).toBeNull()
  })

  it('rejects drafts, prereleases, foreign URLs and malformed tags', () => {
    expect(() => normalizeRelease({ ...release, draft: true }, { currentVersion: version, platform: 'win32', arch: 'x64' })).toThrow(UpdateError)
    expect(() => normalizeRelease({ ...release, prerelease: true }, { currentVersion: version, platform: 'win32', arch: 'x64' })).toThrow(UpdateError)
    expect(() => normalizeRelease({ ...release, html_url: 'https://example.com/releases/tag/v1.2.0' }, { currentVersion: version, platform: 'win32', arch: 'x64' })).toThrow(UpdateError)
    expect(() => normalizeRelease({ ...release, tag_name: '1.2.0' }, { currentVersion: version, platform: 'win32', arch: 'x64' })).toThrow(UpdateError)
  })

  it('rejects a release without the package for the current platform', () => {
    const assets = release.assets.filter((asset) => asset.name !== 'Argos-Windows-x64.zip')
    expect(() => normalizeRelease({ ...release, assets }, { currentVersion: version, platform: 'win32', arch: 'x64' })).toThrow(/Argos-Windows-x64\.zip/)
  })

  it('rejects a release without integrity metadata', () => {
    const assets = release.assets.filter((asset) => !['argos-release.json', 'SHA256SUMS.txt'].includes(asset.name))
    expect(() => normalizeRelease({ ...release, assets }, { currentVersion: version, platform: 'win32', arch: 'x64' })).toThrow(UpdateError)
  })

  it('validates the manifest against the release and platform', () => {
    expect(validateManifest(JSON.stringify(manifest), { version: '1.2.0', platform: 'win32-x64', packageName: 'Argos-Windows-x64.zip' })).toEqual({
      name: 'Argos-Windows-x64.zip',
      bytes: 1234,
      sha256: 'a'.repeat(64),
    })
    expect(() => validateManifest(JSON.stringify({ ...manifest, version: '1.2.1' }), { version: '1.2.0', platform: 'win32-x64', packageName: 'Argos-Windows-x64.zip' })).toThrow(UpdateError)
    expect(() => validateManifest(JSON.stringify({ ...manifest, artifacts: [] }), { version: '1.2.0', platform: 'win32-x64', packageName: 'Argos-Windows-x64.zip' })).toThrow(UpdateError)
    expect(() => validateManifest('{', { version: '1.2.0', platform: 'win32-x64', packageName: 'Argos-Windows-x64.zip' })).toThrow(UpdateError)
  })

  it('reads SHA-256 checksums for the exact asset name', () => {
    const text = `${'b'.repeat(64)}  Argos-Windows-x64.zip\n${'c'.repeat(64)}  Argos-Linux-x64.tar.gz\n`
    expect(parseChecksums(text, 'Argos-Windows-x64.zip')).toEqual({ name: 'Argos-Windows-x64.zip', sha256: 'b'.repeat(64) })
    expect(parseChecksums(text, 'outro.zip')).toBeNull()
  })
})

describe('update paths and helpers', () => {
  let temporary
  afterEach(() => {
    if (temporary) fs.rmSync(temporary, { recursive: true, force: true })
    temporary = null
  })

  it('recognizes paths inside the application without accepting siblings', () => {
    expect(isPathInside('C:\\Argos\\app', 'C:\\Argos\\app\\data')).toBe(true)
    expect(isPathInside('C:\\Argos\\app', 'C:\\Argos\\app')).toBe(true)
    expect(isPathInside('C:\\Argos\\app', 'C:\\Argos\\data')).toBe(false)
    expect(isPathInside('/opt/argos/app', '/opt/argos/app/data')).toBe(true)
    expect(isPathInside('/opt/argos/app', '/opt/argos/data')).toBe(false)
  })

  it('escapes values used by the PowerShell helper', () => {
    expect(safePowerShellString("C:\\Argos\\O'Neil")).toBe("'C:\\Argos\\O''Neil'")
  })

  it('renders a Windows helper with safe swap, health check and rollback', () => {
    const script = renderWindowsApplyScript()
    expect(script).toContain('Move-Item -LiteralPath $app -Destination $old')
    expect(script).toContain('taskkill.exe')
    expect(script).toContain('Test-Health')
    expect(script).toContain('Restaurando a versão anterior')
    expect(script).toContain('ConvertFrom-Json')
    expect(script).toContain('$LauncherPid')
    expect(script).toContain('Argos.exe')
    expect(script).toContain('Arquivos da raiz portátil atualizados')
    expect(script).toContain('"app":"argos"')
  })

  it('renders a Windows launcher that escapes the parent job with CIM', () => {
    const script = renderWindowsApplyLauncher()
    expect(script).toContain('Invoke-CimMethod')
    expect(script).toContain('Win32_Process')
    expect(script).toContain('Start-Process')
  })

  it('renders a POSIX helper that restarts and rolls back', () => {
    const script = renderPosixApplyScript()
    expect(script).toContain('mv "$app" "$old"')
    expect(script).toContain('nohup')
    expect(script).toContain('mv "$old" "$app"')
    expect(script).toContain('runtime/node')
  })

  it('hashes a file', () => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-update-test-'))
    const file = path.join(temporary, 'payload.bin')
    fs.writeFileSync(file, 'argos')
    expect(sha256File(file)).toBe(crypto.createHash('sha256').update('argos').digest('hex'))
  })
})
