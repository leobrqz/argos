import { apiRequest } from './api'

export type SweepRecurrence = 'once' | 'daily' | 'weekly'
export type SweepItem = {
  id?: string
  handle: string
  time: string
  limit: number
}

export type SweepRunSummary = {
  total?: number
  done?: number
  failed?: number
  skipped?: number
  status?: string
}

export type SweepRunItem = {
  id: string
  runId: string
  itemId: string | null
  handle: string
  time: string
  limit: number
  scheduledAt: number | null
  status: 'pending' | 'queued' | 'running' | 'done' | 'error' | 'skipped'
  startedAt: number | null
  finishedAt: number | null
  error: string | null
  summary: SweepItemSummary | null
}

export type SweepItemSummary = {
  handle: string
  snapshotKey?: string
  capturedAt?: number
  firstSnapshot?: boolean
  before: { capturedAt: number; followers: number; following: number; mutuals: number } | null
  after: { capturedAt: number; followers: number; following: number; mutuals: number }
  truncated?: boolean
  limitedByInstagram?: boolean
  newFollowers: string[]
  lostFollowers: string[]
  newFollowing: string[]
  stoppedFollowing: string[]
  newMutuals: string[]
  lostMutuals: string[]
}

export type SweepLastRun = {
  id: string
  status: string
  trigger: string
  startedAt: number
  finishedAt: number | null
  summary: SweepRunSummary
}

export type Sweep = {
  id: string
  name: string
  enabled: boolean
  recurrence: SweepRecurrence
  weekdays: number[]
  items: SweepItem[]
  createdAt: number
  updatedAt: number
  nextRunAt: number | null
  lastRun: SweepLastRun | null
}

export type SweepRun = {
  id: string
  sweepId: string
  sweepName: string
  status: 'running' | 'done' | 'partial' | 'error' | 'cancelled'
  trigger: 'scheduled' | 'manual'
  scheduledFor: number | null
  startedAt: number
  finishedAt: number | null
  cancelRequested: boolean
  error: string | null
  summary: SweepRunSummary
  items: SweepRunItem[]
}

export type Webhook = {
  id: string
  name: string
  url: string
  enabled: boolean
  events: string[]
  createdAt: number
  lastDeliveryAt: number | null
  lastStatus: number | null
  lastError: string | null
}

export type SweepInput = {
  name: string
  enabled: boolean
  recurrence: SweepRecurrence
  weekdays: number[]
  items: SweepItem[]
}

export async function loadSweeps(): Promise<Sweep[]> {
  const result = await apiRequest<{ sweeps: Sweep[] }>('/api/sweeps', {}, 20000)
  return result.sweeps
}

export function createSweep(input: SweepInput): Promise<Sweep> {
  return apiRequest<Sweep>('/api/sweeps', {
    method: 'POST',
    body: JSON.stringify(input),
  }, 20000)
}

export function updateSweep(id: string, input: SweepInput): Promise<Sweep> {
  return apiRequest<Sweep>(`/api/sweeps/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  }, 20000)
}

export function setSweepEnabled(id: string, enabled: boolean): Promise<Sweep> {
  return apiRequest<Sweep>(`/api/sweeps/${encodeURIComponent(id)}/enabled`, {
    method: 'PUT',
    body: JSON.stringify({ enabled }),
  }, 20000)
}

export function deleteSweep(id: string): Promise<{ removed: boolean }> {
  return apiRequest<{ removed: boolean }>(`/api/sweeps/${encodeURIComponent(id)}`, { method: 'DELETE' }, 20000)
}

export function runSweep(id: string): Promise<SweepRun> {
  return apiRequest<SweepRun>(`/api/sweeps/${encodeURIComponent(id)}/run`, { method: 'POST' }, 20000)
}

export async function loadSweepRuns(limit = 30): Promise<SweepRun[]> {
  const result = await apiRequest<{ runs: SweepRun[] }>(`/api/sweeps/runs?limit=${limit}`, {}, 20000)
  return result.runs
}

export function cancelSweepRun(id: string): Promise<SweepRun> {
  return apiRequest<SweepRun>(`/api/sweeps/runs/${encodeURIComponent(id)}/cancel`, { method: 'POST' }, 20000)
}

export async function loadWebhooks(): Promise<Webhook[]> {
  const result = await apiRequest<{ webhooks: Webhook[] }>('/api/webhooks', {}, 20000)
  return result.webhooks
}

export type WebhookInput = {
  name: string
  url: string
  enabled: boolean
  events: string[]
}

export function createWebhook(input: WebhookInput): Promise<Webhook> {
  return apiRequest<Webhook>('/api/webhooks', {
    method: 'POST',
    body: JSON.stringify(input),
  }, 20000)
}

export function updateWebhook(id: string, input: WebhookInput): Promise<Webhook> {
  return apiRequest<Webhook>(`/api/webhooks/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  }, 20000)
}

export function deleteWebhook(id: string): Promise<{ removed: boolean }> {
  return apiRequest<{ removed: boolean }>(`/api/webhooks/${encodeURIComponent(id)}`, { method: 'DELETE' }, 20000)
}

export function testWebhook(id: string): Promise<{ ok: boolean; status: number }> {
  return apiRequest<{ ok: boolean; status: number }>(`/api/webhooks/${encodeURIComponent(id)}/test`, { method: 'POST' }, 30000)
}

export function sweepStartTime(items: SweepItem[]): string | null {
  if (items.length === 0) return null
  return [...items].map((item) => item.time).sort()[0]
}

export function sweepEndTime(items: SweepItem[]): string | null {
  if (items.length === 0) return null
  return [...items].map((item) => item.time).sort().at(-1) ?? null
}
