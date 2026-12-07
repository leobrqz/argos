export const PRIVACY_KEY = 'argos.privacyMode.v1'
export const MASKED_HANDLE = '@████████'

const HANDLE_PATTERN = /@[A-Za-z0-9._]+/g

export function maskHandles(value: string): string {
  return String(value).replace(HANDLE_PATTERN, MASKED_HANDLE)
}

export function maskHandle(_handle: string): string {
  return MASKED_HANDLE
}

export function readPrivacyMode(): boolean {
  try {
    return localStorage.getItem(PRIVACY_KEY) === '1'
  } catch {
    return false
  }
}

export function isPrivacyMode(): boolean {
  return typeof document !== 'undefined' && document.body.classList.contains('privacy-mode')
}

export function maskIfPrivate(value: string): string {
  return isPrivacyMode() ? maskHandles(value) : value
}
