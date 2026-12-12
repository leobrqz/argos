import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import {
  LATEST_RELEASE_URL,
  MAX_MANIFEST_BYTES,
  MAX_PACKAGE_BYTES,
  RELEASES_URL,
  UpdateError,
  isPathInside,
  normalizeRelease,
  parseChecksums,
  platformKey,
  renderPosixApplyScript,
  renderWindowsApplyLauncher,
  renderWindowsApplyScript,
  validateManifest,
} from './update-core.mjs'

const execFileAsync = promisify(execFile)
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
const STARTUP_CHECK_DELAY_MS = 10 * 1000
const CHECK_TIMEOUT_MS = 20 * 1000
const METADATA_TIMEOUT_MS = 30 * 1000
const DOWNLOAD_TIMEOUT_MS = 15 * 60 * 1000
const APPLY_LOG_NAME = 'apply.log'

const FRIENDLY = {
  update_disabled: 'As atualizações automáticas estão desativadas neste modo do Argos.',
  update_busy: 'Já existe uma atualização em andamento. Aguarde ela terminar.',
  update_not_available: 'Verifique se há uma atualização antes de baixar.',
  update_not_applicable: 'Esta instalação não pode aplicar a atualização automaticamente. Baixe a release pelo GitHub.',
  update_not_ready: 'Baixe e verifique a atualização antes de instalá-la.',
  unsupported_platform: 'Esta plataforma ainda não tem um pacote de atualização publicado.',
  missing_asset: 'A release publicada está incompleta. Tente verificar novamente mais tarde.',
  missing_release: 'Ainda não há uma release publicada para o Argos.',
  invalid_metadata: 'Os dados da atualização são inválidos. Tente verificar novamente.',
  rate_limited: 'O GitHub limitou as verificações por agora. Tente novamente em alguns minutos.',
  timeout: 'A verificação demorou demais. Confira a conexão e tente novamente.',
  network: 'Não consegui acessar o GitHub. Confira a conexão com a internet.',
  checksum: 'O pacote baixado não passou na verificação de integridade. Tente novamente.',
  extract_failed: 'Não consegui preparar o pacote baixado. Tente novamente.',
  unwritable_directory: 'Não consigo gravar na pasta do Argos. Confira as permissões e tente novamente.',
  apply_failed: 'Não consegui iniciar a atualização. Tente novamente.',
  update_failed: 'Não foi possível concluir a atualização. Tente novamente.',
}

function friendly(code) {
  return FRIENDLY[code] ?? FRIENDLY.update_failed
}

function updateError(code, message = friendly(code)) {
  return new UpdateError(code, message)
}

