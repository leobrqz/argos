import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { CHECKSUMS_NAME, DIST_DIR, INSTALLER_NAME, MANIFEST_NAME, PORTABLE_NAME, formatBytes, readChecksums, readJson, unzipArchive } from './release-common.mjs'

const args = process.argv.slice(2)
const releaseIndex = args.indexOf('--release-dir')
const releaseDir = path.resolve(releaseIndex >= 0 ? args[releaseIndex + 1] : DIST_DIR)
const keep = args.includes('--keep')
const installerPath = path.join(releaseDir, INSTALLER_NAME)
const portablePath = path.join(releaseDir, PORTABLE_NAME)
const manifestPath = path.join(releaseDir, MANIFEST_NAME)
const checksumsPath = path.join(releaseDir, CHECKSUMS_NAME)

function fail(message, detail = '') {
  throw new Error(detail ? `${message}\n${detail}` : message)
}

function runCommand(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, {
    encoding: 'utf8',
    windowsHide: true,
    ...options,
  })
  if (result.error) fail(`Falha ao executar ${command}`, result.error.stack)
  return result
}

function runBatch(file, batchArgs = [], options = {}) {
  return runCommand(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'call', file, ...batchArgs], options)
}

function requireFile(file) {
  if (!fs.existsSync(file)) fail(`Arquivo ausente: ${file}`)
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port
      server.close(() => resolve(port))
    })
  })
}

async function waitForHealth(port) {
  const deadline = Date.now() + 40000
  let lastError = ''
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) })
      if (response.ok) return
      lastError = `HTTP ${response.status}`
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  fail(`O servidor não respondeu em 40s (${lastError}).`)
}

