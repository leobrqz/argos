import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  assertInside,
  formatBytes,
  parseStableSemver,
  portableWrapper,
  readChecksums,
  releaseContext,
  sha256File,
  writeChecksums,
} from './release-common.mjs'

const temporary = []

afterEach(() => {
  for (const directory of temporary.splice(0)) fs.rmSync(directory, { recursive: true, force: true })
})

describe('release helpers', () => {
  it('accepts only stable SemVer', () => {
    expect(parseStableSemver('1.2.3')).toMatchObject({ major: 1, minor: 2, patch: 3 })
    expect(() => parseStableSemver('v1.2.3')).toThrow(/SemVer/)
    expect(() => parseStableSemver('1.2')).toThrow(/SemVer/)
    expect(() => parseStableSemver('01.2.3')).toThrow(/SemVer/)
  })

  it('builds release paths and tags from the package version', () => {
    const context = releaseContext('2.4.6')
    expect(context.tag).toBe('v2.4.6')
    expect(path.basename(context.portablePath)).toBe('Argos-Windows-x64.zip')
    expect(path.basename(context.installerPath)).toBe('Argos-Setup-x64.exe')
    expect(path.basename(context.manifestPath)).toBe('argos-release.json')
  })

  it('generates a portable wrapper with data fallback and quoted paths', () => {
    const text = portableWrapper('cli\\argos.mjs')
    expect(text).toContain('set "ARGOS_HOME=%~dp0"')
    expect(text).toContain('if not defined ARGOS_DATA_DIR')
    expect(text).toContain('app\\runtime\\node.exe')
    expect(text).toContain('app\\cli\\argos.mjs')
    expect(text).toContain('exit /b %ERRORLEVEL%')
    expect(text.endsWith('\r\n')).toBe(true)
  })

  it('writes and reads SHA-256 inventories', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-release-test-'))
    temporary.push(directory)
    const first = path.join(directory, 'a.txt')
    const second = path.join(directory, 'b.txt')
    const sums = path.join(directory, 'SHA256SUMS.txt')
    fs.writeFileSync(first, 'alpha')
    fs.writeFileSync(second, 'beta')
    const lines = writeChecksums([first, second], sums)
    expect(lines).toHaveLength(2)
    const map = readChecksums(sums)
    expect(map.get('a.txt')).toBe(sha256File(first))
    expect(map.get('b.txt')).toBe(sha256File(second))
  })

  it('guards paths and formats sizes', () => {
    const base = path.resolve('tmp-base')
    expect(() => assertInside(base, path.join(base, 'file.txt'))).not.toThrow()
    expect(() => assertInside(base, path.resolve(base, '..', 'outside.txt'))).toThrow(/fora/)
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toMatch(/KiB/)
  })
})
