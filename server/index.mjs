import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { createArchiveStore } from './archive-store.mjs'
import { scanInstagram } from './instagram.mjs'
import { ScanError, normalizeLimit, normalizeUsername } from './scan-core.mjs'
import { normalizeSweepInput } from './sweep-core.mjs'
import { ACTIVITY_TYPES } from './activity-core.mjs'
import { createSweepScheduler } from './sweep-scheduler.mjs'
import { deliverToWebhooks, postWebhook, testPayload } from './webhooks.mjs'
import { radarPayload } from './radar-core.mjs'
import { createRuleEngine } from './rule-engine.mjs'
import { createUpdateService, registerUpdateRoutes } from './update-service.mjs'
import { DATA_DIR } from './paths.mjs'
import { findBrowserSession } from './browser-session.mjs'
import {
  clearManualSession,
  loadManualSession,
  manualSessionToCookies,
  parseManualInput,
  saveManualSession,
} from './session-store.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGE_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version
const PORT = Number(process.env.PORT) || 8787
const HOST = process.env.HOST || '127.0.0.1'
// File mode is for local archive/import containers without browser or credentials.
const FILE_MODE = process.env.ARGOS_FILE_MODE === '1'
const JOB_TTL_MS = 30 * 60 * 1000
const SCAN_TIMEOUT_MS = Number(process.env.ARGOS_SCAN_TIMEOUT_MS) || 15 * 60 * 1000

const SERVER_INFO_FILE = path.join(DATA_DIR, 'server.json')
const INSTANCE_LOCK_NAME = process.platform === 'win32'
  ? `argos-${crypto.createHash('sha256').update(DATA_DIR.toLowerCase()).digest('hex').slice(0, 24)}`
  : null
let instanceLock = null

function acquireInstanceLock() {
  if (!INSTANCE_LOCK_NAME) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const lock = net.createServer((socket) => socket.end())
    lock.once('error', (error) => {
      lock.close()
      if (error?.code === 'EADDRINUSE') {
        const conflict = new Error('Já existe um servidor Argos usando esta pasta de dados.')
        conflict.code = 'data_dir_in_use'
        reject(conflict)
        return
      }
      reject(error)
    })
    lock.listen(`\\\\.\\pipe\\${INSTANCE_LOCK_NAME}`, () => {
      instanceLock = lock
      resolve()
    })
  })
}

function writeServerInfo() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true })
    const target = SERVER_INFO_FILE
    const temporary = `${target}.${process.pid}.tmp`
    fs.writeFileSync(temporary, `${JSON.stringify({
      app: 'argos',
      version: PACKAGE_VERSION,
      instance: process.env.ARGOS_INSTANCE_ID || null,
      pid: process.pid,
      port: PORT,
      dataDir: DATA_DIR,
      startedAt: new Date().toISOString(),
    }, null, 2)}\n`, 'utf8')
    fs.renameSync(temporary, target)
  } catch (error) {
    console.error('[argos] não consegui registrar server.json:', error.message)
  }
}

function removeServerInfo() {
  try {
    const current = JSON.parse(fs.readFileSync(SERVER_INFO_FILE, 'utf8'))
    if (Number(current.pid) === process.pid) fs.rmSync(SERVER_INFO_FILE, { force: true })
  } catch { /* arquivo ausente ou já substituído */ }
}

try {
  await acquireInstanceLock()
} catch (error) {
  if (error?.code === 'data_dir_in_use') {
    console.error(`[argos] ${error.message} Use outra pasta de dados (ARGOS_DATA_DIR) ou encerre o outro processo.`)
    process.exit(1)
  }
  throw error
}

const jobs = new Map()
let activeJobId = null
const archive = createArchiveStore()
const ruleEngine = createRuleEngine({ archive })
const scheduler = createSweepScheduler({
  archive,
  startScan: startScheduledScan,
  deliver: (event, payload) => deliverToWebhooks({ archive, event, payload }),
  evaluateRules: (events) => ruleEngine.evaluate(events),
})

const app = express()
app.disable('x-powered-by')
app.use(express.json({ limit: '64mb' }))
app.use((request, response, next) => {
  response.setHeader('Cache-Control', 'no-store')
  next()
})

