import { apiRequest } from './api'
import type { AlertLevel } from './db'

export type Alert = {
  handle: string
  level: AlertLevel
  reason: string
  createdAt: number
  updatedAt: number
  followersCount: number | null
  followingCount: number | null
  capturedAt: number | null
  notes: {
    note: string
    tags: string[]
    updatedAt: number | null
  }
}

export async function loadAlerts(): Promise<Alert[]> {
  const result = await apiRequest<{ alerts: Alert[] }>('/api/alerts', {}, 20000)
  return result.alerts
}

export function saveAlert(handle: string, input: { level: AlertLevel; reason: string }): Promise<Alert> {
  return apiRequest<Alert>(`/api/alerts/${encodeURIComponent(handle)}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  }, 20000)
}

export async function removeAlert(handle: string): Promise<string[]> {
  const result = await apiRequest<{ flagged: string[] }>(`/api/alerts/${encodeURIComponent(handle)}`, { method: 'DELETE' }, 20000)
  return result.flagged
}
