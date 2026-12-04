import { apiRequest } from './api'

export type ActivityType =
  | 'new-follower'
  | 'lost-follower'
  | 'new-following'
  | 'stopped-following'
  | 'became-mutual'
  | 'lost-mutual'

export type ActivityEvent = {
  id: string
  type: ActivityType
  account: string
  handle: string
  at: number
  previousSnapshotKey: string
  snapshotKey: string
}

export type ActivityFeed = {
  events: ActivityEvent[]
  total: number
  stats: Record<ActivityType, number>
  generatedAt: number
}

export async function loadActivity(params: { limit?: number; account?: string; type?: string; since?: number } = {}): Promise<ActivityFeed> {
  const search = new URLSearchParams()
  if (params.limit) search.set('limit', String(params.limit))
  if (params.account) search.set('account', params.account)
  if (params.type) search.set('type', params.type)
  if (params.since) search.set('since', String(params.since))
  const suffix = search.toString() ? `?${search.toString()}` : ''
  return apiRequest<ActivityFeed>(`/api/activity${suffix}`, {}, 30000)
}
