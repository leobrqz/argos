import { describe, expect, it } from 'vitest'
import { createPalette, formatDate, formatDateTime, formatNumber, keyValue, statusColor, table, truncate } from './format.mjs'

describe('cli format', () => {
  it('formats numbers, dates and truncation in pt-BR', () => {
    expect(formatNumber(12345)).toBe('12.345')
    expect(formatNumber(null)).toBe('—')
    expect(formatDate(new Date(2026, 0, 2).getTime())).toBe('02/01/26')
    expect(formatDateTime(new Date(2026, 0, 2, 15, 30).getTime())).toContain('02/01/26')
    expect(truncate('abcdefgh', 5)).toBe('abcd…')
    expect(truncate('abc', 5)).toBe('abc')
  })

  it('builds aligned tables respecting max width', () => {
    const text = table([
      { handle: 'ana', count: 2 },
      { handle: 'beatriz', count: 10 },
    ], [
      { key: 'handle', label: 'HANDLE', maxWidth: 5 },
      { key: 'count', label: 'N', align: 'right' },
    ])
    const lines = text.split('\n')
    expect(lines).toHaveLength(4)
    expect(lines[0]).toContain('HANDLE')
    expect(lines[2]).toContain('ana')
    expect(lines[2].endsWith(' 2')).toBe(true)
    expect(lines[3]).toContain('beat…')
    expect(lines[3].endsWith(' 10')).toBe(true)
  })

  it('prints key/value rows without leaking color padding', () => {
    const color = createPalette(false)
    expect(keyValue([['A', '1'], ['Longa', '2']], color)).toBe('A      1\nLonga  2')
    expect(statusColor('done', color)).toBe('done')
  })
})