async function main() {
  if (process.platform !== 'win32') fail('O smoke do pacote só roda no Windows.')
  for (const file of [installerPath, portablePath, manifestPath, checksumsPath]) requireFile(file)

  const manifest = readJson(manifestPath)
  const checksums = readChecksums(checksumsPath)
  for (const artifact of manifest.artifacts ?? []) {
    const expected = checksums.get(artifact.name)
    if (!expected) fail(`SHA-256 ausente para ${artifact.name}.`)
    const actual = spawnSync('certutil', ['-hashfile', path.join(releaseDir, artifact.name), 'SHA256'], { encoding: 'utf8' })
    if (actual.status !== 0) fail(`Não consegui calcular SHA-256 de ${artifact.name}.`, actual.stderr)
    const match = /[a-f0-9]{64}/i.exec(actual.stdout)
    if (!match) fail(`Saída inesperada do certutil para ${artifact.name}.`, actual.stdout)
    const normalized = match[0].toLowerCase()
    if (normalized !== expected) fail(`SHA-256 divergente para ${artifact.name}.`)
  }

  const explorerProbe = spawnSync('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-Command',
    '$shell = New-Object -ComObject Shell.Application; $ns = $shell.NameSpace($env:ARGOS_ZIP_PROBE); if ($null -eq $ns -or $ns.Items().Count -eq 0) { exit 3 }; exit 0',
  ], { encoding: 'utf8', windowsHide: true, env: { ...process.env, ARGOS_ZIP_PROBE: portablePath } })
  if (explorerProbe.status !== 0) {
    fail('O Explorer do Windows não abre o ZIP portátil (entradas com prefixo "./"?).', explorerProbe.stderr || explorerProbe.stdout)
  }

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-release-smoke-'))
  try {
    const portable = path.join(temp, 'portable app')
    unzipArchive(portablePath, portable)
    for (const file of ['Argos.exe', 'argos.cmd', 'argos-server.cmd', 'app/cli/argos.mjs', 'app/server/index.mjs', 'app/runtime/node.exe', 'app/node_modules/playwright/cli.js']) {
      requireFile(path.join(portable, ...file.split('/')))
    }
    if (fs.existsSync(path.join(portable, 'data'))) fail('O ZIP portátil não deve incluir dados do usuário.')

    const launcherPort = await freePort()
    const launcherData = path.join(temp, 'launcher data')
    const launcherOutput = { text: '' }
    const launcher = spawn(path.join(portable, 'Argos.exe'), ['--no-open'], {
      cwd: portable,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PORT: String(launcherPort), ARGOS_DATA_DIR: launcherData },
    })
    launcher.stdout.on('data', (chunk) => { launcherOutput.text += chunk })
    launcher.stderr.on('data', (chunk) => { launcherOutput.text += chunk })
    try {
      await waitForHealth(launcherPort)
      requireFile(path.join(launcherData, 'launcher.log'))
      requireFile(path.join(launcherData, 'argos.db'))
      const launcherUpdate = await fetch(`http://127.0.0.1:${launcherPort}/api/update`, { signal: AbortSignal.timeout(3000) })
      const launcherUpdateState = await launcherUpdate.json()
      if (!launcherUpdate.ok || launcherUpdateState.mode !== 'portable' || launcherUpdateState.canApply !== true) {
        fail('O pacote portátil não reconheceu o modo de atualização com o launcher.', JSON.stringify(launcherUpdateState))
      }
      const stop = spawnSync(path.join(portable, 'Argos.exe'), ['--argos-exit'], {
        windowsHide: true,
        timeout: 30000,
        env: { ...process.env, ARGOS_DATA_DIR: launcherData },
      })
      if (stop.status !== 0) fail('O comando de saída do launcher falhou.', stop.stderr || stop.stdout)
      const exitDeadline = Date.now() + 20000
      while (launcher.exitCode === null && Date.now() < exitDeadline) await new Promise((resolve) => setTimeout(resolve, 200))
      if (launcher.exitCode !== 0) fail('O launcher portátil não encerrou com código 0.', launcherOutput.text)
      let stillUp = false
      try {
        const probe = await fetch(`http://127.0.0.1:${launcherPort}/api/health`, { signal: AbortSignal.timeout(1500) })
        stillUp = probe.ok
      } catch { stillUp = false }
      if (stillUp) fail('O servidor Node continuou ativo depois de encerrar o launcher.', launcherOutput.text)
      if (!fs.readFileSync(path.join(launcherData, 'launcher.log'), 'utf8').includes('Servidor Node encerrado')) {
        fail('O launcher não confirmou a parada graciosa do servidor.', launcherOutput.text)
      }
    } finally {
      if (launcher.exitCode === null && launcher.pid) {
        spawnSync('taskkill', ['/PID', String(launcher.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
      }
    }

    const portableVersion = runBatch(path.join(portable, 'argos.cmd'), ['--version'])
    if (portableVersion.status !== 0 || (portableVersion.stdout.trim() !== manifest.version && portableVersion.stdout.trim() !== `argos ${manifest.version}`)) {
      fail('O wrapper portátil não devolveu a versão correta.', portableVersion.stderr || portableVersion.stdout)
    }
    const portableHelp = runBatch(path.join(portable, 'argos.cmd'), ['help'])
    if (portableHelp.status !== 0 || !portableHelp.stdout.includes('Uso:')) {
      fail('O wrapper portátil não abriu a ajuda.', portableHelp.stderr || portableHelp.stdout)
    }

    const installDir = path.join(temp, 'installed app')
    const pathFile = path.join(temp, 'user-path.txt')
    const installEnv = { ...process.env, ARGOS_INSTALL_DIR: installDir, ARGOS_SETUP_TEST: '1', ARGOS_SETUP_PATH_FILE: pathFile }
    const install = spawnSync(installerPath, ['--silent'], {
      encoding: 'utf8',
      windowsHide: true,
      env: installEnv,
    })
    if (install.status !== 0) fail('O instalador falhou.', install.stderr || install.stdout || `exit ${install.status}`)
    const binDir = path.join(installDir, 'bin')
    const firstPath = fs.readFileSync(pathFile, 'utf8').trim()
    const canonical = (value) => {
      try { return fs.realpathSync.native(value).toLowerCase() } catch { return path.resolve(value).toLowerCase() }
    }
    const entries = firstPath.split(';').map((entry) => entry.trim()).filter(Boolean)
    if (!entries.some((entry) => canonical(entry) === canonical(binDir))) {
      fail('O instalador não adicionou bin ao Path de teste.', JSON.stringify({ firstPath, binDir, installer: install.stdout || install.stderr }))
    }
    const installAgain = spawnSync(installerPath, ['--silent'], { encoding: 'utf8', windowsHide: true, env: installEnv })
    if (installAgain.status !== 0) fail('A segunda instalação falhou.', installAgain.stderr || installAgain.stdout)
    const secondPath = fs.readFileSync(pathFile, 'utf8').trim()
    if (secondPath !== firstPath) fail('O instalador duplicou a entrada no Path.')
    for (const file of ['app/cli/argos.mjs', 'app/server/index.mjs', 'app/runtime/node.exe', 'bin/argos.cmd', 'bin/argos-server.cmd', 'uninstall.ps1']) {
      requireFile(path.join(installDir, ...file.split('/')))
    }
    if (!fs.existsSync(path.join(installDir, 'data'))) fail('O instalador não criou a pasta de dados.')

    const installedVersion = runBatch(path.join(installDir, 'bin', 'argos.cmd'), ['--version'])
    if (installedVersion.status !== 0 || (installedVersion.stdout.trim() !== manifest.version && installedVersion.stdout.trim() !== `argos ${manifest.version}`)) {
      fail('O argos instalado não devolveu a versão correta.', installedVersion.stderr || installedVersion.stdout)
    }
    const installedCommands = runBatch(path.join(installDir, 'bin', 'argos.cmd'), ['commands', '--json'])
    if (installedCommands.status !== 0 || !installedCommands.stdout.includes('"argos scan"')) {
      fail('O argos instalado não listou os comandos.', installedCommands.stderr || installedCommands.stdout)
    }

    const port = await freePort()
    const serverData = path.join(temp, 'server data')
    const server = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'call', path.join(installDir, 'bin', 'argos-server.cmd')], {
      cwd: installDir,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PORT: String(port), ARGOS_DATA_DIR: serverData, ARGOS_UPDATE_TEST: '1', ARGOS_UPDATE_FEED: 'http://127.0.0.1:9/updates' },
    })
    let serverOutput = ''
    server.stdout.on('data', (chunk) => { serverOutput += chunk })
    server.stderr.on('data', (chunk) => { serverOutput += chunk })
    try {
      await waitForHealth(port)
      if (!fs.existsSync(path.join(serverData, 'argos.db'))) fail('O servidor não criou o banco em ARGOS_DATA_DIR.')
      const updateResponse = await fetch(`http://127.0.0.1:${port}/api/update`, { signal: AbortSignal.timeout(3000) })
      const update = await updateResponse.json()
      if (!updateResponse.ok || update.mode !== 'installed' || update.canApply !== true || update.currentVersion !== manifest.version) {
        fail('O atualizador não reconheceu a instalação como instalada.', JSON.stringify(update))
      }
      if (!fs.existsSync(path.join(installDir, '.updates'))) fail('O atualizador não criou a pasta .updates.')
    } finally {
      if (server.pid) spawnSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    }

    const uninstall = runCommand('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(installDir, 'uninstall.ps1')])
    if (uninstall.status !== 0) fail('O desinstalador falhou.', uninstall.stderr || uninstall.stdout)
    if (fs.existsSync(path.join(installDir, 'app')) || fs.existsSync(path.join(installDir, 'bin'))) {
      fail('O desinstalador não removeu app/bin.')
    }
    if (!fs.existsSync(path.join(installDir, 'data'))) fail('O desinstalador apagou os dados sem -PurgeData.')
    if (fs.existsSync(path.join(installDir, '.updates'))) fail('O desinstalador não removeu a pasta .updates.')

    console.log(JSON.stringify({
      ok: true,
      version: manifest.version,
      portableBytes: formatBytes(fs.statSync(portablePath).size),
      installerBytes: formatBytes(fs.statSync(installerPath).size),
      checksums: manifest.artifacts.map((artifact) => artifact.name),
      installedPath: installDir,
      serverData,
      serverOutput: serverOutput.trim().split(/\r?\n/).slice(-4),
    }, null, 2))
  } finally {
    if (!keep) {
      const resolved = path.resolve(temp)
      if (resolved.startsWith(path.resolve(os.tmpdir()))) fs.rmSync(resolved, { recursive: true, force: true })
    } else {
      console.log(`Smoke preservado em ${temp}`)
    }
  }
}

try {
  await main()
} catch (error) {
  console.error(`Smoke do release falhou: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