let shutdownServer = () => {}
const updateService = createUpdateService({
  appRoot: ROOT,
  dataDir: DATA_DIR,
  currentVersion: PACKAGE_VERSION,
  env: process.env,
  isBusy: () => Boolean(activeJobId),
  shutdown: () => shutdownServer(),
})
registerUpdateRoutes(app, updateService)

function resolveSession() {
  if (FILE_MODE) return null
  const manual = loadManualSession()
  if (manual) return manualSessionToCookies(manual)
  return findBrowserSession()
}

function connectionPayload(session) {
  if (!session) {
    return {
      connected: false,
      source: null,
      browserName: null,
      expiresAt: null,
      cookieCount: 0,
      message: 'Nenhuma sessão do Instagram encontrada. Entre no Instagram pelo Firefox ou Chrome, ou informe o sessionid manualmente.',
    }
  }
  const browserName = session.browserName ?? (session.source === 'firefox' ? 'Firefox' : session.source === 'chrome' ? 'Chrome' : null)
  return {
    connected: true,
    source: session.source,
    browserName,
    expiresAt: session.expiresAt ?? null,
    cookieCount: session.cookies.length,
    message: session.source === 'manual'
      ? 'Sessão manual salva neste computador.'
      : `Sessão encontrada no ${browserName ?? 'navegador'} deste computador.`,
  }
}

function readConnection() {
  try {
    return connectionPayload(resolveSession())
  } catch {
    return {
      connected: false,
      source: null,
      expiresAt: null,
      cookieCount: 0,
      message: 'Não consegui ler a sessão dos navegadores. Feche o Firefox ou o Chrome e tente novamente, ou informe o sessionid manualmente.',
    }
  }
}

function publicJob(job) {
  return {
    id: job.id,
    username: job.username,
    status: job.status,
    progress: job.progress,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt ?? null,
    result: job.result,
    error: job.error ?? null,
  }
}

function createJob({ username, limit, cookies, browser, profile }) {
  const id = crypto.randomUUID()
  const job = {
    id,
    username,
    status: 'running',
    startedAt: new Date().toISOString(),
    progress: { stage: 'starting', followers: 0, following: 0, message: 'Preparando a verificação…' },
  }
  jobs.set(id, job)
  activeJobId = id
  const controller = new AbortController()
  const timeout = setTimeout(() => {
    job.timedOut = true
    controller.abort()
  }, SCAN_TIMEOUT_MS)
  timeout.unref?.()

  job.promise = scanInstagram({
    username,
    limit,
    cookies,
    browser,
    profile,
    signal: controller.signal,
    onProgress: (progress) => { job.progress = progress },
  }).then((result) => {
    job.status = 'done'
    job.result = result
    job.progress = {
      stage: 'done',
      followers: result.followers.length,
      following: result.following.length,
      message: 'Verificação concluída.',
    }
    console.log(`[argos] @${username}: ${result.followers.length} seguidores, ${result.following.length} seguindo (${Math.round(result.durationMs / 1000)}s)`)
    return result
  }).catch((error) => {
    job.status = 'error'
    job.error = job.timedOut
      ? { code: 'scan_timeout', message: 'A verificação passou do tempo limite e foi encerrada. Tente de novo.' }
      : error instanceof ScanError
        ? { code: error.code, message: error.message }
        : { code: 'scan_failed', message: 'A verificação falhou. Tente novamente em alguns instantes.' }
    console.error(`[argos] falha ao verificar @${username}:`, job.timedOut ? 'timeout' : error instanceof ScanError ? `${error.code}: ${error.message}` : error)
    return null
  }).finally(() => {
    clearTimeout(timeout)
    job.finishedAt = new Date().toISOString()
    if (activeJobId === id) activeJobId = null
    const timer = setTimeout(() => jobs.delete(id), JOB_TTL_MS)
    timer.unref?.()
  })

  return job
}

function startScheduledScan({ username, limit }) {
  if (FILE_MODE) {
    const error = new Error('Verificações ao vivo estão desativadas no modo arquivo.')
    error.code = 'file_mode'
    throw error
  }
  if (activeJobId) {
    const error = new Error('Já existe uma verificação em andamento. Aguarde ela terminar.')
    error.code = 'scan_busy'
    throw error
  }
  let session
  try {
    session = resolveSession()
  } catch {
    session = null
  }
  if (!session) {
    const error = new Error('Nenhuma sessão do Instagram encontrada. Entre no Instagram pelo Firefox ou Chrome e tente de novo.')
    error.code = 'no_session'
    throw error
  }
  const job = createJob({ username, limit, cookies: session.cookies, browser: session.browser, profile: session.profile })
  return job.promise.then(() => job)
}

