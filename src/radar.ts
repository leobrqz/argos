import { apiRequest } from './api'

export type RadarRelation = 'follower' | 'following' | 'mutual'

export type RadarPresence = {
  account: string
  relation: RadarRelation
}

export type RadarHandle = {
  handle: string
  note: string
  enabled: boolean
  current: RadarPresence[]
  state: RadarPresence[]
  createdAt: number
  updatedAt: number
  lastChangeAt: number | null
}

export type RadarEvent = {
  id: string
  handle: string
  account: string
  type: 'appeared' | 'disappeared' | 'relation-changed'
  from: RadarRelation | null
  to: RadarRelation | null
  at: number
}

export type RadarData = {
  handles: RadarHandle[]
  events: RadarEvent[]
}

export function loadRadar(): Promise<RadarData> {
  return apiRequest<RadarData>('/api/radar', {}, 20000)
}

export function addRadarHandle(handle: string, note = ''): Promise<RadarHandle> {
  return apiRequest<RadarHandle>('/api/radar', {
    method: 'POST',
    body: JSON.stringify({ handle, note }),
  }, 20000)
}

export function updateRadarHandle(handle: string, input: { enabled: boolean; note: string }): Promise<RadarHandle> {
  return apiRequest<RadarHandle>(`/api/radar/${encodeURIComponent(handle)}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  }, 20000)
}

export function deleteRadarHandle(handle: string): Promise<{ removed: boolean }> {
  return apiRequest<{ removed: boolean }>(`/api/radar/${encodeURIComponent(handle)}`, { method: 'DELETE' }, 20000)
}

export function refreshRadar(): Promise<{ changes: Array<{ handle: string; account: string; type: string }>; handles: RadarHandle[]; events: RadarEvent[] }> {
  return apiRequest('/api/radar/refresh', { method: 'POST' }, 30000)
}
