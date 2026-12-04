import { apiRequest } from './api'

export type ProfileHistoryPoint = {
  capturedAt: number
  followers: number
  following: number
  mutuals: number
  partial: boolean
  newFollowers: number
  lostFollowers: number
  newFollowing: number
  stoppedFollowing: number
  newMutuals: number
  lostMutuals: number
}

export type ProfileHistory = {
  handle: string
  series: ProfileHistoryPoint[]
  identity: {
    userId: string
    handle: string
    formerHandles: string[]
    changes: Array<{ from: string; to: string; at: number }>
  } | null
}

export function loadProfileHistory(handle: string): Promise<ProfileHistory> {
  return apiRequest<ProfileHistory>(`/api/history/${encodeURIComponent(handle)}`, {}, 30000)
}
