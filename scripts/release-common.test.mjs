import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import {
  assertInside,
  formatBytes,
  linuxNodeRuntime,
  linuxPortableWrapper,
  officialSha256,
  parseStableSemver,
  portableWrapper,
  readChecksums,
  releaseContext,
  sha256File,
  tarGzipDirectory,
  writeChecksums,
  zipDirectory,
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
    expect(path.basename(context.linuxPortablePath)).toBe('Argos-Linux-x64.tar.gz')
    expect(path.basename(context.installerPath)).toBe('Argos-Setup-x64.exe')
    expect(path.basename(context.manifestPath)).toBe('argos-release.json')
    expect(path.dirname(releaseContext('2.4.6', path.resolve('isolated-release')).portablePath)).toBe(path.resolve('isolated-release'))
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

  it('generates Linux wrappers with live scans and a data fallback', () => {
    const text = linuxPortableWrapper('cli/argos.mjs')
    expect(text).toContain('#!/bin/sh')
    expect(text).not.toContain('ARGOS_FILE_MODE')
    expect(text).not.toContain('BASH_SOURCE')
    expect(text).toContain('ARGOS_DATA_DIR="${ARGOS_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/argos/data}"')
    expect(text).toContain('exec "$NODE" "$ARGOS_HOME/app/cli/argos.mjs" "$@"')
  })

  it('selects the official Node Linux x64 archive for stable supported versions', () => {
    expect(linuxNodeRuntime('24.1.0').url).toBe('https://nodejs.org/dist/v24.1.0/node-v24.1.0-linux-x64.tar.xz')
    expect(() => linuxNodeRuntime('18.20.0')).toThrow(/Node.js 24/)
  })

  it('reads the official SHA-256 line by exact filename', () => {
    const hash = 'a'.repeat(64)
    expect(officialSha256(`${hash}  node-v24.1.0-linux-x64.tar.xz\n${'b'.repeat(64)}  other.tar.xz\n`, 'node-v24.1.0-linux-x64.tar.xz')).toBe(hash)
    expect(officialSha256(`${hash}  node-v24.1.0-linux-x64.tar.xz.sig\n`, 'node-v24.1.0-linux-x64.tar.xz')).toBeNull()
    expect(officialSha256(`${'z'.repeat(64)}  node-v24.1.0-linux-x64.tar.xz\n`, 'node-v24.1.0-linux-x64.tar.xz')).toBeNull()
  })

  it('writes POSIX executable bits into Linux release archives', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-tar-test-'))
    temporary.push(directory)
    const source = path.join(directory, 'source')
    fs.mkdirSync(source)
    fs.writeFileSync(path.join(source, 'argos'), '#!/bin/sh\n')
    fs.writeFileSync(path.join(source, 'README'), 'text')
    const archive = path.join(directory, 'package.tar.gz')
    tarGzipDirectory(source, archive, ['argos'])
    const tar = zlib.gunzipSync(fs.readFileSync(archive))
    const modes = new Map()
    for (let offset = 0; offset < tar.length; ) {
      const name = tar.subarray(offset, offset + 100).toString('utf8').replace(/\0.*$/, '')
      if (!name) break
      const mode = parseInt(tar.subarray(offset + 100, offset + 108).toString('ascii').replace(/\0.*$/, ''), 8)
      const size = parseInt(tar.subarray(offset + 124, offset + 136).toString('ascii').replace(/\0.*$/, ''), 8)
      modes.set(name, mode)
      offset += 512 + Math.ceil(size / 512) * 512
    }
    expect(modes.get('argos')).toBe(0o755)
    expect(modes.get('README')).toBe(0o644)
  })

  it.runIf(process.platform === 'win32')('empacota ZIP sem o prefixo "./" que quebra o Explorer', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-zip-test-'))
    temporary.push(directory)
    const source = path.join(directory, 'source')
    fs.mkdirSync(path.join(source, 'sub'), { recursive: true })
    fs.writeFileSync(path.join(source, 'argos.cmd'), '@echo off\n')
    fs.writeFileSync(path.join(source, 'sub', 'LEIA-ME.txt'), 'texto')
    const archive = path.join(directory, 'package.zip')
    zipDirectory(source, archive)
    const tar = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'tar.exe')
    const listing = spawnSync(tar, ['-tf', archive], { encoding: 'utf8' })
    expect(listing.status).toBe(0)
    const names = listing.stdout.trim().split(/\r?\n/)
    expect(names).toContain('argos.cmd')
    expect(names).toContain('sub/LEIA-ME.txt')
    expect(names.some((name) => name.startsWith('./') || name.startsWith('.\\'))).toBe(false)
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