async function refreshRadarAndNotify() {
  const result = archive.refreshRadar()
  if (result.changes.length > 0) {
    await deliverToWebhooks({ archive, event: 'radar', payload: radarPayload(result) })
    await ruleEngine.evaluate(result.changes.map((change) => ({
      type: change.type === 'appeared' ? 'radar-appeared' : change.type === 'disappeared' ? 'radar-disappeared' : 'radar-relation',
      handle: change.handle,
      account: change.account,
      at: result.at,
      from: change.from,
      to: change.to,
    })))
  }
  return result
}

app.get('/api/health', (request, response) => {
  response.json({
    ok: true,
    app: 'argos',
    version: PACKAGE_VERSION,
    instance: process.env.ARGOS_INSTANCE_ID || null,
    pid: process.pid,
    dataDir: DATA_DIR,
  })
})

app.get('/api/connection', (request, response) => {
  response.json(readConnection())
})

app.post('/api/connection/detect', (request, response) => {
  if (FILE_MODE) return response.json(connectionPayload(null))
  response.json(readConnection())
})

app.post('/api/connection/manual', (request, response) => {
  if (FILE_MODE) {
    return response.status(409).json({ error: { code: 'file_mode', message: 'Sessões estão desativadas no modo arquivo.' } })
  }
  const body = request.body ?? {}
  const parsed = parseManualInput(body.cookie ?? body.sessionId, body.csrfToken, body.browser)
  if (!parsed) {
    return response.status(400).json({
      error: { code: 'invalid_session', message: 'Informe um sessionid válido do Instagram.' },
    })
  }
  saveManualSession(parsed)
  return response.json(readConnection())
})

app.delete('/api/connection/manual', (request, response) => {
  if (FILE_MODE) return response.json(connectionPayload(null))
  clearManualSession()
  response.json(readConnection())
})

app.post('/api/scan', (request, response) => {
  if (FILE_MODE) {
    return response.status(409).json({ error: { code: 'file_mode', message: 'Verificações ao vivo estão desativadas no modo arquivo.' } })
  }
  if (activeJobId) {
    return response.status(409).json({
      error: { code: 'scan_busy', message: 'Já existe uma verificação em andamento. Aguarde ela terminar.' },
    })
  }

  const username = normalizeUsername(request.body?.username)
  if (!username) {
    return response.status(400).json({
      error: { code: 'invalid_username', message: 'Informe um @ ou link de perfil válido do Instagram.' },
    })
  }
  const limit = normalizeLimit(request.body?.limit)

  let session
  try {
    session = resolveSession()
  } catch {
    session = null
  }
  if (!session) {
    return response.status(401).json({
      error: { code: 'no_session', message: 'Nenhuma sessão do Instagram encontrada. Entre no Instagram pelo Firefox ou Chrome e tente de novo.' },
    })
  }

  const job = createJob({ username, limit, cookies: session.cookies, browser: session.browser, profile: session.profile })
  return response.status(202).json({ jobId: job.id, job: publicJob(job) })
})

app.get('/api/scan/:jobId', (request, response) => {
  const job = jobs.get(request.params.jobId)
  if (!job) {
    return response.status(404).json({
      error: { code: 'job_not_found', message: 'Esta verificação não está mais disponível.' },
    })
  }
  return response.json(publicJob(job))
})

app.get('/api/archive', (request, response) => {
  response.json(archive.loadAccountData())
})

app.get('/api/archive/backup', (request, response) => {
  response.json(archive.createBackup())
})

app.get('/api/archive/lists/:snapshotKey', (request, response) => {
  const lists = archive.loadSnapshotLists(request.params.snapshotKey)
  if (!lists) {
    return response.status(404).json({
      error: { code: 'snapshot_not_found', message: 'Esta verificação não está mais disponível.' },
    })
  }
  return response.json(lists)
})

