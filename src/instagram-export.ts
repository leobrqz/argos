import { normalizeHandle, normalizeRelationshipList, type ParsedRelationships } from './relationships'

type ExportPart = { kind: 'followers' | 'following'; index: number | null; handles: string[] }

function extractHandles(value: unknown, kind: ExportPart['kind'], name: string): string[] {
  let entries: unknown
  if (kind === 'followers' && Array.isArray(value)) entries = value
  else if (kind === 'following' && value && typeof value === 'object' && Array.isArray((value as Record<string, unknown>).relationships_following)) {
    entries = (value as { relationships_following: unknown[] }).relationships_following
  } else {
    throw new Error(`${name}: formato inválido para a lista de ${kind === 'followers' ? 'seguidores' : 'seguindo'}.`)
  }
  const handles: string[] = []
  for (const [index, entry] of (entries as unknown[]).entries()) {
    if (!entry || typeof entry !== 'object' || !Array.isArray((entry as Record<string, unknown>).string_list_data)) {
      throw new Error(`${name}: registro ${index + 1} fora do formato oficial do Instagram.`)
    }
    const data = (entry as { string_list_data: unknown[] }).string_list_data
    if (data.length === 0) throw new Error(`${name}: registro ${index + 1} não contém dados de usuário.`)
    for (const item of data) {
      if (!item || typeof item !== 'object') throw new Error(`${name}: item sem nome de usuário válido.`)
      const candidate = typeof (item as Record<string, unknown>).value === 'string'
        ? (item as { value: string }).value
        : (entry as { title?: unknown }).title
      if (typeof candidate !== 'string') throw new Error(`${name}: item sem nome de usuário válido.`)
      const handle = normalizeHandle(candidate)
      if (!handle) throw new Error(`${name}: contém um nome de usuário inválido.`)
      handles.push(handle)
    }
  }
  return handles
}

export async function parseInstagramExportFiles(files: File[]): Promise<ParsedRelationships> {
  if (!files.length) throw new Error('Escolha os arquivos JSON oficiais de seguidores e seguindo.')
  if (files.length > 20 || files.reduce((total, file) => total + file.size, 0) > 100 * 1024 * 1024) {
    throw new Error('A seleção excede o limite de 20 arquivos ou 100 MB no total.')
  }
  const parts: ExportPart[] = []
  const seenNames = new Set<string>()
  for (const file of files) {
    if (file.size > 25 * 1024 * 1024) throw new Error(`${file.name}: excede o limite de 25 MB.`)
    const match = file.name.match(/^(followers|following)(?:_(\d+))?\.json$/i)
    if (!match) {
      throw new Error(`${file.name}: selecione somente followers.json, followers_1.json, following.json ou following_1.json da exportação oficial.`)
    }
    const normalizedName = file.name.toLowerCase()
    if (seenNames.has(normalizedName)) throw new Error(`${file.name}: arquivo repetido na seleção.`)
    seenNames.add(normalizedName)
    let parsed: unknown
    try { parsed = JSON.parse(await file.text()) } catch { throw new Error(`${file.name}: não é um JSON válido.`) }
    const kind = match[1].toLowerCase() as ExportPart['kind']
    parts.push({ kind, index: match[2] ? Number(match[2]) : null, handles: extractHandles(parsed, kind, file.name) })
  }
  for (const kind of ['followers', 'following'] as const) {
    const indices = parts.filter((part) => part.kind === kind).map((part) => part.index)
    if (!indices.length) throw new Error(`Inclua o arquivo ${kind === 'followers' ? 'followers.json (ou followers_1.json)' : 'following.json'}.`)
    if (indices.includes(null) && indices.length > 1) throw new Error(`Não misture ${kind}.json com arquivos ${kind}_N.json.`)
    if (!indices.includes(null)) {
      const sorted = (indices as number[]).sort((a, b) => a - b)
      if (sorted[0] !== 1 || sorted.some((index, position) => index !== position + 1)) {
        throw new Error(`As partes de ${kind} estão incompletas ou repetidas. Selecione a sequência inteira a partir de ${kind}_1.json.`)
      }
    }
  }
  return {
    followers: normalizeRelationshipList(parts.filter((part) => part.kind === 'followers').flatMap((part) => part.handles)),
    following: normalizeRelationshipList(parts.filter((part) => part.kind === 'following').flatMap((part) => part.handles)),
    sourceFiles: files.map((file) => file.name),
    officialExportImport: true,
  }
}

export function validateImportProfile(value: string): string {
  const handle = normalizeHandle(value)
  if (!handle) throw new Error('Digite o @ do perfil dono desta exportação.')
  return handle
}
