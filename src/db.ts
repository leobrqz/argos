import Dexie, { type Table } from 'dexie'
import { ApiError, apiRequest } from './api'
import type { ParsedRelationships } from './relationships'

export type ProfileAccount = {
  handle: string
  createdAt: number
  manual?: boolean
  private?: boolean
}

export type Snapshot = {
  snapshotKey: string
  accountHandle: string
  capturedAt: number
  sourceFiles: string[]
  followersCount: number
  followingCount: number
  truncated?: boolean
  limitedByInstagram?: boolean
  importDuplicate?: boolean
}

export type SnapshotLists = {
  snapshotKey: string
  followers: string[]
  following: string[]
}

export type ArchiveBackup = {
  format: 'argos-local-backup' | 'fio-local-backup'
  version: 1
  exportedAt: string
  accounts: ProfileAccount[]
  snapshots: Snapshot[]
  lists: SnapshotLists[]
  favorites?: string[]
  flagged?: string[]
  alerts?: Array<{ handle: string; level: string; reason: string; createdAt?: number; updatedAt?: number }>
  archived?: string[]
  notes?: Array<{ handle: string; note: string; tags: string[]; updatedAt: number }>
  manualProfiles?: Array<{ handle: string; private: boolean; createdAt: number }>
  sweeps?: Array<{
    name: string
    enabled: boolean
    recurrence: string
    weekdays: number[]
    items: Array<{ handle: string; time: string; limit: number }>
  }>
  webhooks?: Array<{ name: string; url: string; enabled: boolean; events: string[] }>
}

export type GraphNodeKind = 'tracked' | 'favorite' | 'connection'
export type AlertLevel = 'attention' | 'danger'

export type GraphCommunity = {
  id: string
  color: string
  size: number
  label: string
  anchors: string[]
  trackedCount: number
  connectionCount: number
  members: Array<{ id: string; kind: GraphNodeKind; degree: number }>
}

export type ClosenessTier = 'intimo' | 'proximo' | 'conhecido' | 'distante' | 'passageiro'

export type ClosenessComponents = {
  mutuality: number
  reach: number
  bridges: number
  longevity: number
  recency: number
}

export type ClosenessAnchor = {
  id: string
  mutual: boolean
  follows: boolean
  followedBy: boolean
  score: number
  firstSeen: number | null
  lastSeen: number | null
  mutualSince: number | null
}

export type GraphCloseness = {
  score: number
  tier: ClosenessTier
  components: ClosenessComponents
  mutualAnchors: number
  anchorCount: number
  bridgePairs: number
  critical: boolean
  firstSeen: number | null
  lastSeen: number | null
  mutualSince: number | null
  scansPresent: number
  scansTotal: number
  mutualContinuity: number
  ageDays: number
  anchors: ClosenessAnchor[]
}

export type GraphNode = {
  id: string
  tracked: boolean
  favorite: boolean
  kind: GraphNodeKind
  followersCount: number | null
  followingCount: number | null
  capturedAt: number | null
  snapshotCount: number
  groupId: string
  degree: number
  manual?: boolean
  private?: boolean
  flagged?: boolean
  alertLevel?: AlertLevel | null
  communityId?: string | null
  communityColor?: string | null
  hasData?: boolean
  closeness?: GraphCloseness | null
}

export type DossierEvent = {
  at: number
  account: string
  type: string
  previous: string
  state: string
  partial: boolean
}

export type DossierClosest = {
  id: string
  score: number
  overall: number
  mutual: boolean
  firstSeen: number | null
  lastSeen: number | null
}

export type DossierNotes = {
  note: string
  tags: string[]
  updatedAt: number | null
}

export type Dossier = {
  handle: string
  kind: GraphNodeKind
  isAnchor: boolean
  tracked: boolean
  favorite: boolean
  manual: boolean
  private: boolean
  flagged: boolean
  alert: { level: AlertLevel; reason: string; updatedAt: number } | null
  identity: {
    userId: string
    handle: string
    formerHandles: string[]
    changes: Array<{ from: string; to: string; at: number }>
  } | null
  hasData: boolean
  followersCount: number | null
  followingCount: number | null
  capturedAt: number | null
  snapshotCount: number
  closeness: GraphCloseness | null
  summary: {
    firstSeen: number | null
    lastSeen: number | null
    mutualSince: number | null
    scansPresent: number
    scansTotal: number
    mutualScans: number
    accounts: number
    ageDays: number
    mutualContinuity: number
  }
  relationships: ClosenessAnchor[]
  events: DossierEvent[]
  closest: DossierClosest[]
  notes: DossierNotes
}

export type GraphEdge = {
  source: string
  target: string
  mutual: boolean
}

export type GraphData = {
  nodes: GraphNode[]
  edges: GraphEdge[]
  communities?: GraphCommunity[]
  stats: {
    tracked: number
    favorites: number
    connections: number
    totalConnections: number
    edges: number
  }
  truncated: boolean
}

type ArchiveData = { accounts: ProfileAccount[]; snapshots: Snapshot[] }

const MIGRATION_FLAG = 'argos.browser-archive-migrated'
let migration: Promise<void> | null = null

class LegacyFioDatabase extends Dexie {
  accounts!: Table<ProfileAccount, string>
  snapshots!: Table<Snapshot, string>
  lists!: Table<SnapshotLists, string>

  constructor() {
    super('fio-social-archive')
    this.version(1).stores({
      accounts: '&handle, createdAt',
      snapshots: '&snapshotKey, accountHandle, capturedAt, [accountHandle+capturedAt]',
      lists: '&snapshotKey',
    })
  }
}