app.post('/api/archive/snapshots', (request, response) => {
  try {
    const snapshot = archive.saveSnapshot(request.body?.handle, request.body)
    const events = archive.buildSnapshotEvents(snapshot.accountHandle, snapshot.snapshotKey)
    if (snapshot.identityChange) {
      events.push({
        type: 'identity-change',
        handle: snapshot.identityChange.to,
        account: snapshot.identityChange.to,
        at: snapshot.identityChange.detectedAt,
        from: snapshot.identityChange.from,
        to: snapshot.identityChange.to,
      })
    }
    void ruleEngine.evaluate(events)
    void refreshRadarAndNotify()
    return response.status(201).json(snapshot)
  } catch (error) {
    return response.status(400).json({
      error: { code: 'invalid_snapshot', message: error instanceof Error ? error.message : 'Não consegui salvar esta verificação.' },
    })
  }
})

app.post('/api/archive/manual-profiles', (request, response) => {
  try {
    const profile = archive.addManualProfile(request.body?.handle, request.body?.private !== false)
    return response.status(201).json(profile)
  } catch (error) {
    return response.status(400).json({
      error: { code: 'invalid_manual_profile', message: error instanceof Error ? error.message : 'Não consegui adicionar este perfil.' },
    })
  }
})

app.post('/api/archive/restore', (request, response) => {
  try {
    const restored = archive.restoreBackup(request.body)
    return response.json({ restored })
  } catch (error) {
    return response.status(400).json({
      error: { code: 'invalid_backup', message: error instanceof Error ? error.message : 'Não consegui restaurar este backup.' },
    })
  }
})

app.delete('/api/archive/accounts/:handle', (request, response) => {
  try {
    const removed = archive.removeAccount(request.params.handle)
    return response.json({ removed })
  } catch (error) {
    return response.status(500).json({
      error: { code: 'archive_delete_failed', message: error instanceof Error ? error.message : 'Não consegui apagar este perfil.' },
    })
  }
})

app.get('/api/sweeps', (request, response) => {
  response.json({ sweeps: archive.loadSweeps() })
})

app.post('/api/sweeps', (request, response) => {
  try {
    const input = normalizeSweepInput(request.body)
    const sweep = archive.saveSweep(null, input)
    return response.status(201).json(sweep)
  } catch (error) {
    return response.status(400).json({
      error: { code: 'invalid_sweep', message: error instanceof Error ? error.message : 'Não consegui salvar esta varredura.' },
    })
  }
})

app.put('/api/sweeps/:id', (request, response) => {
  try {
    if (!archive.loadSweep(request.params.id)) {
      return response.status(404).json({ error: { code: 'sweep_not_found', message: 'Varredura não encontrada.' } })
    }
    const input = normalizeSweepInput(request.body)
    return response.json(archive.saveSweep(request.params.id, input))
  } catch (error) {
    return response.status(400).json({
      error: { code: 'invalid_sweep', message: error instanceof Error ? error.message : 'Não consegui salvar esta varredura.' },
    })
  }
})

app.put('/api/sweeps/:id/enabled', (request, response) => {
  try {
    const enabled = Boolean(request.body?.enabled)
    return response.json(archive.setSweepEnabled(request.params.id, enabled))
  } catch (error) {
    return response.status(400).json({
      error: { code: 'sweep_toggle_failed', message: error instanceof Error ? error.message : 'Não consegui alterar esta varredura.' },
    })
  }
})

app.delete('/api/sweeps/:id', (request, response) => {
  const removed = archive.deleteSweep(request.params.id)
  response.json({ removed })
})

app.post('/api/sweeps/:id/run', (request, response) => {
  if (FILE_MODE) {
    return response.status(409).json({ error: { code: 'file_mode', message: 'Verificações ao vivo estão desativadas no modo arquivo.' } })
  }
  try {
    const run = scheduler.runNow(request.params.id)
    return response.status(202).json(run)
  } catch (error) {
    return response.status(409).json({
      error: { code: 'sweep_run_failed', message: error instanceof Error ? error.message : 'Não consegui iniciar esta varredura.' },
    })
  }
})

app.get('/api/sweeps/runs', (request, response) => {
  const limit = Math.min(100, Math.max(1, Number(request.query.limit) || 30))
  response.json({ runs: archive.loadSweepRuns(limit) })
})