export function detectUpdateMode({ appRoot, dataDir, platform = process.platform, env = process.env }) {
  const parent = path.dirname(appRoot)
  const runtimeName = platform === 'win32' ? 'node.exe' : 'node'
  const packaged = fs.existsSync(path.join(appRoot, 'runtime', runtimeName))
    && fs.existsSync(path.join(appRoot, 'server', 'index.mjs'))
    && fs.existsSync(path.join(appRoot, 'dist', 'index.html'))

  if (env.ARGOS_DISABLE_UPDATE === '1') {
    return { mode: 'disabled', canCheck: false, canApply: false, reason: 'As atualizações automáticas foram desativadas por ARGOS_DISABLE_UPDATE.' }
  }
  if (env.ARGOS_DOCKER === '1' || (platform !== 'win32' && fs.existsSync('/.dockerenv'))) {
    return { mode: 'docker', canCheck: false, canApply: false, reason: 'Atualizações do contêiner são feitas pela imagem Docker. Baixe a release pelo GitHub.' }
  }
  if (!packaged) {
    if (env.ARGOS_FILE_MODE === '1') {
      return { mode: 'file', canCheck: false, canApply: false, reason: 'O modo arquivo não usa atualizações automáticas. Baixe a release pelo GitHub.' }
    }
    return { mode: 'development', canCheck: true, canApply: false, reason: 'Este é um checkout de desenvolvimento. Atualize pelo Git ou instale uma release.' }
  }

  let installRoot = null
  let restartPath = null
  let mode = 'unknown'
  let usesLauncher = false
  if (platform === 'win32') {
    if (fs.existsSync(path.join(parent, 'bin', 'argos-server.cmd'))) {
      installRoot = parent
      restartPath = path.join(parent, 'bin', 'argos-server.cmd')
      mode = 'installed'
    } else if (fs.existsSync(path.join(parent, 'Argos.exe'))) {
      installRoot = parent
      restartPath = path.join(parent, 'Argos.exe')
      mode = 'portable'
      usesLauncher = true
    } else if (fs.existsSync(path.join(parent, 'argos-server.cmd'))) {
      installRoot = parent
      restartPath = path.join(parent, 'argos-server.cmd')
      mode = 'portable'
    }
  } else if (platform === 'linux' && fs.existsSync(path.join(parent, 'argos-server'))) {
    installRoot = parent
    restartPath = path.join(parent, 'argos-server')
    mode = 'portable'
  }

  if (!installRoot || !restartPath) {
    return { mode, canCheck: true, canApply: false, reason: 'Não reconheci esta instalação como um pacote do Argos. Atualize manualmente pelo GitHub.' }
  }

  if (isPathInside(appRoot, dataDir)) {
    return {
      mode,
      installRoot,
      restartPath,
      canCheck: true,
      canApply: false,
      reason: 'A pasta de dados está dentro da pasta do aplicativo. Atualizar automaticamente poderia apagar seus dados; baixe a release manualmente.',
    }
  }

  try {
    fs.mkdirSync(path.join(installRoot, '.updates'), { recursive: true })
    fs.accessSync(installRoot, fs.constants.W_OK)
    fs.accessSync(restartPath, platform === 'win32' ? fs.constants.R_OK : fs.constants.R_OK | fs.constants.X_OK)
  } catch {
    return {
      mode,
      installRoot,
      restartPath,
      canCheck: true,
      canApply: false,
      reason: 'A pasta do Argos não permite gravação. Mova o pacote para uma pasta do seu usuário ou baixe a release manualmente.',
    }
  }

  return { mode, installRoot, restartPath, usesLauncher, canCheck: true, canApply: true, reason: null }
}

function httpError(status) {
  if (status === 403 || status === 429) return updateError('rate_limited')
  if (status === 404) return updateError('missing_release')
  return updateError('network', `O GitHub respondeu com HTTP ${status}.`)
}

async function fetchWithTimeout(fetchImpl, url, options, timeoutMs) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  timer.unref?.()
  try {
    return await fetchImpl(url, {
      ...options,
      redirect: 'follow',
      signal: controller.signal,
    })
  } catch (error) {
    if (error?.name === 'AbortError' || error?.code === 'ABORT_ERR') throw updateError('timeout')
    throw error
  } finally {
    clearTimeout(timer)
  }
}

async function readTextResponse(response, limit) {
  const text = await response.text()
  if (Buffer.byteLength(text, 'utf8') > limit) throw updateError('invalid_metadata', 'O arquivo de metadados da release é grande demais.')
  return text
}

async function downloadFile(fetchImpl, url, target, expectedBytes, report) {
  const response = await fetchWithTimeout(fetchImpl, url, {
    headers: { 'User-Agent': 'Argos updater' },
  }, DOWNLOAD_TIMEOUT_MS)
  if (!response.ok) throw httpError(response.status)
  const handle = await fs.promises.open(target, 'w')
  const hash = crypto.createHash('sha256')
  let received = 0
  let lastReport = 0
  try {
    for await (const chunk of response.body) {
      const buffer = Buffer.from(chunk)
      received += buffer.length
      if (received > MAX_PACKAGE_BYTES) throw updateError('invalid_metadata', 'O pacote de atualização excede o tamanho máximo permitido.')
      hash.update(buffer)
      await handle.write(buffer)
      const now = Date.now()
      if (now - lastReport > 120 || received === expectedBytes) {
        lastReport = now
        report(received)
      }
    }
  } finally {
    await handle.close()
  }
  return { received, sha256: hash.digest('hex') }
}

