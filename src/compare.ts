import { apiRequest } from './api'

export type CompareProfile = {
  handle: string
  capturedAt: number | null
  followers: number
  following: number
  mutuals: number
  fans: number
  notFollowingBack: number
  truncated: boolean
  hasData: boolean
}

export type ComparePair = {
  a: string
  b: string
  sharedFollowers: number
  sharedFollowing: number
  sharedMutuals: number
  unionFollowers: number
  unionFollowing: number
  overlapFollowers: number
  overlapFollowing: number
  overlapMutuals: number
}

export type CompareAudienceEntry = {
  handle: string
  profiles: string[]
}

export type CompareAudience = {
  entries: CompareAudienceEntry[]
  total: number
  truncated: boolean
}

export type CompareResult = {
  handles: string[]
  profiles: CompareProfile[]
  pairs: ComparePair[]
  sharedAll: {
    followers: string[]
    following: string[]
    mutuals: string[]
  }
  shared: {
    followers: CompareAudience
    following: CompareAudience
    mutuals: CompareAudience
  }
  unique: {
    followers: Record<string, string[]>
    following: Record<string, string[]>
  }
  generatedAt: number
}

export function loadComparison(handles: string[]): Promise<CompareResult> {
  const search = new URLSearchParams({ handles: handles.join(',') })
  return apiRequest<CompareResult>(`/api/compare?${search.toString()}`, {}, 30000)
}