app.get('/api/sweeps/runs/:id', (request, response) => {
  const run = archive.loadSweepRun(request.params.id)
  if (!run) return response.status(404).json({ error: { code: 'run_not_found', message: 'Execução não encontrada.' } })
  return response.json(run)
})

app.post('/api/sweeps/runs/:id/cancel', (request, response) => {
  const run = scheduler.cancel(request.params.id)
  if (!run) return response.status(404).json({ error: { code: 'run_not_found', message: 'Execução não encontrada.' } })
  return response.json(run)
})

app.get('/api/webhooks', (request, response) => {
  response.json({ webhooks: archive.loadWebhooks() })
})

app.post('/api/webhooks', (request, response) => {
  try {
    return response.status(201).json(archive.saveWebhook(null, request.body))
  } catch (error) {
    return response.status(400).json({
      error: { code: 'invalid_webhook', message: error instanceof Error ? error.message : 'Não consegui salvar este webhook.' },
    })
  }
})

app.put('/api/webhooks/:id', (request, response) => {
  try {
    return response.json(archive.saveWebhook(request.params.id, request.body))
  } catch (error) {
    return response.status(400).json({
      error: { code: 'invalid_webhook', message: error instanceof Error ? error.message : 'Não consegui salvar este webhook.' },
    })
  }
})

app.delete('/api/webhooks/:id', (request, response) => {
  response.json({ removed: archive.deleteWebhook(request.params.id) })
})

app.post('/api/webhooks/:id/test', async (request, response) => {
  const webhook = archive.loadWebhooks().find((item) => item.id === request.params.id)
  if (!webhook) return response.status(404).json({ error: { code: 'webhook_not_found', message: 'Webhook não encontrado.' } })
  try {
    const result = await postWebhook(webhook, testPayload(webhook))
    archive.recordWebhookDelivery(webhook.id, result.status, result.ok ? null : `HTTP ${result.status}`)
    return response.json({ ok: result.ok, status: result.status })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Falha de rede'
    archive.recordWebhookDelivery(webhook.id, null, message)
    return response.status(502).json({ error: { code: 'webhook_failed', message } })
  }
})

app.get('/api/favorites', (request, response) => {
  response.json({ favorites: archive.loadFavorites() })
})

app.put('/api/favorites/:handle', (request, response) => {
  try {
    const favorites = archive.addFavorite(request.params.handle)
    return response.json({ favorites })
  } catch (error) {
    return response.status(400).json({
      error: { code: 'invalid_favorite', message: error instanceof Error ? error.message : 'Não consegui favoritar este perfil.' },
    })
  }
})

app.delete('/api/favorites/:handle', (request, response) => {
  try {
    const favorites = archive.removeFavorite(request.params.handle)
    return response.json({ favorites })
  } catch (error) {
    return response.status(500).json({
      error: { code: 'favorite_delete_failed', message: error instanceof Error ? error.message : 'Não consegui remover este favorito.' },
    })
  }
})

app.get('/api/flagged', (request, response) => {
  response.json({ flagged: archive.loadFlagged() })
})

app.put('/api/flagged/:handle', (request, response) => {
  try {
    const flagged = archive.flagProfile(request.params.handle, request.body ?? {})
    return response.json({ flagged })
  } catch (error) {
    return response.status(400).json({
      error: { code: 'invalid_flag', message: error instanceof Error ? error.message : 'Não consegui sinalizar este perfil.' },
    })
  }
})

app.delete('/api/flagged/:handle', (request, response) => {
  try {
    const flagged = archive.unflagProfile(request.params.handle)
    return response.json({ flagged })
  } catch (error) {
    return response.status(500).json({
      error: { code: 'flag_delete_failed', message: error instanceof Error ? error.message : 'Não consegui remover o alerta deste perfil.' },
    })
  }
})

app.get('/api/archived', (request, response) => {
  response.json({ archived: archive.loadArchived() })
})

app.put('/api/archived/:handle', (request, response) => {
  try {
    const archived = archive.archiveProfile(request.params.handle)
    return response.json({ archived })
  } catch (error) {
    return response.status(400).json({
      error: { code: 'archive_profile_failed', message: error instanceof Error ? error.message : 'Não consegui arquivar este perfil.' },
    })
  }
})

