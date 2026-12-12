import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { PORTABLE_NAME, ROOT, findCsc, zipDirectory } from './release-common.mjs'

const args = process.argv.slice(2)
const releaseIndex = args.indexOf('--release-dir')
const releaseDir = path.resolve(releaseIndex >= 0 ? args[releaseIndex + 1] : path.join(ROOT, 'dist'))
const portablePath = path.join(releaseDir, PORTABLE_NAME)
const keep = args.includes('--keep')
const tar = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'tar.exe')

function fail(message, detail = '') {
  throw new Error(detail ? `${message}\n${detail}` : message)
}
function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, { encoding: 'utf8', windowsHide: true, ...options })
  if (result.status !== 0) fail(`${command} falhou.`, result.stderr || result.stdout)
  return result
}
function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}
function freePort() {
  return new Promise((resolve, reject) => {
    const server = http.createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port
      server.close(() => resolve(port))
    })
  })
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function health(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) })
    return response.ok ? await response.json() : null
  } catch {
    return null
  }
}
async function waitHealth(port, version, timeout = 90000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await health(port)
    if (value && (!version || value.version === version)) return value
    await sleep(400)
  }
  return null
}
async function waitHealthGone(port, timeout = 30000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (!(await health(port))) return true
    await sleep(300)
  }
  return false
}
function updateHeaders() { return { 'x-argos-update': '1' } }
async function updateSnapshot(port) {
  const response = await fetch(`http://127.0.0.1:${port}/api/update`, { signal: AbortSignal.timeout(3000) })
  return response.json()
}
async function waitUpdateStatus(port, wanted, timeout = 90000) {
  const deadline = Date.now() + timeout
  let last = null
  while (Date.now() < deadline) {
    last = await updateSnapshot(port)
    if (last.status === wanted) return last
    if (last.status === 'error') fail(`Atualização falhou: ${JSON.stringify(last)}`)
    await sleep(400)
  }
  return fail(`Status ${wanted} não apareceu.`, JSON.stringify(last))
}
function logTail(file) {
  try { return fs.readFileSync(file, 'utf8') } catch { return '' }
}
async function waitLog(file, needle, offset, timeout = 90000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const text = logTail(file).slice(offset)
    if (text.includes(needle)) return text
    await sleep(400)
  }
  return fail(`Log não confirmou "${needle}".`, logTail(file).split(/\r?\n/).slice(-8).join('\n'))
}
function countTestProcesses(root) {
  const script = `(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*${root.replaceAll("'", "''")}*' } | Measure-Object).Count`
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true })
  return Number((result.stdout || '0').trim()) || 0
}

function buildFixture(sourceRoot, targetRoot, version, csc) {
  const excluded = /^(data|\.updates|app\.(old|failed)-|root\.(old|failed)-)/
  fs.cpSync(sourceRoot, targetRoot, {
    recursive: true,
    filter: (source) => {
      const relative = path.relative(sourceRoot, source)
      if (!relative) return true
      return !excluded.test(relative.split(path.sep)[0])
    },
  })
  const packageFile = path.join(targetRoot, 'app', 'package.json')
  const packageJson = JSON.parse(fs.readFileSync(packageFile, 'utf8'))
  packageJson.version = version
  fs.writeFileSync(packageFile, `${JSON.stringify(packageJson, null, 2)}\n`, 'utf8')
  fs.writeFileSync(path.join(targetRoot, 'LEIA-ME.txt'), `Argos ${version} — fixture de atualização\r\n`, 'utf8')
  const assembly = path.join(path.dirname(targetRoot), `${path.basename(targetRoot)}.AssemblyInfo.cs`)
  fs.writeFileSync(assembly, [
    'using System.Reflection;',
    '[assembly: AssemblyTitle("Argos")]',
    '[assembly: AssemblyProduct("Argos")]',
    '[assembly: AssemblyCompany("Argos")]',
    `[assembly: AssemblyVersion("${version}.0")]`,
    `[assembly: AssemblyFileVersion("${version}.0")]`,
    `[assembly: AssemblyInformationalVersion("${version}")]`,
    '',
  ].join('\n'), 'utf8')
  const executable = path.join(targetRoot, 'Argos.exe')
  const compilerArgs = ['/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001', `/out:${executable}`]
  for (const reference of csc.references) compilerArgs.push(`/reference:${reference}`)
  compilerArgs.push(assembly, path.join(ROOT, 'desktop', 'launcher', 'Argos.cs'))
  run(csc.csc, compilerArgs)
  const archive = path.join(targetRoot, '..', `${path.basename(targetRoot)}.zip`)
  zipDirectory(targetRoot, archive)
  const bytes = fs.statSync(archive).size
  const hash = sha256(archive)
  return { archive, bytes, hash, exeHash: sha256(executable), version }
}

