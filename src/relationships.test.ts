import { describe, expect, it } from 'vitest'
import { normalizeHandle, normalizeRelationshipList } from './relationships'

describe('normalizeHandle', () => {
  it('aceita @, nome de usuário e links do Instagram', () => {
    expect(normalizeHandle(' Nasa ')).toBe('nasa')
    expect(normalizeHandle('@Patokb_')).toBe('patokb_')
    expect(normalizeHandle('https://www.instagram.com/patokb_/')).toBe('patokb_')
    expect(normalizeHandle('instagram.com/patokb_?hl=pt')).toBe('patokb_')
    expect(normalizeHandle('https://instagram.com/_u/patokb_/')).toBe('patokb_')
  })

  it('recusa valores vazios, reservados ou inválidos', () => {
    expect(normalizeHandle('')).toBeNull()
    expect(normalizeHandle('instagram.com/explore')).toBeNull()
    expect(normalizeHandle('nome com espaço')).toBeNull()
    expect(normalizeHandle('a'.repeat(31))).toBeNull()
    expect(normalizeHandle('https://example.com/perfil')).toBeNull()
  })
})

describe('normalizeRelationshipList', () => {
  it('remove inválidos, duplicados e ordena os perfis', () => {
    expect(normalizeRelationshipList(['Bia', '@ana', 'ana', 'in valido', null, 'caio'])).toEqual(['ana', 'bia', 'caio'])
    expect(normalizeRelationshipList('ana')).toEqual([])
  })
})
