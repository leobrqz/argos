import { findChromeSession } from './chrome-session.mjs'
import { findFirefoxSession } from './firefox-session.mjs'

export function pickSession(sessions) {
  const valid = sessions.filter(Boolean)
  if (valid.length === 0) return null
  return [...valid].sort((left, right) => (
    (right.lastAccessed ?? 0) - (left.lastAccessed ?? 0)
    || (right.expiresAt ?? 0) - (left.expiresAt ?? 0)
  ))[0]
}

export function findBrowserSession(options = {}) {
  const sessions = []
  try {
    const firefox = findFirefoxSession(options)
    if (firefox) sessions.push(firefox)
  } catch {
    // A sessão do Chrome ainda pode ser lida.
  }
  try {
    const chrome = findChromeSession(options)
    if (chrome) sessions.push(chrome)
  } catch {
    // A sessão do Firefox ainda pode ser usada.
  }
  const usable = sessions.filter((session) => session.cookies?.length > 0 || session.profile?.executablePath)
  return pickSession(usable.length > 0 ? usable : sessions)
}
