export type ConnectionSource = 'firefox' | 'chrome' | 'manual'

export type ConnectionStatus = {
  connected: boolean
  source: ConnectionSource | null
  browserName: string | null
  expiresAt: number | null
  cookieCount: number
  message: string
}

export type ScanStage = 'starting' | 'profile' | 'followers' | 'following' | 'finishing' | 'done'

export type ScanProgress = {
  stage: ScanStage
  followers: number
  following: number
  message: string
}

export type ScanResult = {
  profile: {
    username: string
    userId: string
    isPrivate: boolean
    followersCount?: number | null
    followingCount?: number | null
  }
  followers: string[]
  following: string[]
  truncated: boolean
  limitedByInstagram: boolean
  scannedAt: string
  durationMs: number
}

export type ScanJob = {
  id: string
  username: string
  status: 'running' | 'done' | 'error'
  progress: ScanProgress
  startedAt: string
  finishedAt: string | null
  result?: ScanResult
  error: { code: string; message: string } | null
}

export class ApiError extends Error {
  code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'ApiError'
    this.code = code
  }
}

export async function apiRequest<T>(url: string, init: RequestInit = {}, timeoutMs = 20000): Promise<T> {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...init.headers,
      },
    })
    const payload = await response.json().catch(() => null)
    if (!response.ok) {
      const message = payload?.error?.message ?? 'O servidor local não conseguiu concluir a solicitação.'
      throw new ApiError(payload?.error?.code ?? 'request_failed', message)
    }
    return payload as T
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError('timeout', 'O servidor local demorou demais para responder.')
    }
    throw new ApiError('server_offline', 'Não consegui falar com o servidor local. Rode "npm run dev" e abra a interface por ele.')
  } finally {
    window.clearTimeout(timeout)
  }
}

export function getConnection(): Promise<ConnectionStatus> {
  return apiRequest<ConnectionStatus>('/api/connection', {}, 15000)
}

export function detectConnection(): Promise<ConnectionStatus> {
  return apiRequest<ConnectionStatus>('/api/connection/detect', { method: 'POST' }, 20000)
}

export function saveManualConnection(cookieOrSessionId: string, csrfToken = '', browser: 'firefox' | 'chrome' = 'firefox'): Promise<ConnectionStatus> {
  return apiRequest<ConnectionStatus>('/api/connection/manual', {
    method: 'POST',
    body: JSON.stringify({ cookie: cookieOrSessionId, csrfToken, browser }),
  }, 15000)
}

export function clearManualConnection(): Promise<ConnectionStatus> {
  return apiRequest<ConnectionStatus>('/api/connection/manual', { method: 'DELETE' }, 15000)
}

export function startScan(username: string, limit: number): Promise<{ jobId: string; job: ScanJob }> {
  return apiRequest<{ jobId: string; job: ScanJob }>('/api/scan', {
    method: 'POST',
    body: JSON.stringify({ username, limit }),
  }, 20000)
}

export function getScan(jobId: string): Promise<ScanJob> {
  return apiRequest<ScanJob>(`/api/scan/${encodeURIComponent(jobId)}`, {}, 15000)
}
