import { apiRequest } from './api'
import type { AlertLevel } from './db'

export type SearchProfile = {
  handle: string
  favorite: boolean
  alertLevel: AlertLevel | null
  followersCount: number | null
  followingCount: number | null
  capturedAt: number | null
}

export type SearchNote = {
  handle: string
  note: string
  tags: string[]
}

export type SearchAlert = {
  handle: string
  level: AlertLevel
  reason: string
}

export type SearchRadar = {
  handle: string
  note: string
  enabled: boolean
}

export type SearchResult = {
  profiles: SearchProfile[]
  notes: SearchNote[]
  alerts: SearchAlert[]
  radar: SearchRadar[]
}

export function searchEverything(query: string): Promise<SearchResult> {
  const search = new URLSearchParams({ q: query })
  return apiRequest<SearchResult>(`/api/search?${search.toString()}`, {}, 15000)
}
