import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const DIST_DIR = path.join(ROOT, 'dist')
export const RELEASE_FORMAT = 'argos-release'
export const PORTABLE_NAME = 'Argos-Windows-x64.zip'
export const LINUX_PORTABLE_NAME = 'Argos-Linux-x64.tar.gz'
export const INSTALLER_NAME = 'Argos-Setup-x64.exe'
export const CHECKSUMS_NAME = 'SHA256SUMS.txt'
export const MANIFEST_NAME = 'argos-release.json'
export const MIN_NODE_MAJOR = 24

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

export function parseStableSemver(value) {
  const text = String(value ?? '').trim()
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(text)
  if (!match) throw new Error(`Versão "${text}" inválida. Use SemVer estável MAJOR.MINOR.PATCH.`)
  return { version: text, major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) }
}

export function releaseContext(version = readJson(path.join(ROOT, 'package.json')).version, distDir = DIST_DIR) {
  const parsed = parseStableSemver(version)
  return {
    ...parsed,
    tag: `v${parsed.version}`,
    portablePath: path.join(distDir, PORTABLE_NAME),
    linuxPortablePath: path.join(distDir, LINUX_PORTABLE_NAME),
    installerPath: path.join(distDir, INSTALLER_NAME),
    checksumsPath: path.join(distDir, CHECKSUMS_NAME),
    manifestPath: path.join(distDir, MANIFEST_NAME),
  }
}

export function assertInside(base, target) {
  const relative = path.relative(path.resolve(base), path.resolve(target))
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Caminho fora da área permitida: ${target}`)
  }
}

export function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

export function officialSha256(contents, filename) {
  const suffix = `  ${filename}`
  const line = String(contents).split(/\r?\n/).find((entry) => entry.endsWith(suffix))
  const hash = line?.slice(0, -suffix.length)
  return /^[a-f0-9]{64}$/.test(hash ?? '') ? hash : null
}

export function findCsc() {
  if (process.platform !== 'win32') throw new Error('O instalador do Argos só pode ser compilado no Windows.')
  const windows = process.env.WINDIR || 'C:\\Windows'
  const framework = path.join(windows, 'Microsoft.NET', 'Framework64', 'v4.0.30319')
  const csc = path.join(framework, 'csc.exe')
  if (!fs.existsSync(csc)) throw new Error(`csc.exe não encontrado em ${framework}.`)
  const references = ['System.dll', 'System.Core.dll', 'System.Drawing.dll', 'System.Windows.Forms.dll', 'System.IO.Compression.dll', 'System.IO.Compression.FileSystem.dll']
    .map((name) => path.join(framework, name))
  for (const reference of references) {
    if (!fs.existsSync(reference)) throw new Error(`Referência do .NET Framework ausente: ${reference}`)
  }
  return { csc, framework, references }
}

export function findPowerShell() {
  const windows = process.env.WINDIR || 'C:\\Windows'
  const candidate = path.join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return fs.existsSync(candidate) ? candidate : 'powershell.exe'
}

export function nodeRuntime() {
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error('O pacote Windows x64 exige build em Windows x64.')
  }
  if (path.basename(process.execPath).toLowerCase() !== 'node.exe') {
    throw new Error(`Runtime inesperado: ${process.execPath}. Rode com node.exe x64.`)
  }
  const major = Number(process.versions.node.split('.')[0])
  if (major < MIN_NODE_MAJOR) throw new Error(`Node.js ${MIN_NODE_MAJOR}+ é obrigatório; atual: ${process.version}.`)
  return { path: process.execPath, version: process.version }
}

export function linuxNodeRuntime(version = process.versions.node) {
  const parsed = String(version).replace(/^v/, '')
  const major = Number(parsed.split('.')[0])
  if (!/^\d+\.\d+\.\d+$/.test(parsed) || major < MIN_NODE_MAJOR) {
    throw new Error(`Node.js ${MIN_NODE_MAJOR}+ est\u00e1vel \u00e9 obrigat\u00f3rio para o runtime Linux; recebido: ${version}.`)
  }
  return { version: `v${parsed}`, url: `https://nodejs.org/dist/v${parsed}/node-v${parsed}-linux-x64.tar.xz` }
}

