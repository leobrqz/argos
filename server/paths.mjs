import path from 'node:path'

export function resolveDataDir(value = process.env.ARGOS_DATA_DIR) {
  const raw = typeof value === 'string' ? value.trim() : ''
  return path.resolve(raw || path.join(process.cwd(), 'data'))
}

export const DATA_DIR = resolveDataDir()