function tarBinary(platform) {
  if (platform !== 'win32') return 'tar'
  const windows = process.env.WINDIR || 'C:\\Windows'
  return path.join(windows, 'System32', 'tar.exe')
}

async function listArchive(archivePath, platform) {
  const tar = tarBinary(platform)
  const args = archivePath.toLowerCase().endsWith('.zip') ? ['-tf', archivePath] : ['-tzf', archivePath]
  const { stdout } = await execFileAsync(tar, args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024 })
  return String(stdout).split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
}

function assertSafeEntries(entries) {
  for (const entry of entries) {
    const normalized = entry.replaceAll('\\', '/')
    if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
      throw updateError('invalid_metadata', 'O pacote contém caminhos absolutos e foi recusado.')
    }
    if (normalized.split('/').includes('..')) {
      throw updateError('invalid_metadata', 'O pacote contém caminhos fora da pasta de destino e foi recusado.')
    }
  }
}

async function extractArchive(archivePath, destination, platform) {
  fs.mkdirSync(destination, { recursive: true })
  const tar = tarBinary(platform)
  const args = archivePath.toLowerCase().endsWith('.zip')
    ? ['-x', '-f', archivePath, '-C', destination]
    : ['-xzf', archivePath, '-C', destination]
  await execFileAsync(tar, args, { windowsHide: true, maxBuffer: 4 * 1024 * 1024 })
}

function cleanup(directory) {
  try { fs.rmSync(directory, { recursive: true, force: true }) } catch { /* A próxima atualização limpa. */ }
}

function assertNoLinks(directory) {
  const stack = [directory]
  while (stack.length > 0) {
    const current = stack.pop()
    let entries
    try {
      entries = fs.readdirSync(current, { withFileTypes: true })
    } catch {
      throw updateError('extract_failed', 'Não consegui inspecionar o pacote extraído.')
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name)
      let stat
      try {
        stat = fs.lstatSync(full)
      } catch {
        throw updateError('extract_failed', 'Não consegui inspecionar o pacote extraído.')
      }
      if (stat.isSymbolicLink()) {
        throw updateError('invalid_metadata', 'O pacote contém links simbólicos e foi recusado.')
      }
      if (stat.isDirectory()) stack.push(full)
    }
  }
}

function workDirectories(installRoot) {
  const updatesDir = path.join(installRoot, '.updates')
  try {
    return fs.readdirSync(updatesDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^\d+\.\d+\.\d+-\d+$/.test(entry.name))
      .map((entry) => path.join(updatesDir, entry.name))
  } catch {
    return []
  }
}