export function linuxPortableWrapper(entry) {
  return [
    '#!/bin/sh',
    'set -eu',
    'ARGOS_HOME=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)',
    'export ARGOS_DATA_DIR="${ARGOS_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/argos/data}"',
    'NODE="$ARGOS_HOME/app/runtime/node"',
    'if [ ! -x "$NODE" ]; then',
    '  echo "Pacote do Argos incompleto. Extraia a release novamente." >&2',
    '  exit 6',
    'fi',
    `exec "$NODE" "$ARGOS_HOME/app/${entry}" "$@"`,
    '',
  ].join('\n')
}

export function run(command, args, { cwd = ROOT, env = process.env, quiet = false } = {}) {
  try {
    return execFileSync(command, args, {
      cwd,
      env,
      stdio: quiet ? 'pipe' : 'inherit',
      encoding: 'utf8',
      windowsHide: true,
    })
  } catch (error) {
    const detail = error?.stderr ? `\n${String(error.stderr).trim()}` : ''
    throw new Error(`Falhou: ${command} ${args.join(' ')}${detail}`)
  }
}

export function runNpm(args, { cwd = ROOT, env = process.env } = {}) {
  const npmCli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
  if (!fs.existsSync(npmCli)) throw new Error(`npm-cli.js não encontrado em ${npmCli}.`)
  return run(process.execPath, [npmCli, ...args], { cwd, env })
}

export function runPowerShell(script, env = {}) {
  return run(findPowerShell(), [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-Command',
    script,
  ], { env: { ...process.env, ...env } })
}

export function zipDirectory(sourceDir, targetZip) {
  fs.rmSync(targetZip, { force: true })
  const entries = fs.readdirSync(sourceDir).sort()
  if (entries.length === 0) throw new Error(`Pasta vazia para empacotar: ${sourceDir}`)
  const windowsTar = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'tar.exe')
  if (fs.existsSync(windowsTar)) {
    // Nunca use "." como origem: o bsdtar grava todas as entradas como "./nome" e o
    // Explorer do Windows não abre esse ZIP (a extração nativa resulta em zero itens).
    run(windowsTar, ['-a', '-c', '-f', targetZip, '-C', sourceDir, '--', ...entries])
    return
  }
  runPowerShell('Compress-Archive -Path (Join-Path $env:ARGOS_ZIP_SOURCE "*") -DestinationPath $env:ARGOS_ZIP_TARGET -CompressionLevel Optimal -Force', {
    ARGOS_ZIP_SOURCE: sourceDir,
    ARGOS_ZIP_TARGET: targetZip,
  })
}

export function extractTarXz(archivePath, destination) {
  fs.mkdirSync(destination, { recursive: true })
  const windowsTar = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'tar.exe')
  if (process.platform === 'win32' && fs.existsSync(windowsTar)) {
    run(windowsTar, ['-xJf', archivePath, '-C', destination, '--strip-components=1'])
    return
  }
  run('tar', ['-xJf', archivePath, '-C', destination, '--strip-components=1'])
}

