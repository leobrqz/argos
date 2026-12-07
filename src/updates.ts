import { apiRequest } from './api'

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'applying'
  | 'upToDate'
  | 'error'
  | 'disabled'

export type UpdateMode = 'installed' | 'portable' | 'development' | 'docker' | 'file' | 'disabled' | 'unknown'

export type UpdateProgress = {
  percent: number
  transferredBytes: number | null
  totalBytes: number | null
}

export type UpdateError = {
  code: string
  message: string
}

export type UpdateSnapshot = {
  status: UpdateStatus
  currentVersion: string
  availableVersion: string | null
  releaseUrl: string
  notes: string
  publishedAt: string | null
  progress: UpdateProgress | null
  error: UpdateError | null
  checkedAt: number | null
  platform: string | null
  mode: UpdateMode
  canCheck: boolean
  canApply: boolean
  downloaded: boolean
  reason: string | null
}

const UPDATE_HEADERS = { 'x-argos-update': '1' }

export function loadUpdateState(): Promise<UpdateSnapshot> {
  return apiRequest<UpdateSnapshot>('/api/update', {}, 15000)
}

export function checkForUpdates(): Promise<UpdateSnapshot> {
  return apiRequest<UpdateSnapshot>('/api/update/check', { method: 'POST', headers: UPDATE_HEADERS }, 25000)
}

export function downloadUpdate(): Promise<UpdateSnapshot> {
  return apiRequest<UpdateSnapshot>('/api/update/download', { method: 'POST', headers: UPDATE_HEADERS }, 20000)
}

export function applyUpdate(): Promise<UpdateSnapshot> {
  return apiRequest<UpdateSnapshot>('/api/update/apply', { method: 'POST', headers: UPDATE_HEADERS }, 20000)
}

export function updateErrorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return 'Não foi possível concluir a atualização. Tente novamente.'
}

export function formatUpdateBytes(value: number | null): string {
  if (!value || value <= 0) return ''
  const units = ['B', 'KB', 'MB', 'GB']
  let amount = value
  let index = 0
  while (amount >= 1024 && index < units.length - 1) {
    amount /= 1024
    index += 1
  }
  const digits = amount >= 10 || index === 0 ? 0 : 1
  return `${amount.toFixed(digits)} ${units[index]}`
}

export function formatUpdateDate(value: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' })
}
