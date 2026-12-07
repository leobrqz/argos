import { describe, expect, it } from 'vitest'
import { MASKED_HANDLE, maskHandle, maskHandles, readPrivacyMode } from './privacy'

describe('privacy mode', () => {
  it('masks Instagram handles without touching numbers', () => {
    expect(maskHandles('@ana_2 e @joao.silva · 123 seguidores')).toBe(`${MASKED_HANDLE} e ${MASKED_HANDLE} · 123 seguidores`)
    expect(maskHandles('sem arroba, 42')).toBe('sem arroba, 42')
    expect(maskHandles('@')).toBe('@')
  })

  it('returns a fixed mask so handle length is not leaked', () => {
    expect(maskHandle('a')).toBe(MASKED_HANDLE)
    expect(maskHandle('um_nome_bem_longo')).toBe(MASKED_HANDLE)
  })

  it('does not report privacy mode outside the browser', () => {
    expect(readPrivacyMode()).toBe(false)
  })
})
