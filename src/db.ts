import Dexie, { type Table } from 'dexie'
import { normalizeHandle, normalizeRelationshipList, type ParsedRelationships } from './relationships'

export type ProfileAccount = {
  handle: string
  createdAt: number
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
}

export type SnapshotLists = {
  snapshotKey: string
  followers: string[]
  following: string[]
}

type BackupFile = {
  format: 'fio-local-backup'
  version: 1
  exportedAt: string
  accounts: ProfileAccount[]
  snapshots: Snapshot[]
  lists: SnapshotLists[]
}

class FioDatabase extends Dexie {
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

export const db = new FioDatabase()

async function makeSnapshotKey(handle: string, capturedAt: number, data: ParsedRelationships): Promise<string> {
  const content = JSON.stringify([handle, capturedAt, data.followers, data.following])
  if (globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content))
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  }

  let hash = 2166136261
  for (let index = 0; index < content.length; index += 1) {
    hash ^= content.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return `${(hash >>> 0).toString(16)}-${capturedAt}`
}

export async function saveSnapshot(handleInput: string, data: ParsedRelationships): Promise<Snapshot> {
  const handle = normalizeHandle(handleInput)
  if (!handle) throw new Error('Digite um @ válido para identificar a conta.')

  const previous = await db.snapshots
    .where('[accountHandle+capturedAt]')
    .between([handle, 0], [handle, Number.MAX_SAFE_INTEGER])
    .last()
  const capturedAt = Math.max(Date.now(), (previous?.capturedAt ?? 0) + 1)
  const snapshotKey = await makeSnapshotKey(handle, capturedAt, data)
  const snapshot: Snapshot = {
    snapshotKey,
    accountHandle: handle,
    capturedAt,
    sourceFiles: data.sourceFiles,
    followersCount: data.followers.length,
    followingCount: data.following.length,
    truncated: Boolean(data.truncated),
    limitedByInstagram: Boolean(data.limitedByInstagram),
  }
  const lists: SnapshotLists = {
    snapshotKey,
    followers: data.followers,
    following: data.following,
  }

  await db.transaction('rw', db.accounts, db.snapshots, db.lists, async () => {
    if (!(await db.accounts.get(handle))) {
      await db.accounts.add({ handle, createdAt: capturedAt })
    }
    await db.snapshots.add(snapshot)
    await db.lists.add(lists)
  })

  return snapshot
}

export async function loadAccountData(): Promise<{ accounts: ProfileAccount[]; snapshots: Snapshot[] }> {
  const [accounts, snapshots] = await Promise.all([
    db.accounts.orderBy('createdAt').toArray(),
    db.snapshots.orderBy('capturedAt').reverse().toArray(),
  ])
  return { accounts, snapshots }
}

export async function loadSnapshotLists(snapshotKey: string): Promise<SnapshotLists | undefined> {
  return db.lists.get(snapshotKey)
}

export async function createBackup(): Promise<BackupFile> {
  const [accounts, snapshots, lists] = await Promise.all([
    db.accounts.toArray(),
    db.snapshots.toArray(),
    db.lists.toArray(),
  ])
  return {
    format: 'fio-local-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    accounts,
    snapshots,
    lists,
  }
}

export async function restoreBackup(value: unknown): Promise<number> {
  if (!value || typeof value !== 'object') throw new Error('O arquivo não parece ser um backup do Fio.')
  const backup = value as Partial<BackupFile>
  if (backup.format !== 'fio-local-backup' || backup.version !== 1 || !Array.isArray(backup.snapshots)) {
    throw new Error('Formato de backup incompatível. Escolha um arquivo JSON exportado pelo Fio.')
  }

  const accounts = Array.isArray(backup.accounts) ? backup.accounts : []
  const validAccounts = accounts.flatMap((account) => {
    if (!account || typeof account.handle !== 'string') return []
    const handle = normalizeHandle(account.handle)
    return handle ? [{ handle, createdAt: Number(account.createdAt) || Date.now() }] : []
  })
  const savedLists = new Map<string, unknown>()
  if (Array.isArray(backup.lists)) {
    for (const entry of backup.lists) {
      if (entry && typeof entry.snapshotKey === 'string') savedLists.set(entry.snapshotKey, entry)
    }
  }

  const restoredSnapshots: Snapshot[] = []
  const restoredLists: SnapshotLists[] = []
  for (const candidate of backup.snapshots) {
    if (!candidate || typeof candidate !== 'object') continue
    const snapshot = candidate as Partial<Snapshot> & { followers?: unknown; following?: unknown }
    const handle = typeof snapshot.accountHandle === 'string' ? normalizeHandle(snapshot.accountHandle) : null
    if (!handle) continue
    const capturedAt = Number(snapshot.capturedAt)
    if (!Number.isFinite(capturedAt)) continue

    const existingLists = typeof snapshot.snapshotKey === 'string' ? savedLists.get(snapshot.snapshotKey) : undefined
    const listData = existingLists && typeof existingLists === 'object' ? existingLists as Record<string, unknown> : undefined
    const followersInput = Array.isArray(snapshot.followers) ? snapshot.followers : listData?.followers
    const followingInput = Array.isArray(snapshot.following) ? snapshot.following : listData?.following
    if (!Array.isArray(followersInput) || !Array.isArray(followingInput)) continue

    const data: ParsedRelationships = {
      followers: normalizeRelationshipList(followersInput),
      following: normalizeRelationshipList(followingInput),
      sourceFiles: Array.isArray(snapshot.sourceFiles)
        ? snapshot.sourceFiles.filter((item): item is string => typeof item === 'string')
        : [],
      truncated: Boolean(snapshot.truncated),
      limitedByInstagram: Boolean(snapshot.limitedByInstagram),
    }
    const snapshotKey = typeof snapshot.snapshotKey === 'string' && snapshot.snapshotKey
      ? snapshot.snapshotKey
      : await makeSnapshotKey(handle, capturedAt, data)
    restoredSnapshots.push({
      snapshotKey,
      accountHandle: handle,
      capturedAt,
      sourceFiles: data.sourceFiles,
      followersCount: data.followers.length,
      followingCount: data.following.length,
      truncated: Boolean(snapshot.truncated),
      limitedByInstagram: Boolean(snapshot.limitedByInstagram),
    })
    restoredLists.push({ snapshotKey, followers: data.followers, following: data.following })
  }

  await db.transaction('rw', db.accounts, db.snapshots, db.lists, async () => {
    for (const account of validAccounts) await db.accounts.put(account)
    for (let index = 0; index < restoredSnapshots.length; index += 1) {
      const snapshot = restoredSnapshots[index]
      if (!(await db.accounts.get(snapshot.accountHandle))) {
        await db.accounts.add({ handle: snapshot.accountHandle, createdAt: snapshot.capturedAt })
      }
      await db.snapshots.put(snapshot)
      await db.lists.put(restoredLists[index])
    }
  })

  return restoredSnapshots.length
}

export async function removeAccount(handle: string): Promise<void> {
  await db.transaction('rw', db.accounts, db.snapshots, db.lists, async () => {
    const snapshots = await db.snapshots.where('accountHandle').equals(handle).toArray()
    await db.lists.bulkDelete(snapshots.map((snapshot) => snapshot.snapshotKey))
    await db.snapshots.where('accountHandle').equals(handle).delete()
    await db.accounts.delete(handle)
  })
}
