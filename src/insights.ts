import { apiRequest } from './api'

export type Insight = {
  id: string
  type: string
  severity: 'high' | 'medium' | 'low'
  title: string
  description: string
  handles: string[]
  accounts: string[]
  at: number
  data: Record<string, unknown>
}

export type InsightResult = {
  insights: Insight[]
  days: number
  generatedAt: number
}

export function loadInsights(days = 30): Promise<InsightResult> {
  return apiRequest<InsightResult>(`/api/insights?days=${days}`, {}, 30000)
}
