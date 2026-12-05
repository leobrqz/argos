import { apiRequest } from './api'

export type CoverageSuggestion = {
  handle: string
  score: number
  anchors: string[]
  degree: number
  reachable: number
  closeness: number
  critical: boolean
  reason: string
}

export type CoverageResult = {
  suggestions: CoverageSuggestion[]
  generatedAt: number
}

export function loadCoverage(limit = 8): Promise<CoverageResult> {
  return apiRequest<CoverageResult>(`/api/coverage?limit=${limit}`, {}, 30000)
}
