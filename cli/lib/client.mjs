export class CliError extends Error {
  constructor(message, { code = 'cli_error', status = 0, payload = null } = {}) {
    super(message)
    this.name = 'CliError'
    this.code = code
    this.status = status
    this.payload = payload
  }
}

export function normalizeBaseUrl(value) {
  const raw = String(value || 'http://127.0.0.1:8787').trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(raw)) throw new CliError('A URL da API precisa começar com http:// ou https://.')
  return raw
}

export function createClient({ baseUrl, timeout = 20000 } = {}) {
  const root = normalizeBaseUrl(baseUrl)
  async function request(method, path, body, options = {}) {
    const url = `${root}${path.startsWith('/') ? path : `/${path}`}`
    if (process.env.ARGOS_DEBUG) process.stderr.write(`[argos] ${method} ${url}\n`)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), options.timeout ?? timeout)
    try {
      const response = await fetch(url, {
        method,
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      })
      const text = await response.text()
      let payload = null
      try { payload = text ? JSON.parse(text) : null } catch { payload = text }
      if (!response.ok) {
        const message = payload?.error?.message ?? (typeof payload === 'string' && payload ? payload : `A API respondeu HTTP ${response.status}.`)
        throw new CliError(message, {
          code: payload?.error?.code ?? `http_${response.status}`,
          status: response.status,
          payload,
        })
      }
      return payload
    } catch (error) {
      if (error instanceof CliError) throw error
      if (error?.name === 'AbortError') throw new CliError(`A API demorou mais de ${Math.round((options.timeout ?? timeout) / 1000)}s para responder.`, { code: 'timeout' })
      const message = error instanceof Error ? error.message : String(error)
      const cause = error?.cause?.code ?? ''
      if (/fetch failed|network|invalid url|ECONNREFUSED|ENOTFOUND|EAI_AGAIN/i.test(`${message} ${cause}`)) {
        throw new CliError(`Não consegui falar com o Argos em ${root}. Verifique se o servidor está rodando (npm run dev).`, { code: 'server_offline' })
      }
      throw new CliError(`Falha na requisição para ${root}: ${message}`, { code: 'request_failed' })
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    baseUrl: root,
    get: (path, options) => request('GET', path, undefined, options),
    post: (path, body, options) => request('POST', path, body, options),
    put: (path, body, options) => request('PUT', path, body, options),
    delete: (path, options) => request('DELETE', path, undefined, options),
    request,
  }
}

export async function waitForScan(client, jobId, { interval = 2000, onProgress } = {}) {
  let lastStage = ''
  let lastFollowers = -1
  let lastFollowing = -1
  for (;;) {
    const job = await client.get(`/api/scan/${encodeURIComponent(jobId)}`, { timeout: 20000 })
    const progress = job.progress ?? {}
    const marker = `${progress.stage}:${progress.followers}:${progress.following}`
    if (marker !== lastStage || progress.followers !== lastFollowers || progress.following !== lastFollowing) {
      lastStage = marker
      lastFollowers = progress.followers
      lastFollowing = progress.following
      onProgress?.(job)
    }
    if (job.status === 'done' || job.status === 'error') return job
    await new Promise((resolve) => setTimeout(resolve, interval))
  }
}

export async function waitForRun(client, runId, { interval = 2500, onProgress } = {}) {
  let last = ''
  for (;;) {
    const run = await client.get(`/api/sweeps/runs/${encodeURIComponent(runId)}`, { timeout: 20000 })
    const marker = `${run.status}:${run.items.map((item) => item.status).join(',')}`
    if (marker !== last) {
      last = marker
      onProgress?.(run)
    }
    if (run.status !== 'running') return run
    await new Promise((resolve) => setTimeout(resolve, interval))
  }
}