async function main() {
  if (process.platform !== 'win32') fail('O teste de atualização só roda no Windows.')
  if (!fs.existsSync(portablePath)) fail(`ZIP portátil ausente: ${portablePath}`)
  const baseVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version
  const parts = baseVersion.split('.').map(Number)
  const nextVersion = `${parts[0]}.${parts[1]}.${parts[2] + 1}`
  const laterVersion = `${parts[0]}.${parts[1]}.${parts[2] + 2}`
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-update-smoke-'))
  const install = path.join(temp, 'install')
  const dataDir = path.join(install, 'data')
  const csc = findCsc()
  const summary = {}
  let launcher = null
  let lockProcess = null
  let feedServer = null
  try {
    fs.mkdirSync(install, { recursive: true })
    run(tar, ['-xf', portablePath, '-C', install])
    const originalExeHash = sha256(path.join(install, 'Argos.exe'))
    const lockScript = path.join(temp, 'hold-lock.ps1')
    fs.writeFileSync(lockScript, [
      'param([string]$Path, [string]$Ready, [int]$Seconds)',
      '$stream = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)',
      'Set-Content -LiteralPath $Ready -Value "locked"',
      'Start-Sleep -Seconds $Seconds',
      '$stream.Close()',
      '',
    ].join('\r\n'), 'utf8')

    let active = buildFixture(install, path.join(temp, 'fixture-1'), nextVersion, csc)
    let sums = Buffer.from(`${active.hash}  ${PORTABLE_NAME}\n`)
    const feedPort = await freePort()
    feedServer = http.createServer((request, response) => {
      if (request.url === '/latest') {
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({
          tag_name: `v${active.version}`,
          draft: false,
          prerelease: false,
          html_url: `https://github.com/leobrqz/argos/releases/tag/v${active.version}`,
          body: 'fixture do smoke de atualização',
          assets: [
            { name: PORTABLE_NAME, size: active.bytes, browser_download_url: `http://127.0.0.1:${feedPort}/files/${PORTABLE_NAME}` },
            { name: 'SHA256SUMS.txt', size: sums.length, browser_download_url: `http://127.0.0.1:${feedPort}/files/SHA256SUMS.txt` },
          ],
        }))
        return
      }
      if (request.url === `/files/${PORTABLE_NAME}`) {
        response.setHeader('content-type', 'application/zip')
        fs.createReadStream(active.archive).pipe(response)
        return
      }
      if (request.url === '/files/SHA256SUMS.txt') {
        response.setHeader('content-type', 'text/plain')
        response.end(sums)
        return
      }
      response.statusCode = 404
      response.end()
    })
    await new Promise((resolve) => feedServer.listen(feedPort, '127.0.0.1', resolve))

    const port = await freePort()
    const env = {
      ...process.env,
      PORT: String(port),
      ARGOS_DATA_DIR: dataDir,
      ARGOS_NO_OPEN: '1',
      ARGOS_UPDATE_TEST: '1',
      ARGOS_UPDATE_FEED: `http://127.0.0.1:${feedPort}/latest`,
      ARGOS_DISABLE_UPDATE: '',
    }
    const startLauncher = () => spawn(path.join(install, 'Argos.exe'), ['--no-open'], { env, windowsHide: true, stdio: 'ignore' })
    const exitLauncher = () => spawnSync(path.join(install, 'Argos.exe'), ['--argos-exit'], { env, windowsHide: true, timeout: 30000 })
    const applyLog = path.join(install, '.updates', 'apply.log')

    launcher = startLauncher()
    const before = await waitHealth(port, baseVersion)
    if (!before) fail('O launcher inicial não respondeu.', logTail(path.join(dataDir, 'launcher.log')))
    summary.start = { version: before.version, instance: before.instance }
    fs.writeFileSync(path.join(dataDir, 'marker.txt'), 'dados preservados')
    await fetch(`http://127.0.0.1:${port}/api/favorites/update.smoke`, { method: 'PUT' })

    let baseLog = logTail(applyLog).length
    let response = await fetch(`http://127.0.0.1:${port}/api/update/check`, { method: 'POST', headers: updateHeaders() })
    if (!response.ok) fail('check falhou.', await response.text())
    response = await fetch(`http://127.0.0.1:${port}/api/update/download`, { method: 'POST', headers: updateHeaders() })
    if (!response.ok) fail('download falhou.', await response.text())
    await waitUpdateStatus(port, 'downloaded')
    response = await fetch(`http://127.0.0.1:${port}/api/update/apply`, { method: 'POST', headers: updateHeaders() })
    if (!response.ok) fail('apply falhou.', await response.text())
    const updated = await waitHealth(port, nextVersion, 120000)
    if (!updated) fail('A versão atualizada não respondeu.', logTail(applyLog))
    await waitLog(applyLog, 'Atualização aplicada com sucesso', baseLog)
    summary.update = {
      version: updated.version,
      instancePreserved: updated.instance === before.instance,
      exeUpdated: sha256(path.join(install, 'Argos.exe')) === active.exeHash,
      rootMarker: fs.readFileSync(path.join(install, 'LEIA-ME.txt'), 'utf8').includes(nextVersion),
      appVersion: JSON.parse(fs.readFileSync(path.join(install, 'app', 'package.json'), 'utf8')).version,
      dataPreserved: fs.readFileSync(path.join(dataDir, 'marker.txt'), 'utf8') === 'dados preservados',
      favoritePreserved: JSON.stringify(await (await fetch(`http://127.0.0.1:${port}/api/favorites`)).json()).includes('update.smoke'),
    }
    if (Object.entries(summary.update).some(([key, value]) => key !== 'version' && key !== 'appVersion' && value !== true)) {
      fail('Verificação da atualização falhou.', JSON.stringify(summary.update))
    }
    const updatedExeHash = sha256(path.join(install, 'Argos.exe'))
    exitLauncher()
    if (!(await waitHealthGone(port))) fail('Health continuou após --argos-exit (update).')
    const orphanDeadline = Date.now() + 10000
    while (Date.now() < orphanDeadline && countTestProcesses(install) > 0) await sleep(300)
    if (countTestProcesses(install) > 0) fail('Sobrou processo Node após encerrar o launcher atualizado.')

    active = buildFixture(install, path.join(temp, 'fixture-2'), laterVersion, csc)
    sums = Buffer.from(`${active.hash}  ${PORTABLE_NAME}\n`)
    launcher = startLauncher()
    if (!(await waitHealth(port, nextVersion))) fail('A versão atualizada não reiniciou para o teste de rollback.')

    const readyFile = path.join(temp, 'lock-ready.txt')
    fs.rmSync(readyFile, { force: true })
    lockProcess = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', lockScript, path.join(install, 'LEIA-ME.txt'), readyFile, '120'], { windowsHide: true, stdio: 'ignore' })
    const lockDeadline = Date.now() + 15000
    while (Date.now() < lockDeadline && !fs.existsSync(readyFile)) await sleep(200)
    if (!fs.existsSync(readyFile)) fail('Não consegui travar LEIA-ME.txt para o teste de rollback.')

    baseLog = logTail(applyLog).length
    response = await fetch(`http://127.0.0.1:${port}/api/update/check`, { method: 'POST', headers: updateHeaders() })
    if (!response.ok) fail('check do rollback falhou.', await response.text())
    response = await fetch(`http://127.0.0.1:${port}/api/update/download`, { method: 'POST', headers: updateHeaders() })
    if (!response.ok) fail('download do rollback falhou.', await response.text())
    await waitUpdateStatus(port, 'downloaded')
    response = await fetch(`http://127.0.0.1:${port}/api/update/apply`, { method: 'POST', headers: updateHeaders() })
    if (!response.ok) fail('apply do rollback falhou.', await response.text())
    const rolledBack = await waitHealth(port, nextVersion, 120000)
    if (!rolledBack) fail('A versão anterior não voltou após o rollback.', logTail(applyLog))
    await waitLog(applyLog, 'Falha na atualização', baseLog)
    const restoreDeadline = Date.now() + 30000
    let restored = false
    while (Date.now() < restoreDeadline) {
      const current = await health(port)
      if (current?.version === nextVersion && sha256(path.join(install, 'Argos.exe')) === updatedExeHash) {
        restored = true
        break
      }
      await sleep(500)
    }
    if (!restored) fail('O rollback não recolocou o Argos.exe anterior.', logTail(applyLog))
    try { lockProcess.kill() } catch { }
    lockProcess = null
    await sleep(1000)
    summary.rollback = {
      version: rolledBack.version,
      exeRestored: sha256(path.join(install, 'Argos.exe')) === updatedExeHash,
      exeNotOriginal: sha256(path.join(install, 'Argos.exe')) !== originalExeHash,
      rootMarker: fs.readFileSync(path.join(install, 'LEIA-ME.txt'), 'utf8').includes(nextVersion),
      appVersion: JSON.parse(fs.readFileSync(path.join(install, 'app', 'package.json'), 'utf8')).version,
      dataPreserved: fs.readFileSync(path.join(dataDir, 'marker.txt'), 'utf8') === 'dados preservados',
      favoritePreserved: JSON.stringify(await (await fetch(`http://127.0.0.1:${port}/api/favorites`)).json()).includes('update.smoke'),
    }
    if (!summary.rollback.exeRestored || !summary.rollback.rootMarker || !summary.rollback.dataPreserved || !summary.rollback.favoritePreserved || summary.rollback.appVersion !== nextVersion) {
      fail('Rollback não restaurou app/raiz/dados.', JSON.stringify(summary.rollback))
    }
    exitLauncher()
    if (!(await waitHealthGone(port))) fail('Health continuou após --argos-exit (rollback).')
    const rollbackOrphanDeadline = Date.now() + 10000
    while (Date.now() < rollbackOrphanDeadline && countTestProcesses(install) > 0) await sleep(300)
    if (countTestProcesses(install) > 0) fail('Sobrou processo Node após o rollback.')

    console.log(JSON.stringify({ ok: true, baseVersion, nextVersion, laterVersion, ...summary }, null, 2))
  } finally {
    try {
      const executable = path.join(install, 'Argos.exe')
      if (fs.existsSync(executable)) {
        spawnSync(executable, ['--argos-exit'], { windowsHide: true, timeout: 20000 })
      }
    } catch { /* o pacote pode estar incompleto */ }
    try { lockProcess?.kill() } catch {}
    try { launcher?.kill() } catch {}
    try { feedServer?.close() } catch {}
    if (!keep) {
      try { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }) } catch { /* o próximo teste limpa */ }
    }
  }
}

main().catch((error) => {
  console.error(`Smoke de atualização do portátil falhou: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