app.delete('/api/archived/:handle', (request, response) => {
  try {
    const archived = archive.unarchiveProfile(request.params.handle)
    return response.json({ archived })
  } catch (error) {
    return response.status(500).json({
      error: { code: 'unarchive_profile_failed', message: error instanceof Error ? error.message : 'Não consegui desarquivar este perfil.' },
    })
  }
})

app.get('/api/graph', (request, response) => {
  try {
    response.json(archive.getGraph())
  } catch (error) {
    console.error('[argos] falha ao montar o grafo:', error)
    response.status(500).json({
      error: { code: 'graph_failed', message: 'Não consegui montar o grafo de relações.' },
    })
  }
})

app.get('/api/activity', (request, response) => {
  try {
    const limit = Math.min(1000, Math.max(1, Number(request.query.limit) || 300))
    const account = normalizeUsername(request.query.account) ?? ''
    const type = ACTIVITY_TYPES.includes(request.query.type) ? request.query.type : ''
    const since = Math.max(0, Number(request.query.since) || 0)
    response.json(archive.getActivityFeed({ limit, account, type, since }))
  } catch (error) {
    console.error('[argos] falha ao montar a atividade:', error)
    response.status(500).json({
      error: { code: 'activity_failed', message: 'Não consegui montar o feed de atividade.' },
    })
  }
})

app.get('/api/compare', (request, response) => {
  try {
    const handles = String(request.query.handles ?? '')
      .split(',')
      .map((handle) => handle.trim())
      .filter(Boolean)
    if (handles.length < 2) {
      return response.status(400).json({ error: { code: 'compare_needs_two', message: 'Escolha pelo menos dois perfis para comparar.' } })
    }
    return response.json(archive.compareProfiles(handles))
  } catch (error) {
    return response.status(400).json({
      error: { code: 'compare_failed', message: error instanceof Error ? error.message : 'Não consegui comparar os perfis.' },
    })
  }
})

app.get('/api/history/:handle', (request, response) => {
  const history = archive.getProfileHistory(request.params.handle)
  if (!history) return response.status(404).json({ error: { code: 'history_not_found', message: 'Perfil não encontrado ou arquivado.' } })
  return response.json(history)
})

app.get('/api/search', (request, response) => {
  const query = String(request.query.q ?? '')
  const limit = Math.min(50, Math.max(1, Number(request.query.limit) || 20))
  response.json(archive.search(query, limit))
})

app.get('/api/radar', (request, response) => {
  response.json({ handles: archive.loadRadar(), events: archive.loadRadarEvents(60) })
})

app.get('/api/radar/events', (request, response) => {
  response.json({ events: archive.loadRadarEvents(Number(request.query.limit) || 60) })
})

app.post('/api/radar', (request, response) => {
  try {
    const handle = archive.addRadarHandle(request.body?.handle, request.body?.note)
    return response.status(201).json(handle)
  } catch (error) {
    return response.status(400).json({
      error: { code: 'invalid_radar_handle', message: error instanceof Error ? error.message : 'Não consegui adicionar ao radar.' },
    })
  }
})

app.put('/api/radar/:handle', (request, response) => {
  try {
    return response.json(archive.updateRadarHandle(request.params.handle, request.body ?? {}))
  } catch (error) {
    return response.status(400).json({
      error: { code: 'radar_update_failed', message: error instanceof Error ? error.message : 'Não consegui atualizar este handle.' },
    })
  }
})

app.delete('/api/radar/:handle', (request, response) => {
  response.json({ removed: archive.deleteRadarHandle(request.params.handle) })
})

app.post('/api/radar/refresh', async (request, response) => {
  try {
    const result = await refreshRadarAndNotify()
    return response.json({ ...result, handles: archive.loadRadar(), events: archive.loadRadarEvents(60) })
  } catch (error) {
    return response.status(500).json({
      error: { code: 'radar_refresh_failed', message: error instanceof Error ? error.message : 'Não consegui atualizar o radar.' },
    })
  }
})

app.get('/api/identity-changes', (request, response) => {
  const limit = Math.min(300, Math.max(1, Number(request.query.limit) || 50))
  const since = Math.max(0, Number(request.query.since) || 0)
  response.json({ changes: archive.loadIdentityChanges(limit, since) })
})

app.get('/api/insights', (request, response) => {
  const days = Math.min(365, Math.max(1, Number(request.query.days) || 30))
  response.json(archive.getInsights(days))
})

