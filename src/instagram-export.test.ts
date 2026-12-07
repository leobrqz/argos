import { describe, expect, it } from 'vitest'
import { parseInstagramExportFiles, validateImportProfile } from './instagram-export'

const file = (name: string, data: unknown) => new File([JSON.stringify(data)], name, { type: 'application/json' })
const entry = (value: string) => ({ string_list_data: [{ value, href: `https://www.instagram.com/${value}/`, timestamp: 1 }] })

describe('importação de exportação oficial do Instagram', () => {
  it('combina partes, normaliza e remove duplicados', async () => {
    const result = await parseInstagramExportFiles([
      file('followers_1.json', [entry('Ana'), entry('@bia')]),
      file('followers_2.json', [entry('ana'), entry('caio')]),
      file('following.json', { relationships_following: [entry('Bia')] }),
    ])
    expect(result.followers).toEqual(['ana', 'bia', 'caio'])
    expect(result.following).toEqual(['bia'])
    expect(result.sourceFiles).toHaveLength(3)
    expect(result.officialExportImport).toBe(true)
  })

  it('aceita registros de seguindo com título e dados sem value', async () => {
    const result = await parseInstagramExportFiles([
      file('followers.json', [entry('ana')]),
      file('following.json', { relationships_following: [{ title: 'Bia', string_list_data: [{ href: 'https://www.instagram.com/bia/', timestamp: 1 }] }] }),
    ])
    expect(result.following).toEqual(['bia'])
  })

  it('rejeita registros individuais sem dados, mas aceita listas externas vazias', async () => {
    await expect(parseInstagramExportFiles([
      file('followers.json', [{ title: 'ana', string_list_data: [] }]),
      file('following.json', { relationships_following: [] }),
    ])).rejects.toThrow(/não contém dados de usuário/i)
    const empty = await parseInstagramExportFiles([
      file('followers.json', []),
      file('following.json', { relationships_following: [] }),
    ])
    expect(empty).toMatchObject({ followers: [], following: [] })
  })

  it('rejeita nomes arbitrários, JSON malformado e arquivo incompleto', async () => {
    await expect(parseInstagramExportFiles([file('backup.json', [])])).rejects.toThrow(/selecione somente/i)
    await expect(parseInstagramExportFiles([new File(['{'], 'followers.json')])).rejects.toThrow(/JSON válido/i)
    await expect(parseInstagramExportFiles([file('followers.json', [entry('ana')])])).rejects.toThrow(/following.json/i)
    await expect(parseInstagramExportFiles([file('followers_1.json', []), file('followers_3.json', []), file('following.json', { relationships_following: [] })])).rejects.toThrow(/incompletas/i)
    await expect(parseInstagramExportFiles([file('followers_1.json', []), file('followers_1.json', []), file('following.json', { relationships_following: [] })])).rejects.toThrow(/repetido/i)
  })

  it('valida o perfil associado à importação', () => {
    expect(validateImportProfile('@Meu_Perfil')).toBe('meu_perfil')
    expect(() => validateImportProfile('')).toThrow(/@ do perfil/i)
  })
})
