import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { normalizeUsername } from './scan-core.mjs'

export const DEFAULT_DB_FILE = path.join(process.cwd(), 'data', 'argos.db')
export const BACKUP_FORMAT = 'argos-local-backup'
const LEGACY_BACKUP_FORMAT = 'fio-local-backup'

function normalizeHandle(value) {
  return normalizeUsername(value)
}

function normalizeList(value) {
  if (!Array.isArray(value)) return []
  const handles = new Set()
  for (const item of value) {
    if (typeof item !== 'string') continue
    const handle = normalizeUsername(item)
    if (handle) handles.add(handle)
  }
  return [...handles].sort((a, b) => a.localeCompare(b))
}

function makeSnapshotKey(handle, capturedAt, followers, following) {
  const content = JSON.stringify([handle, capturedAt, followers, following])
  return crypto.createHash('sha256').update(content).digest('hex')
}

function parseJson(value, fallback) {
  try {
    return JSON.parse(value)
  } catch {
    return fallback
  }
}

function rowToSnapshot(row) {
  return {
    snapshotKey: row.snapshot_key,
    accountHandle: row.account_handle,
    capturedAt: Number(row.captured_at),
    sourceFiles: parseJson(row.source_files, []),
    followersCount: Number(row.followers_count),
    followingCount: Number(row.following_count),
    truncated: Boolean(row.truncated),
    limitedByInstagram: Boolean(row.limited_by_instagram),
  }
}

function rowToList(row) {
  return {
    snapshotKey: row.snapshot_key,
    followers: parseJson(row.followers, []),
    following: parseJson(row.following, []),
  }
}