app.get('/api/coverage', (request, response) => {
  const limit = Math.min(30, Math.max(1, Number(request.query.limit) || 8))
  response.json(archive.getCoverageRecommendations(limit))
})

app.get('/api/rules', (request, response) => {
  response.json({ rules: archive.loadRules(), runs: archive.loadRuleRuns(80) })
})

app.get('/api/rules/runs', (request, response) => {
  response.json({ runs: archive.loadRuleRuns(Number(request.query.limit) || 80) })
})

app.post('/api/rules', (request, response) => {
  try {
    return response.status(201).json(archive.saveRule(null, request.body))
  } catch (error) {
    return response.status(400).json({
      error: { code: 'invalid_rule', message: error instanceof Error ? error.message : 'Não consegui salvar esta regra.' },
    })
  }
})

app.post('/api/rules/preview', (request, response) => {
  try {
    return response.json(archive.previewRule(request.body))
  } catch (error) {
    return response.status(400).json({
      error: { code: 'invalid_rule_preview', message: error instanceof Error ? error.message : 'Não consegui simular esta regra.' },
    })
  }
})

app.put('/api/rules/:id', (request, response) => {
  try {
    return response.json(archive.saveRule(request.params.id, request.body))
  } catch (error) {
    return response.status(400).json({
      error: { code: 'invalid_rule', message: error instanceof Error ? error.message : 'Não consegui salvar esta regra.' },
    })
  }
})

app.put('/api/rules/:id/enabled', (request, response) => {
  try {
    return response.json(archive.setRuleEnabled(request.params.id, Boolean(request.body?.enabled)))
  } catch (error) {
    return response.status(400).json({
      error: { code: 'rule_toggle_failed', message: error instanceof Error ? error.message : 'Não consegui alterar esta regra.' },
    })
  }
})

app.delete('/api/rules/:id', (request, response) => {
  response.json({ removed: archive.deleteRule(request.params.id) })
})

app.get('/api/cases', (request, response) => {
  response.json({ cases: archive.loadCases() })
})

app.post('/api/cases', (request, response) => {
  try {
    return response.status(201).json(archive.saveCase(null, request.body))
  } catch (error) {
    return response.status(400).json({
      error: { code: 'invalid_case', message: error instanceof Error ? error.message : 'Não consegui salvar este caso.' },
    })
  }
})

app.get('/api/cases/:id', (request, response) => {
  const found = archive.loadCase(request.params.id)
  if (!found) return response.status(404).json({ error: { code: 'case_not_found', message: 'Caso não encontrado.' } })
  return response.json(found)
})

app.put('/api/cases/:id', (request, response) => {
  try {
    return response.json(archive.saveCase(request.params.id, request.body))
  } catch (error) {
    return response.status(400).json({
      error: { code: 'invalid_case', message: error instanceof Error ? error.message : 'Não consegui salvar este caso.' },
    })
  }
})

app.delete('/api/cases/:id', (request, response) => {
  response.json({ removed: archive.deleteCase(request.params.id) })
})

app.post('/api/cases/:id/items', (request, response) => {
  try {
    const id = archive.addCaseItem(request.params.id, request.body)
    return response.status(201).json({ id, case: archive.loadCase(request.params.id) })
  } catch (error) {
    return response.status(400).json({
      error: { code: 'invalid_case_item', message: error instanceof Error ? error.message : 'Não consegui adicionar este item.' },
    })
  }
})

app.delete('/api/cases/:id/items/:itemId', (request, response) => {
  response.json({ removed: archive.removeCaseItem(request.params.id, request.params.itemId) })
})

app.get('/api/alerts', (request, response) => {
  response.json({ alerts: archive.loadAlerts() })
})

app.put('/api/alerts/:handle', (request, response) => {
  try {
    const alert = archive.saveAlert(request.params.handle, request.body ?? {})
    if (!alert) return response.status(404).json({ error: { code: 'alert_not_found', message: 'Alerta não encontrado.' } })
    return response.json(alert)
  } catch (error) {
    return response.status(400).json({
      error: { code: 'invalid_alert', message: error instanceof Error ? error.message : 'Não consegui salvar este alerta.' },
    })
  }
})

