import { apiRequest } from './api'

export type CaseStatus = 'open' | 'archived'
export type CaseItemKind = 'profile' | 'radar' | 'alert' | 'note'

export type CaseSummary = {
  id: string
  name: string
  description: string
  status: CaseStatus
  color: string
  createdAt: number
  updatedAt: number
  itemCount: number
}

export type CaseItem = {
  id: string
  kind: CaseItemKind
  handle: string | null
  title: string
  body: string
  at: number | null
  createdAt: number
  followersCount?: number | null
  followingCount?: number | null
  capturedAt?: number | null
  alertLevel?: 'attention' | 'danger' | null
  level?: 'attention' | 'danger'
  reason?: string
}

export type CaseTimelineEvent =
  | { kind: 'activity'; id: string; type: string; handle: string; account: string; at: number }
  | { kind: 'note'; id: string; at: number; title: string; body: string; createdAt: number }

export type CaseDetail = {
  case: CaseSummary
  items: CaseItem[]
  timeline: CaseTimelineEvent[]
}

export function loadCases(): Promise<CaseSummary[]> {
  return apiRequest<{ cases: CaseSummary[] }>('/api/cases', {}, 20000).then((result) => result.cases)
}

export function createCase(input: { name: string; description: string; status: CaseStatus; color: string }): Promise<CaseSummary> {
  return apiRequest('/api/cases', { method: 'POST', body: JSON.stringify(input) }, 20000)
}

export function loadCase(id: string): Promise<CaseDetail> {
  return apiRequest(`/api/cases/${encodeURIComponent(id)}`, {}, 30000)
}

export function updateCase(id: string, input: { name: string; description: string; status: CaseStatus; color: string }): Promise<CaseSummary> {
  return apiRequest(`/api/cases/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(input) }, 20000)
}

export function deleteCase(id: string): Promise<{ removed: boolean }> {
  return apiRequest(`/api/cases/${encodeURIComponent(id)}`, { method: 'DELETE' }, 20000)
}

export function addCaseItem(caseId: string, input: { kind: CaseItemKind; handle?: string; title?: string; body?: string; at?: number }): Promise<CaseDetail> {
  return apiRequest<{ id: string; case: CaseDetail }>(`/api/cases/${encodeURIComponent(caseId)}/items`, { method: 'POST', body: JSON.stringify(input) }, 20000).then((result) => result.case)
}

export function removeCaseItem(caseId: string, itemId: string): Promise<{ removed: boolean }> {
  return apiRequest(`/api/cases/${encodeURIComponent(caseId)}/items/${encodeURIComponent(itemId)}`, { method: 'DELETE' }, 20000)
}