export function createArchiveStore(file = DEFAULT_DB_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS accounts (
      handle TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS snapshots (
      snapshot_key TEXT PRIMARY KEY,
      account_handle TEXT NOT NULL,
      captured_at INTEGER NOT NULL,
      source_files TEXT NOT NULL,
      followers_count INTEGER NOT NULL,
      following_count INTEGER NOT NULL,
      truncated INTEGER NOT NULL DEFAULT 0,
      limited_by_instagram INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_snapshots_account_date ON snapshots (account_handle, captured_at DESC);
    CREATE TABLE IF NOT EXISTS lists (
      snapshot_key TEXT PRIMARY KEY,
      followers TEXT NOT NULL,
      following TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS favorites (
      handle TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS archived_profiles (
      handle TEXT PRIMARY KEY,
      archived_at INTEGER NOT NULL
    );
  `)

  const selectAccount = db.prepare('SELECT handle, created_at FROM accounts WHERE handle = ?')
  const insertAccount = db.prepare('INSERT INTO accounts (handle, created_at) VALUES (?, ?) ON CONFLICT(handle) DO NOTHING')
  const selectPrevious = db.prepare('SELECT MAX(captured_at) AS captured_at FROM snapshots WHERE account_handle = ?')
  const insertSnapshot = db.prepare(`
    INSERT INTO snapshots (snapshot_key, account_handle, captured_at, source_files, followers_count, following_count, truncated, limited_by_instagram)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(snapshot_key) DO UPDATE SET
      account_handle = excluded.account_handle,
      captured_at = excluded.captured_at,
      source_files = excluded.source_files,
      followers_count = excluded.followers_count,
      following_count = excluded.following_count,
      truncated = excluded.truncated,
      limited_by_instagram = excluded.limited_by_instagram
  `)
  const insertList = db.prepare(`
    INSERT INTO lists (snapshot_key, followers, following) VALUES (?, ?, ?)
    ON CONFLICT(snapshot_key) DO UPDATE SET
      followers = excluded.followers,
      following = excluded.following
  `)
  const selectLists = db.prepare('SELECT snapshot_key, followers, following FROM lists WHERE snapshot_key = ?')
  const selectFavorites = db.prepare('SELECT handle FROM favorites ORDER BY handle ASC')
  const insertFavorite = db.prepare('INSERT INTO favorites (handle, created_at) VALUES (?, ?) ON CONFLICT(handle) DO NOTHING')
  const deleteFavorite = db.prepare('DELETE FROM favorites WHERE handle = ?')
  const selectArchived = db.prepare('SELECT handle FROM archived_profiles ORDER BY archived_at DESC, handle ASC')
  const insertArchived = db.prepare('INSERT INTO archived_profiles (handle, archived_at) VALUES (?, ?) ON CONFLICT(handle) DO NOTHING')
  const deleteArchived = db.prepare('DELETE FROM archived_profiles WHERE handle = ?')
  const edgeCache = new Map()
  let graphCache = null
  const MAX_GRAPH_CONNECTIONS = 320

  function loadAccountData() {
    const accounts = db.prepare('SELECT handle, created_at FROM accounts ORDER BY created_at ASC').all()
      .map((row) => ({ handle: row.handle, createdAt: Number(row.created_at) }))
    const snapshots = db.prepare('SELECT * FROM snapshots ORDER BY captured_at DESC').all().map(rowToSnapshot)
    return { accounts, snapshots }
  }

  function loadSnapshotLists(snapshotKey) {
    if (typeof snapshotKey !== 'string' || !snapshotKey) return undefined
    const row = selectLists.get(snapshotKey)
    return row ? rowToList(row) : undefined
  }

  function loadFavorites() {
    return selectFavorites.all().map((row) => row.handle)
  }

  function addFavorite(handleInput) {
    const handle = normalizeHandle(handleInput)
    if (!handle) throw new Error('Digite um @ válido para favoritar.')
    insertFavorite.run(handle, Date.now())
    graphCache = null
    return loadFavorites()
  }

  function removeFavorite(handleInput) {
    const handle = normalizeHandle(handleInput)
    if (handle) deleteFavorite.run(handle)
    graphCache = null
    return loadFavorites()
  }

  function loadArchived() {
    return selectArchived.all().map((row) => row.handle)
  }

  function archiveProfile(handleInput) {
    const handle = normalizeHandle(handleInput)
    if (!handle) throw new Error('Digite um @ válido para arquivar.')
    insertArchived.run(handle, Date.now())
    graphCache = null
    return loadArchived()
  }

  function unarchiveProfile(handleInput) {
    const handle = normalizeHandle(handleInput)
    if (handle) deleteArchived.run(handle)
    graphCache = null
    return loadArchived()
  }

  function snapshotListsCached(snapshotKey) {
    let lists = edgeCache.get(snapshotKey)
    if (!lists) {
      const row = selectLists.get(snapshotKey)
      lists = row
        ? { followers: parseJson(row.followers, []), following: parseJson(row.following, []) }
        : { followers: [], following: [] }
      edgeCache.set(snapshotKey, lists)
      if (edgeCache.size > 80) edgeCache.delete(edgeCache.keys().next().value)
    }
    return lists
  }

  function getGraph() {
    const latest = new Map()
    const snapshotCounts = new Map()
    const allSnapshots = db.prepare('SELECT * FROM snapshots ORDER BY captured_at DESC').all()
    const archived = new Set(loadArchived())
    for (const row of allSnapshots) {
      if (archived.has(row.account_handle)) continue
      snapshotCounts.set(row.account_handle, (snapshotCounts.get(row.account_handle) ?? 0) + 1)
      if (!latest.has(row.account_handle)) latest.set(row.account_handle, row)
    }
    const favorites = new Set(loadFavorites().filter((handle) => !archived.has(handle)))
    const fingerprint = `${[...latest.entries()].map(([handle, row]) => `${handle}:${row.snapshot_key}`).sort().join('|')}#${[...favorites].sort().join(',')}#${[...archived].sort().join(',')}`
    if (graphCache?.fingerprint === fingerprint) return graphCache.value

    const nodes = new Map()
    const directed = new Map()
    const ensureNode = (handle) => {
      let node = nodes.get(handle)
      if (node) return node
      const snapshot = latest.get(handle)
      const favorite = favorites.has(handle)
      node = {
        id: handle,
        tracked: Boolean(snapshot),
        favorite,
        kind: snapshot ? 'tracked' : favorite ? 'favorite' : 'connection',
        followersCount: snapshot ? Number(snapshot.followers_count) : null,
        followingCount: snapshot ? Number(snapshot.following_count) : null,
        capturedAt: snapshot ? Number(snapshot.captured_at) : null,
        snapshotCount: snapshotCounts.get(handle) ?? 0,
        groupId: handle,
        degree: 0,
      }
      nodes.set(handle, node)
      return node
    }
    const addEdge = (source, target) => {
      if (!source || !target || source === target) return
      if (archived.has(source) || archived.has(target)) return
      ensureNode(source)
      ensureNode(target)
      const key = `${source}\u0000${target}`
      if (!directed.has(key)) directed.set(key, { source, target })
    }

    for (const [account, row] of latest) {
      const lists = snapshotListsCached(row.snapshot_key)
      for (const handle of lists.following) addEdge(account, handle)
      for (const handle of lists.followers) addEdge(handle, account)
    }
    for (const handle of favorites) ensureNode(handle)

    const groupCounts = new Map()
    const bumpGroup = (connection, anchor) => {
      const node = nodes.get(connection)
      if (!node || node.kind !== 'connection') return
      let counts = groupCounts.get(connection)
      if (!counts) {
        counts = new Map()
        groupCounts.set(connection, counts)
      }
      counts.set(anchor, (counts.get(anchor) ?? 0) + 1)
    }
    for (const { source, target } of directed.values()) {
      const sourceNode = nodes.get(source)
      const targetNode = nodes.get(target)
      sourceNode.degree += 1
      targetNode.degree += 1
      if (sourceNode.kind === 'connection' && (targetNode.tracked || targetNode.favorite)) bumpGroup(source, target)
      if (targetNode.kind === 'connection' && (sourceNode.tracked || sourceNode.favorite)) bumpGroup(target, source)
    }
    for (const node of nodes.values()) {
      if (node.kind !== 'connection') continue
      const counts = groupCounts.get(node.id)
      if (!counts) continue
      let best = null
      let bestCount = -1
      for (const [anchor, count] of counts) {
        if (count > bestCount) {
          best = anchor
          bestCount = count
        }
      }
      if (best) node.groupId = best
    }

    const anchors = [...nodes.values()].filter((node) => node.tracked || node.favorite)
    const connections = [...nodes.values()].filter((node) => node.kind === 'connection')
    connections.sort((a, b) => {
      const monitorsA = groupCounts.get(a.id)?.size ?? 0
      const monitorsB = groupCounts.get(b.id)?.size ?? 0
      return monitorsB - monitorsA || b.degree - a.degree || a.id.localeCompare(b.id)
    })
    const selectedConnections = connections.slice(0, MAX_GRAPH_CONNECTIONS)
    const selected = new Set([...anchors.map((node) => node.id), ...selectedConnections.map((node) => node.id)])
    const selectedNodes = [...selected].map((id) => nodes.get(id))
    const edges = []
    const seen = new Set()
    for (const { source, target } of directed.values()) {
      if (!selected.has(source) || !selected.has(target)) continue
      if (directed.has(`${target}\u0000${source}`)) {
        const a = source < target ? source : target
        const b = source < target ? target : source
        const key = `${a}\u0000${b}`
        if (!seen.has(key)) {
          seen.add(key)
          edges.push({ source: a, target: b, mutual: true })
        }
      } else {
        edges.push({ source, target, mutual: false })
      }
    }
    const degree = new Map()
    for (const edge of edges) {
      degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1)
      degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1)
    }
    for (const node of selectedNodes) node.degree = degree.get(node.id) ?? 0

    const value = {
      nodes: selectedNodes,
      edges,
      stats: {
        tracked: anchors.filter((node) => node.tracked).length,
        favorites: anchors.filter((node) => node.favorite).length,
        connections: selectedConnections.length,
        totalConnections: connections.length,
        edges: edges.length,
      },
      truncated: connections.length > MAX_GRAPH_CONNECTIONS,
    }
    graphCache = { fingerprint, value }
    return value
  }

  function saveSnapshot(handleInput, data = {}) {
    const handle = normalizeHandle(handleInput)
    if (!handle) throw new Error('Digite um @ válido para identificar a conta.')
    if (!Array.isArray(data.followers) || !Array.isArray(data.following)) {
      throw new Error('A verificação precisa das listas de seguidores e seguindo.')
    }

    const followers = normalizeList(data.followers)
    const following = normalizeList(data.following)
    const sourceFiles = Array.isArray(data.sourceFiles)
      ? data.sourceFiles.filter((item) => typeof item === 'string').slice(0, 20)
      : []
    const previous = selectPrevious.get(handle)
    const capturedAt = Math.max(Date.now(), Number(previous?.captured_at ?? 0) + 1)
    const snapshotKey = makeSnapshotKey(handle, capturedAt, followers, following)
    const snapshot = {
      snapshotKey,
      accountHandle: handle,
      capturedAt,
      sourceFiles,
      followersCount: followers.length,
      followingCount: following.length,
      truncated: Boolean(data.truncated),
      limitedByInstagram: Boolean(data.limitedByInstagram),
    }

    db.exec('BEGIN')
    try {
      insertAccount.run(handle, capturedAt)
      insertSnapshot.run(
        snapshot.snapshotKey,
        snapshot.accountHandle,
        snapshot.capturedAt,
        JSON.stringify(snapshot.sourceFiles),
        snapshot.followersCount,
        snapshot.followingCount,
        snapshot.truncated ? 1 : 0,
        snapshot.limitedByInstagram ? 1 : 0,
      )
      insertList.run(snapshotKey, JSON.stringify(followers), JSON.stringify(following))
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }

    graphCache = null
    return snapshot
  }

  function createBackup() {
    const accounts = db.prepare('SELECT handle, created_at FROM accounts ORDER BY created_at ASC').all()
      .map((row) => ({ handle: row.handle, createdAt: Number(row.created_at) }))
    const snapshots = db.prepare('SELECT * FROM snapshots ORDER BY captured_at ASC').all().map(rowToSnapshot)
    const lists = db.prepare('SELECT * FROM lists').all().map(rowToList)
    return {
      format: BACKUP_FORMAT,
      version: 1,
      exportedAt: new Date().toISOString(),
      accounts,
      snapshots,
      lists,
      favorites: loadFavorites(),
      archived: loadArchived(),
    }
  }

  function restoreBackup(value) {
    if (!value || typeof value !== 'object') throw new Error('O arquivo não parece ser um backup do Argos.')
    const backup = value
    const validFormat = backup.format === BACKUP_FORMAT || backup.format === LEGACY_BACKUP_FORMAT
    if (!validFormat || backup.version !== 1 || !Array.isArray(backup.snapshots)) {
      throw new Error('Formato de backup incompatível. Escolha um arquivo JSON exportado pelo Argos.')
    }

    const savedLists = new Map()
    if (Array.isArray(backup.lists)) {
      for (const entry of backup.lists) {
        if (entry && typeof entry.snapshotKey === 'string') savedLists.set(entry.snapshotKey, entry)
      }
    }

    const validAccounts = Array.isArray(backup.accounts)
      ? backup.accounts.flatMap((account) => {
        if (!account || typeof account.handle !== 'string') return []
        const handle = normalizeHandle(account.handle)
        if (!handle) return []
        return [{ handle, createdAt: Number(account.createdAt) || Date.now() }]
      })
      : []

    const favoriteHandles = Array.isArray(backup.favorites)
      ? backup.favorites.flatMap((item) => {
        const raw = typeof item === 'string' ? item : item && typeof item.handle === 'string' ? item.handle : ''
        const handle = normalizeHandle(raw)
        return handle ? [handle] : []
      })
      : []

    const archivedHandles = Array.isArray(backup.archived)
      ? backup.archived.flatMap((item) => {
        const raw = typeof item === 'string' ? item : item && typeof item.handle === 'string' ? item.handle : ''
        const handle = normalizeHandle(raw)
        return handle ? [handle] : []
      })
      : []

    const restored = []
    for (const candidate of backup.snapshots) {
      if (!candidate || typeof candidate !== 'object') continue
      const handle = typeof candidate.accountHandle === 'string' ? normalizeHandle(candidate.accountHandle) : null
      if (!handle) continue
      const capturedAt = Number(candidate.capturedAt)
      if (!Number.isFinite(capturedAt)) continue

      const saved = typeof candidate.snapshotKey === 'string' ? savedLists.get(candidate.snapshotKey) : undefined
      const followersInput = Array.isArray(candidate.followers) ? candidate.followers : saved?.followers
      const followingInput = Array.isArray(candidate.following) ? candidate.following : saved?.following
      if (!Array.isArray(followersInput) || !Array.isArray(followingInput)) continue

      const followers = normalizeList(followersInput)
      const following = normalizeList(followingInput)
      const sourceFiles = Array.isArray(candidate.sourceFiles)
        ? candidate.sourceFiles.filter((item) => typeof item === 'string').slice(0, 20)
        : []
      const snapshotKey = typeof candidate.snapshotKey === 'string' && candidate.snapshotKey
        ? candidate.snapshotKey
        : makeSnapshotKey(handle, capturedAt, followers, following)
      restored.push({
        snapshot: {
          snapshotKey,
          accountHandle: handle,
          capturedAt,
          sourceFiles,
          followersCount: followers.length,
          followingCount: following.length,
          truncated: Boolean(candidate.truncated),
          limitedByInstagram: Boolean(candidate.limitedByInstagram),
        },
        followers,
        following,
      })
    }

    db.exec('BEGIN')
    try {
      for (const account of validAccounts) insertAccount.run(account.handle, account.createdAt)
      for (const entry of restored) {
        const snapshot = entry.snapshot
        insertSnapshot.run(
          snapshot.snapshotKey,
          snapshot.accountHandle,
          snapshot.capturedAt,
          JSON.stringify(snapshot.sourceFiles),
          snapshot.followersCount,
          snapshot.followingCount,
          snapshot.truncated ? 1 : 0,
          snapshot.limitedByInstagram ? 1 : 0,
        )
        insertList.run(snapshot.snapshotKey, JSON.stringify(entry.followers), JSON.stringify(entry.following))
        if (!selectAccount.get(snapshot.accountHandle)) {
          insertAccount.run(snapshot.accountHandle, snapshot.capturedAt)
        }
      }
      for (const handle of favoriteHandles) insertFavorite.run(handle, Date.now())
      for (const handle of archivedHandles) insertArchived.run(handle, Date.now())
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }

    graphCache = null
    return restored.length
  }

  function removeAccount(handleInput) {
    const handle = normalizeHandle(handleInput)
    if (!handle) return false
    db.exec('BEGIN')
    try {
      db.prepare('DELETE FROM lists WHERE snapshot_key IN (SELECT snapshot_key FROM snapshots WHERE account_handle = ?)').run(handle)
      db.prepare('DELETE FROM snapshots WHERE account_handle = ?').run(handle)
      const result = db.prepare('DELETE FROM accounts WHERE handle = ?').run(handle)
      deleteArchived.run(handle)
      db.exec('COMMIT')
      graphCache = null
      return Number(result.changes) > 0
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  function close() {
    db.close()
  }

  return {
    loadAccountData,
    loadSnapshotLists,
    loadFavorites,
    addFavorite,
    removeFavorite,
    loadArchived,
    archiveProfile,
    unarchiveProfile,
    getGraph,
    saveSnapshot,
    createBackup,
    restoreBackup,
    removeAccount,
    close,
  }
}