app.delete('/api/alerts/:handle', (request, response) => {
  try {
    return response.json({ flagged: archive.removeAlert(request.params.handle) })
  } catch (error) {
    return response.status(500).json({
      error: { code: 'alert_delete_failed', message: error instanceof Error ? error.message : 'Não consegui remover este alerta.' },
    })
  }
})

app.get('/api/dossier/:handle', (request, response) => {
  try {
    const dossier = archive.getDossier(request.params.handle)
    if (!dossier) {
      return response.status(404).json({ error: { code: 'dossier_not_found', message: 'Perfil não encontrado no arquivo local.' } })
    }
    return response.json(dossier)
  } catch (error) {
    console.error('[argos] falha ao montar o dossiê:', error)
    return response.status(500).json({
      error: { code: 'dossier_failed', message: 'Não consegui montar o dossiê deste perfil.' },
    })
  }
})

app.put('/api/dossier/:handle/notes', (request, response) => {
  try {
    const notes = archive.saveNotes(request.params.handle, request.body ?? {})
    return response.json(notes)
  } catch (error) {
    return response.status(400).json({
      error: { code: 'notes_failed', message: error instanceof Error ? error.message : 'Não consegui salvar a nota.' },
    })
  }
})

app.use('/api', (request, response) => {
  response.status(404).json({ error: { code: 'not_found', message: 'Rota não encontrada.' } })
})

const dist = path.join(ROOT, 'dist')
const indexFile = path.join(dist, 'index.html')
if (fs.existsSync(indexFile)) {
  app.use(express.static(dist))
  app.use((request, response, next) => {
    if (request.method === 'GET' && !request.path.startsWith('/api')) {
      return response.sendFile(indexFile)
    }
    return next()
  })
}

app.use((error, request, response, next) => {
  if (response.headersSent) return next(error)
  if (error?.type === 'entity.parse.failed') {
    return response.status(400).json({ error: { code: 'invalid_json', message: 'O corpo da solicitação não é um JSON válido.' } })
  }
  console.error('[argos] erro inesperado:', error)
  return response.status(500).json({ error: { code: 'server_error', message: 'O servidor local encontrou um erro inesperado.' } })
})

const server = app.listen(PORT, HOST, () => {
  console.log(`[argos] API local em http://${HOST}:${PORT}`)
  writeServerInfo()
  if (!fs.existsSync(indexFile)) {
    console.log('[argos] Modo desenvolvimento: abra a interface em http://localhost:5173')
  }
  archive.seedDefaultWebhooks()
  if (!FILE_MODE) scheduler.start()
  updateService.start()
})

let shuttingDown = false
const shutdown = () => {
  if (shuttingDown) return
  shuttingDown = true
  updateService.dispose()
  scheduler.stop()
  const finish = () => {
    try { archive.close() } catch { /* o banco já pode estar fechado */ }
    removeServerInfo()
    try { instanceLock?.close() } catch { /* o lock já pode estar fechado */ }
    process.exit(0)
  }
  server.close(finish)
  setTimeout(finish, 1500).unref?.()
}
shutdownServer = shutdown
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

if (process.env.ARGOS_LAUNCHER_CONTROL === '1') {
  process.stdin.setEncoding('utf8')
  let pending = ''
  process.stdin.on('data', (chunk) => {
    pending += chunk
    let index
    while ((index = pending.indexOf('\n')) >= 0) {
      const line = pending.slice(0, index).trim()
      pending = pending.slice(index + 1)
      if (line === 'ARGOS_CONTROL/1 STOP') shutdown()
    }
  })
  process.stdin.on('end', shutdown)
  process.stdin.on('close', shutdown)
  process.stdin.resume()
  const launcherPid = Number(process.env.ARGOS_LAUNCHER_PID) || 0
  if (launcherPid > 0) {
    const watchdog = setInterval(() => {
      try {
        process.kill(launcherPid, 0)
      } catch (error) {
        if (error?.code === 'ESRCH') {
          clearInterval(watchdog)
          shutdown()
        }
      }
    }, 2000)
    watchdog.unref?.()
  }
}


server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`[argos] A porta ${PORT} já está em uso. Feche o outro processo ou use PORT=outra_porta.`)
  } else {
    console.error('[argos] não consegui iniciar o servidor:', error)
  }
  removeServerInfo()
  try { instanceLock?.close() } catch { /* o lock já pode estar fechado */ }
  process.exit(1)
})
