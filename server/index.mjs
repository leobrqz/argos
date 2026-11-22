import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { createArchiveStore } from './archive-store.mjs'
import { scanInstagram } from './instagram.mjs'
import { ScanError, normalizeLimit, normalizeUsername } from './scan-core.mjs'
import { findFirefoxSession } from './firefox-session.mjs'
import {
  clearManualSession,
  loadManualSession,
  manualSessionToCookies,
  parseManualInput,
  saveManualSession,
} from './session-store.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.env.PORT) || 8787
const HOST = process.env.HOST || '127.0.0.1'
const JOB_TTL_MS = 30 * 60 * 1000

const jobs = new Map()
let activeJobId = null
const archive = createArchiveStore()

const app = express()
app.disable('x-powered-by')
app.use(express.json({ limit: '64mb' }))
app.use((request, response, next) => {
  response.setHeader('Cache-Control', 'no-store')
  next()
})

function resolveSession() {
  const manual = loadManualSession()
  if (manual) return manualSessionToCookies(manual)
  return findFirefoxSession()
}

function connectionPayload(session) {
  if (!session) {
    return {
      connected: false,
      source: null,
      expiresAt: null,
      cookieCount: 0,
      message: 'Nenhuma sessão do Instagram encontrada. Entre no Instagram pelo Firefox ou informe o sessionid manualmente.',
    }
  }
  return {
    connected: true,
    source: session.source,
    expiresAt: session.expiresAt ?? null,
    cookieCount: session.cookies.length,
    message: session.source === 'firefox'
      ? 'Sessão encontrada no Firefox deste computador.'
      : 'Sessão manual salva neste computador.',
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
      message: 'Não consegui ler a sessão do Firefox. Feche o navegador e tente novamente, ou informe o sessionid manualmente.',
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

function createJob({ username, limit, cookies }) {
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

  scanInstagram({
    username,
    limit,
    cookies,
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
  }).catch((error) => {
    job.status = 'error'
    job.error = error instanceof ScanError
      ? { code: error.code, message: error.message }
      : { code: 'scan_failed', message: 'A verificação falhou. Tente novamente em alguns instantes.' }
    console.error(`[argos] falha ao verificar @${username}:`, error instanceof ScanError ? `${error.code}: ${error.message}` : error)
  }).finally(() => {
    job.finishedAt = new Date().toISOString()
    if (activeJobId === id) activeJobId = null
    const timer = setTimeout(() => jobs.delete(id), JOB_TTL_MS)
    timer.unref?.()
  })

  return job
}

app.get('/api/health', (request, response) => {
  response.json({ ok: true })
})

app.get('/api/connection', (request, response) => {
  response.json(readConnection())
})

app.post('/api/connection/detect', (request, response) => {
  response.json(readConnection())
})

app.post('/api/connection/manual', (request, response) => {
  const body = request.body ?? {}
  const parsed = parseManualInput(body.cookie ?? body.sessionId, body.csrfToken)
  if (!parsed) {
    return response.status(400).json({
      error: { code: 'invalid_session', message: 'Informe um sessionid válido do Instagram.' },
    })
  }
  saveManualSession(parsed)
  return response.json(readConnection())
})

app.delete('/api/connection/manual', (request, response) => {
  clearManualSession()
  response.json(readConnection())
})

app.post('/api/scan', (request, response) => {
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
      error: { code: 'no_session', message: 'Nenhuma sessão do Instagram encontrada. Entre no Instagram pelo Firefox e tente de novo.' },
    })
  }

  const job = createJob({ username, limit, cookies: session.cookies })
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
    const flagged = archive.flagProfile(request.params.handle)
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
  if (!fs.existsSync(indexFile)) {
    console.log('[argos] Modo desenvolvimento: abra a interface em http://localhost:5173')
  }
})

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`[argos] A porta ${PORT} já está em uso. Feche o outro processo ou use PORT=outra_porta.`)
  } else {
    console.error('[argos] não consegui iniciar o servidor:', error)
  }
  process.exitCode = 1
})
