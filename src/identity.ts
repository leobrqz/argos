import { apiRequest } from './api'

export type IdentityChange = {
  id: string
  userId: string
  from: string
  to: string
  detectedAt: number
}

export async function loadIdentityChanges(params: { limit?: number; since?: number } = {}): Promise<IdentityChange[]> {
  const search = new URLSearchParams()
  if (params.limit) search.set('limit', String(params.limit))
  if (params.since) search.set('since', String(params.since))
  const suffix = search.toString() ? `?${search.toString()}` : ''
  const result = await apiRequest<{ changes: IdentityChange[] }>(`/api/identity-changes${suffix}`, {}, 20000)
  return result.changes
}