export function tarGzipDirectory(sourceDir, targetTarGz, executablePaths = []) {
  const executable = new Set(executablePaths.map((item) => item.replaceAll('\\', '/')))
  const blocks = []
  const writeOctal = (header, offset, length, value) => {
    const text = Math.trunc(value).toString(8).padStart(length - 1, '0')
    if (text.length >= length) throw new Error(`Campo tar grande demais: ${value}`)
    header.write(`${text}\0`, offset, length, 'ascii')
  }
  const splitName = (name) => {
    if (Buffer.byteLength(name) <= 100) return { name, prefix: '' }
    for (let index = name.lastIndexOf('/'); index > 0; index = name.lastIndexOf('/', index - 1)) {
      const prefix = name.slice(0, index)
      const base = name.slice(index + 1)
      if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(base) <= 100) return { name: base, prefix }
    }
    throw new Error(`Caminho tar longo demais: ${name}`)
  }
  const add = (absolute, relative) => {
    const stat = fs.lstatSync(absolute)
    if (stat.isSymbolicLink()) throw new Error(`Symlink n\u00e3o permitido no pacote: ${relative}`)
    const directory = stat.isDirectory()
    const name = directory ? `${relative.replace(/\/$/, '')}/` : relative
    const header = Buffer.alloc(512)
    const parts = splitName(name)
    header.write(parts.name, 0, 100, 'utf8')
    writeOctal(header, 100, 8, directory || executable.has(relative) ? 0o755 : 0o644)
    writeOctal(header, 108, 8, 0)
    writeOctal(header, 116, 8, 0)
    const body = directory ? Buffer.alloc(0) : fs.readFileSync(absolute)
    writeOctal(header, 124, 12, body.length)
    writeOctal(header, 136, 12, Math.floor(stat.mtimeMs / 1000))
    header.fill(0x20, 148, 156)
    header[156] = directory ? 0x35 : 0x30
    header.write('ustar\0', 257, 6, 'ascii')
    header.write('00', 263, 2, 'ascii')
    header.write(parts.prefix, 345, 155, 'utf8')
    const checksum = header.reduce((sum, byte) => sum + byte, 0)
    header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii')
    blocks.push(header)
    if (body.length) {
      blocks.push(body)
      const padding = (512 - (body.length % 512)) % 512
      if (padding) blocks.push(Buffer.alloc(padding))
    }
    if (directory) {
      for (const entry of fs.readdirSync(absolute).sort()) add(path.join(absolute, entry), `${relative.replace(/\/$/, '')}/${entry}`)
    }
  }
  for (const entry of fs.readdirSync(sourceDir).sort()) add(path.join(sourceDir, entry), entry)
  blocks.push(Buffer.alloc(1024))
  fs.writeFileSync(targetTarGz, zlib.gzipSync(Buffer.concat(blocks), { level: 9 }))
}

export function unzipArchive(zipPath, destination) {
  fs.mkdirSync(destination, { recursive: true })
  const windowsTar = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'tar.exe')
  if (fs.existsSync(windowsTar)) {
    run(windowsTar, ['-x', '-f', zipPath, '-C', destination])
    return
  }
  runPowerShell('Expand-Archive -LiteralPath $env:ARGOS_ZIP_SOURCE -DestinationPath $env:ARGOS_ZIP_DEST -Force', {
    ARGOS_ZIP_SOURCE: zipPath,
    ARGOS_ZIP_DEST: destination,
  })
}

export function portableWrapper(entry) {
  return [
    '@echo off',
    'setlocal',
    'set "ARGOS_HOME=%~dp0"',
    'if not defined ARGOS_DATA_DIR set "ARGOS_DATA_DIR=%ARGOS_HOME%data"',
    'if not exist "%ARGOS_HOME%app\\runtime\\node.exe" (',
    '  echo Pacote do Argos incompleto. Baixe a release novamente. 1>&2',
    '  exit /b 6',
    ')',
    `"%ARGOS_HOME%app\\runtime\\node.exe" "%ARGOS_HOME%app\\${entry}" %*`,
    'exit /b %ERRORLEVEL%',
    '',
  ].join('\r\n')
}

export function writeChecksums(files, target) {
  const lines = files
    .map((file) => ({ file, name: path.basename(file) }))
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((entry) => `${sha256File(entry.file)}  ${entry.name}`)
  fs.writeFileSync(target, `${lines.join('\n')}\n`)
  return lines
}

export function readChecksums(target) {
  if (!fs.existsSync(target)) throw new Error(`Checklist não encontrado: ${target}`)
  const map = new Map()
  for (const line of fs.readFileSync(target, 'utf8').split(/\r?\n/)) {
    const match = /^([a-f0-9]{64})\s{2}(.+)$/.exec(line.trim())
    if (match) map.set(match[2], match[1])
  }
  return map
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}
