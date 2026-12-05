import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { DATA_DIR } from '../server/paths.mjs'

const PORT = Number(process.env.ARGOS_WEBHOOK_PORT) || 8790
const HOST = process.env.ARGOS_WEBHOOK_HOST || '127.0.0.1'
const ROOT = path.join(DATA_DIR, 'agent-inbox')
const MAX_BODY = 1024 * 1024

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    request.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(new Error('Payload maior que 1 MB.'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}

const server = http.createServer(async (request, response) => {
  if (request.method === 'GET' && request.url === '/health') {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ ok: true, inbox: ROOT }))
    return
  }

  if (request.method !== 'POST') {
    response.writeHead(404, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ error: 'not_found' }))
    return
  }

  try {
    const raw = await readBody(request)
    const payload = JSON.parse(raw)
    const event = String(payload?.event ?? 'unknown').replace(/[^a-z0-9._-]/gi, '-')
    const suffix = payload?.run?.id ? String(payload.run.id).slice(0, 8) : Math.random().toString(36).slice(2, 8)
    const base = `${stamp()}-${event}-${suffix}`
    const dir = path.join(ROOT, new Date().toISOString().slice(0, 10))
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, `${base}.json`), JSON.stringify(payload, null, 2))
    fs.writeFileSync(path.join(dir, `${base}.md`), String(payload?.text ?? raw))
    fs.appendFileSync(path.join(ROOT, 'events.jsonl'), JSON.stringify({ receivedAt: new Date().toISOString(), path: request.url, event, payload }) + '\n')
    console.log(`[argos-webhooks] ${event} · ${payload?.sweep?.name ?? 'sem nome'} · ${payload?.run?.status ?? ''} → ${path.relative(process.cwd(), dir)}`)
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ ok: true, saved: path.join(dir, `${base}.md`) }))
  } catch (error) {
    console.error('[argos-webhooks] falha ao receber:', error)
    response.writeHead(400, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ error: error instanceof Error ? error.message : 'invalid_payload' }))
  }
})

server.listen(PORT, HOST, () => {
  console.log(`[argos-webhooks] receptor em http://${HOST}:${PORT}`)
  console.log(`[argos-webhooks] resumos em ${ROOT}`)
  console.log('[argos-webhooks] endpoints: /opencode, /codex ou qualquer caminho')
})

const shutdown = () => server.close(() => process.exit(0))
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