async function runLegacyMigration(): Promise<void> {
  try {
    if (localStorage.getItem(MIGRATION_FLAG)) return
  } catch {
    return
  }

  const legacy = new LegacyFioDatabase()
  try {
    await legacy.open()
    const [accounts, snapshots, lists] = await Promise.all([
      legacy.accounts.toArray(),
      legacy.snapshots.toArray(),
      legacy.lists.toArray(),
    ])
    if (snapshots.length === 0) {
      localStorage.setItem(MIGRATION_FLAG, '1')
      return
    }

    const backup: ArchiveBackup = {
      format: 'fio-local-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      accounts,
      snapshots,
      lists,
    }
    await apiRequest<{ restored: number }>('/api/archive/restore', {
      method: 'POST',
      body: JSON.stringify(backup),
    }, 120000)
    localStorage.setItem(MIGRATION_FLAG, '1')
  } catch {
    // The legacy browser database stays intact and the migration is retried on the next load.
  } finally {
    try { await legacy.close() } catch { /* The database may not have opened. */ }
  }
}

async function migrateLegacyArchive(): Promise<void> {
  if (!migration) {
    migration = runLegacyMigration().catch(() => { migration = null })
  }
  await migration
}

export async function loadAccountData(): Promise<ArchiveData> {
  await migrateLegacyArchive()
  return apiRequest<ArchiveData>('/api/archive', {}, 20000)
}

export async function loadSnapshotLists(snapshotKey: string): Promise<SnapshotLists | undefined> {
  try {
    return await apiRequest<SnapshotLists>(`/api/archive/lists/${encodeURIComponent(snapshotKey)}`, {}, 30000)
  } catch (error) {
    if (error instanceof ApiError && error.code === 'snapshot_not_found') return undefined
    throw error
  }
}

export async function saveSnapshot(handleInput: string, data: ParsedRelationships): Promise<Snapshot> {
  return apiRequest<Snapshot>('/api/archive/snapshots', {
    method: 'POST',
    body: JSON.stringify({ handle: handleInput, ...data }),
  }, 60000)
}

export async function addManualProfile(handle: string, makePrivate = true): Promise<{ handle: string; manual: boolean; private: boolean }> {
  return apiRequest<{ handle: string; manual: boolean; private: boolean }>('/api/archive/manual-profiles', {
    method: 'POST',
    body: JSON.stringify({ handle, private: makePrivate }),
  }, 20000)
}

export async function createBackup(): Promise<ArchiveBackup> {
  return apiRequest<ArchiveBackup>('/api/archive/backup', {}, 60000)
}

export async function restoreBackup(value: unknown): Promise<number> {
  const result = await apiRequest<{ restored: number }>('/api/archive/restore', {
    method: 'POST',
    body: JSON.stringify(value),
  }, 120000)
  return result.restored
}

export async function removeAccount(handle: string): Promise<void> {
  await apiRequest<{ removed: boolean }>(`/api/archive/accounts/${encodeURIComponent(handle)}`, { method: 'DELETE' }, 30000)
}

export async function loadFavorites(): Promise<string[]> {
  const result = await apiRequest<{ favorites: string[] }>('/api/favorites', {}, 20000)
  return result.favorites
}

export async function addFavorite(handle: string): Promise<string[]> {
  const result = await apiRequest<{ favorites: string[] }>(`/api/favorites/${encodeURIComponent(handle)}`, { method: 'PUT' }, 20000)
  return result.favorites
}

export async function removeFavorite(handle: string): Promise<string[]> {
  const result = await apiRequest<{ favorites: string[] }>(`/api/favorites/${encodeURIComponent(handle)}`, { method: 'DELETE' }, 20000)
  return result.favorites
}

export async function loadFlagged(): Promise<string[]> {
  const result = await apiRequest<{ flagged: string[] }>('/api/flagged', {}, 20000)
  return result.flagged
}

export async function flagProfile(handle: string): Promise<string[]> {
  const result = await apiRequest<{ flagged: string[] }>(`/api/flagged/${encodeURIComponent(handle)}`, { method: 'PUT' }, 20000)
  return result.flagged
}

export async function unflagProfile(handle: string): Promise<string[]> {
  const result = await apiRequest<{ flagged: string[] }>(`/api/flagged/${encodeURIComponent(handle)}`, { method: 'DELETE' }, 20000)
  return result.flagged
}

export async function loadArchived(): Promise<string[]> {
  const result = await apiRequest<{ archived: string[] }>('/api/archived', {}, 20000)
  return result.archived
}

export async function archiveProfile(handle: string): Promise<string[]> {
  const result = await apiRequest<{ archived: string[] }>(`/api/archived/${encodeURIComponent(handle)}`, { method: 'PUT' }, 20000)
  return result.archived
}

export async function unarchiveProfile(handle: string): Promise<string[]> {
  const result = await apiRequest<{ archived: string[] }>(`/api/archived/${encodeURIComponent(handle)}`, { method: 'DELETE' }, 20000)
  return result.archived
}

export async function loadGraph(): Promise<GraphData> {
  return apiRequest<GraphData>('/api/graph', {}, 30000)
}

export async function loadDossier(handle: string): Promise<Dossier> {
  return apiRequest<Dossier>(`/api/dossier/${encodeURIComponent(handle)}`, {}, 30000)
}

export async function saveDossierNotes(handle: string, note: string, tags: string[]): Promise<DossierNotes> {
  return apiRequest<DossierNotes>(`/api/dossier/${encodeURIComponent(handle)}/notes`, {
    method: 'PUT',
    body: JSON.stringify({ note, tags }),
  }, 20000)
}