function cleanupStaleInstall(installRoot) {
  try {
    for (const entry of fs.readdirSync(installRoot)) {
      if (!/^(app|root)\.(old|failed)-/.test(entry)) continue
      const full = path.join(installRoot, entry)
      try {
        const stat = fs.statSync(full)
        if ((entry.startsWith('app.failed-') || entry.startsWith('root.old-')) && Date.now() - stat.mtimeMs < 7 * 24 * 60 * 60 * 1000) continue
        fs.rmSync(full, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
      } catch { /* a próxima inicialização tenta de novo */ }
    }
  } catch { /* pasta indisponível */ }
  const updatesDir = path.join(installRoot, '.updates')
  try {
    for (const entry of fs.readdirSync(updatesDir)) {
      if (!/^\d+\.\d+\.\d+-\d+$/.test(entry) && !/^(apply|launch)-.*\.(ps1|json|sh)$/.test(entry)) continue
      try {
        fs.rmSync(path.join(updatesDir, entry), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
      } catch { /* a próxima inicialização tenta de novo */ }
    }
  } catch { /* pasta indisponível */ }
}

function validateStagedApp(appDir, version, platform = process.platform) {
  const packageFile = path.join(appDir, 'package.json')
  if (!fs.existsSync(packageFile)) throw updateError('extract_failed')
  let packageJson
  try {
    packageJson = JSON.parse(fs.readFileSync(packageFile, 'utf8'))
  } catch {
    throw updateError('extract_failed')
  }
  if (packageJson.version !== version) {
    throw updateError('invalid_metadata', 'O pacote baixado não corresponde à versão anunciada.')
  }
  for (const required of ['server/index.mjs', 'dist/index.html']) {
    if (!fs.existsSync(path.join(appDir, required))) throw updateError('extract_failed')
  }
  const runtime = platform === 'win32' ? 'runtime/node.exe' : 'runtime/node'
  if (!fs.existsSync(path.join(appDir, runtime))) throw updateError('extract_failed')
}

export function createUpdateService({
  appRoot,
  dataDir,
  currentVersion,
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  fetchImpl = globalThis.fetch,
  shutdown = () => {},
  isBusy = () => false,
  logger = console,
  startAutomatically = true,
  feedUrl = env.ARGOS_UPDATE_FEED || LATEST_RELEASE_URL,
} = {}) {
  if (!appRoot) throw new Error('appRoot é obrigatório para o atualizador.')
  if (!dataDir) throw new Error('dataDir é obrigatório para o atualizador.')
  if (!currentVersion) throw new Error('currentVersion é obrigatório para o atualizador.')

  const detected = detectUpdateMode({ appRoot, dataDir, platform, env })
  const assetKey = platformKey(platform, arch)
  const canCheck = detected.canCheck && Boolean(assetKey)
  const canApply = detected.canApply && Boolean(assetKey)

  let status = canCheck ? 'idle' : 'disabled'
  let candidate = null
  let progress = null
  let error = null
  let checkedAt = null
  let staged = null
  let checkPromise = null
  let downloadPromise = null
  let disposed = false
  let timers = []

  if (detected.canApply && detected.installRoot) {
    const cleanupTimer = setTimeout(() => {
      if (staged || ['downloading', 'downloaded', 'applying'].includes(status)) return
      cleanupStaleInstall(detected.installRoot)
    }, 60_000)
    cleanupTimer.unref?.()
    timers.push(cleanupTimer)
  }

  const snapshot = () => ({
    status,
    currentVersion,
    availableVersion: candidate?.version ?? null,
    releaseUrl: candidate?.releaseUrl ?? RELEASES_URL,
    notes: candidate?.notes ?? '',
    publishedAt: candidate?.publishedAt ?? null,
    progress: status === 'downloading' ? progress : null,
    error,
    checkedAt,
    platform: assetKey,
    mode: detected.mode,
    canCheck,
    canApply,
    downloaded: Boolean(staged),
    reason: canCheck ? (canApply ? null : detected.reason) : (detected.reason ?? friendly('update_disabled')),
  })

  const setError = (cause) => {
    const root = cause?.cause?.code ?? cause?.code
    const code = cause instanceof UpdateError
      ? cause.code
      : ['ENOSPC', 'EACCES', 'EPERM'].includes(root)
        ? 'unwritable_directory'
        : root === 'ENOENT'
          ? 'extract_failed'
          : ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT'].includes(root)
            ? 'network'
            : 'update_failed'
    error = { code, message: cause instanceof UpdateError ? cause.message : friendly(code) }
    status = 'error'
    progress = null
    logger.error?.(`[argos] atualização: ${code}`, cause)
  }

  async function check() {
    if (!canCheck) return snapshot()
    if (checkPromise) return checkPromise
    if (['downloading', 'downloaded', 'applying'].includes(status)) throw updateError('update_busy')
    status = 'checking'
    error = null
    progress = null
    checkPromise = (async () => {
      try {
        const response = await fetchWithTimeout(fetchImpl, feedUrl, {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': `Argos/${currentVersion}`,
          },
        }, CHECK_TIMEOUT_MS)
        if (!response.ok) throw httpError(response.status)
        const text = await readTextResponse(response, MAX_MANIFEST_BYTES)
        let payload
        try {
          payload = JSON.parse(text)
        } catch {
          throw updateError('invalid_metadata')
        }
        candidate = normalizeRelease(payload, { currentVersion, platform, arch, allowLocalAssets: env.ARGOS_UPDATE_TEST === '1' })
        checkedAt = Date.now()
        if (!candidate) {
          status = 'upToDate'
          return snapshot()
        }
        status = 'available'
        return snapshot()
      } catch (cause) {
        candidate = null
        setError(cause)
        return snapshot()
      } finally {
        checkPromise = null
      }
    })()
    return checkPromise
  }

  async function resolveIntegrity(selected) {
    if (selected.manifest) {
      const response = await fetchWithTimeout(fetchImpl, selected.manifest.url, {
        headers: { 'User-Agent': `Argos/${currentVersion}` },
      }, METADATA_TIMEOUT_MS)
      if (!response.ok) throw httpError(response.status)
      const text = await readTextResponse(response, MAX_MANIFEST_BYTES)
      const integrity = validateManifest(text, {
        version: selected.version,
        platform: selected.platform,
        packageName: selected.package.name,
      })
      if (integrity.bytes !== selected.package.size) {
        throw updateError('invalid_metadata', 'O tamanho do pacote no manifesto não corresponde ao arquivo da release.')
      }
      return { ...integrity, source: 'manifest' }
    }
    if (selected.checksums) {
      const response = await fetchWithTimeout(fetchImpl, selected.checksums.url, {
        headers: { 'User-Agent': `Argos/${currentVersion}` },
      }, METADATA_TIMEOUT_MS)
      if (!response.ok) throw httpError(response.status)
      const text = await readTextResponse(response, MAX_MANIFEST_BYTES)
      const checksum = parseChecksums(text, selected.package.name)
      if (!checksum) throw updateError('invalid_metadata', 'O pacote não está listado no arquivo de checksums da release.')
      return { ...checksum, bytes: selected.package.size, source: 'checksums' }
    }
    throw updateError('missing_asset')
  }

  async function performDownload(selected) {
    const updatesDir = path.join(detected.installRoot, '.updates')
    const workDir = path.join(updatesDir, `${selected.version}-${Date.now()}`)
    const archivePath = path.join(workDir, selected.package.name)
    const extractDir = path.join(workDir, 'extract')
    try {
      fs.mkdirSync(workDir, { recursive: true })
      const integrity = await resolveIntegrity(selected)
      progress = { percent: 0, transferredBytes: 0, totalBytes: integrity.bytes }
      const downloaded = await downloadFile(fetchImpl, selected.package.url, archivePath, integrity.bytes, (received) => {
        const percent = integrity.bytes > 0 ? Math.min(99, Math.floor((received / integrity.bytes) * 100)) : 0
        progress = { percent, transferredBytes: received, totalBytes: integrity.bytes }
      })
      if (downloaded.received !== integrity.bytes) {
        throw updateError('checksum', 'O tamanho do pacote baixado não corresponde ao manifesto da release.')
      }
      if (downloaded.sha256 !== integrity.sha256) {
        throw updateError('checksum')
      }
      const entries = await listArchive(archivePath, platform)
      assertSafeEntries(entries)
      await extractArchive(archivePath, extractDir, platform)
      assertNoLinks(extractDir)
      const appDir = path.join(extractDir, 'app')
      validateStagedApp(appDir, selected.version, platform)
      if (detected.usesLauncher && platform === 'win32' && !fs.existsSync(path.join(extractDir, 'Argos.exe'))) {
        throw updateError('invalid_metadata', 'O pacote não contém o launcher Argos.exe esperado.')
      }
      staged = { appDir, rootDir: extractDir, archivePath, workDir, version: selected.version }
      status = 'downloaded'
      progress = { percent: 100, transferredBytes: integrity.bytes, totalBytes: integrity.bytes }
      error = null
      for (const directory of workDirectories(detected.installRoot)) {
        if (directory !== workDir) cleanup(directory)
      }
    } catch (cause) {
      staged = null
      cleanup(workDir)
      setError(cause)
    } finally {
      downloadPromise = null
    }
  }

  function download() {
    if (!canApply) throw updateError('update_not_applicable')
    if (!candidate) throw updateError('update_not_available')
    if (downloadPromise || ['downloading', 'applying'].includes(status)) throw updateError('update_busy')
    if (status !== 'available') throw updateError('update_not_available')
    status = 'downloading'
    error = null
    progress = { percent: 0, transferredBytes: 0, totalBytes: candidate.package.size }
    const selected = candidate
    downloadPromise = performDownload(selected)
    return snapshot()
  }

  async function apply() {
    if (!canApply) throw updateError('update_not_applicable')
    if (status !== 'downloaded' || !staged) throw updateError('update_not_ready')
    if (isBusy()) throw updateError('update_busy', 'Termine a verificação em andamento antes de atualizar o Argos.')
    const updatesDir = path.join(detected.installRoot, '.updates')
    const logPath = path.join(updatesDir, APPLY_LOG_NAME)
    const stamp = `${staged.version}-${Date.now()}`
    const healthHost = env.HOST && !['0.0.0.0', '::', '::0'].includes(env.HOST) ? env.HOST : '127.0.0.1'
    const port = Number(env.PORT) || 8787
    const healthUrl = `http://${healthHost}:${port}/api/health`
    status = 'applying'
    progress = null
    error = null
    try {
      if (platform === 'win32') {
        const scriptPath = path.join(updatesDir, `apply-${stamp}.ps1`)
        const launcherPath = path.join(updatesDir, `launch-${stamp}.ps1`)
        const configPath = path.join(updatesDir, `apply-${stamp}.json`)
        const environment = {}
        for (const name of [
          'ARGOS_SCAN_TIMEOUT_MS',
          'ARGOS_HEADLESS',
          'ARGOS_FILE_MODE',
          'PLAYWRIGHT_BROWSERS_PATH',
          'HTTP_PROXY',
          'HTTPS_PROXY',
          'NO_PROXY',
          'ARGOS_UPDATE_FEED',
          'ARGOS_UPDATE_TEST',
          'ARGOS_DISABLE_UPDATE',
          'ARGOS_NO_OPEN',
          'NODE_ENV',
        ]) {
          if (env[name] !== undefined && env[name] !== '') environment[name] = String(env[name])
        }
        environment.ARGOS_DATA_DIR = dataDir
        environment.HOST = env.HOST || '127.0.0.1'
        environment.PORT = String(port)
        const launcherPid = Number(env.ARGOS_LAUNCHER_PID) || 0
        fs.writeFileSync(scriptPath, renderWindowsApplyScript(), 'utf8')
        fs.writeFileSync(launcherPath, renderWindowsApplyLauncher(), 'utf8')
        fs.writeFileSync(configPath, JSON.stringify({
          parentPid: process.pid,
          installRoot: detected.installRoot,
          stagedApp: staged.appDir,
          stagedRoot: staged.rootDir,
          replaceRoot: detected.usesLauncher,
          launcherPid,
          version: staged.version,
          restartPath: detected.restartPath,
          healthUrl,
          workDir: staged.workDir,
          logPath,
          launcherPath,
          environment,
        }, null, 2), 'utf8')
        const powershell = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
        await execFileAsync(powershell, [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy', 'Bypass',
          '-File', launcherPath,
          '-ConfigPath', configPath,
          '-ApplyScript', scriptPath,
          '-LogPath', logPath,
        ], {
          cwd: detected.installRoot,
          windowsHide: true,
          timeout: 15000,
        })
      } else {
        const scriptPath = path.join(updatesDir, `apply-${stamp}.sh`)
        fs.writeFileSync(scriptPath, renderPosixApplyScript(), { encoding: 'utf8', mode: 0o755 })
        const child = spawn('/bin/sh', [
          scriptPath,
          String(process.pid),
          detected.installRoot,
          staged.appDir,
          staged.version,
          detected.restartPath,
          healthUrl,
          staged.workDir,
          logPath,
        ], {
          cwd: detected.installRoot,
          detached: true,
          stdio: 'ignore',
          env: process.env,
        })
        if (!child.pid) throw updateError('apply_failed')
        child.unref()
      }
    } catch (cause) {
      const failure = cause instanceof UpdateError ? cause : updateError('apply_failed')
      setError(failure)
      status = 'downloaded'
      throw failure
    }
    return snapshot()
  }

  function start() {
    if (!canCheck || !startAutomatically || disposed) return
    const startup = setTimeout(() => {
      if (disposed) return
      void check().catch(() => {})
    }, STARTUP_CHECK_DELAY_MS)
    startup.unref?.()
    const interval = setInterval(() => {
      if (disposed) return
      if (['idle', 'upToDate', 'available', 'error'].includes(status)) void check().catch(() => {})
    }, CHECK_INTERVAL_MS)
    interval.unref?.()
    timers.push(startup, interval)
  }

  function dispose() {
    disposed = true
    for (const timer of timers) clearTimeout(timer)
    timers = []
  }

  return {
    snapshot,
    check,
    download,
    apply,
    start,
    dispose,
    get detected() { return detected },
    get feedUrl() { return feedUrl },
    shutdown,
  }
}

function isLoopback(request) {
  const address = request.socket?.remoteAddress ?? ''
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

function updateGuard(request, response, next) {
  if (!isLoopback(request)) {
    return response.status(403).json({ error: { code: 'update_forbidden', message: 'A atualização só pode ser controlada neste computador.' } })
  }
  if (request.get('x-argos-update') !== '1') {
    return response.status(403).json({ error: { code: 'update_forbidden', message: 'Solicitação de atualização não autorizada.' } })
  }
  return next()
}

function sendError(response, cause) {
  const code = cause instanceof UpdateError ? cause.code : 'update_failed'
  const message = cause instanceof UpdateError ? cause.message : friendly(code)
  const status = code === 'update_busy' ? 409 : code === 'update_not_applicable' ? 409 : code === 'update_not_available' ? 409 : code === 'update_not_ready' ? 409 : 500
  return response.status(status).json({ error: { code, message } })
}

export function registerUpdateRoutes(app, service) {
  app.get('/api/update', (request, response) => {
    response.json(service.snapshot())
  })

  app.post('/api/update/check', updateGuard, async (request, response) => {
    try {
      return response.json(await service.check())
    } catch (cause) {
      return sendError(response, cause)
    }
  })

  app.post('/api/update/download', updateGuard, (request, response) => {
    try {
      return response.status(202).json(service.download())
    } catch (cause) {
      return sendError(response, cause)
    }
  })

  app.post('/api/update/apply', updateGuard, async (request, response) => {
    try {
      const result = await service.apply()
      response.status(202).json(result)
      const finish = service.shutdown
      setTimeout(() => {
        try { finish() } catch { /* O processo pode já ter encerrado. */ }
      }, 900).unref?.()
      return undefined
    } catch (cause) {
      return sendError(response, cause)
    }
  })
}

// Used by tests and by the release smoke script to verify the archive layout.
export async function inspectUpdateArchive(archivePath, platform = process.platform) {
  const entries = await listArchive(archivePath, platform)
  assertSafeEntries(entries)
  return entries
}
