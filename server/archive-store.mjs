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
    CREATE TABLE IF NOT EXISTS flagged_profiles (
      handle TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS archived_profiles (
      handle TEXT PRIMARY KEY,
      archived_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS manual_profiles (
      handle TEXT PRIMARY KEY,
      private INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notes (
      handle TEXT PRIMARY KEY,
      note TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '[]',
      updated_at INTEGER NOT NULL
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
  const selectFlagged = db.prepare('SELECT handle FROM flagged_profiles ORDER BY handle ASC')
  const insertFlagged = db.prepare('INSERT INTO flagged_profiles (handle, created_at) VALUES (?, ?) ON CONFLICT(handle) DO NOTHING')
  const deleteFlagged = db.prepare('DELETE FROM flagged_profiles WHERE handle = ?')
  const selectArchived = db.prepare('SELECT handle FROM archived_profiles ORDER BY archived_at DESC, handle ASC')
  const insertArchived = db.prepare('INSERT INTO archived_profiles (handle, archived_at) VALUES (?, ?) ON CONFLICT(handle) DO NOTHING')
  const deleteArchived = db.prepare('DELETE FROM archived_profiles WHERE handle = ?')
  const selectNotes = db.prepare('SELECT note, tags, updated_at FROM notes WHERE handle = ?')
  const upsertNotes = db.prepare(`
    INSERT INTO notes (handle, note, tags, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(handle) DO UPDATE SET note = excluded.note, tags = excluded.tags, updated_at = excluded.updated_at
  `)
  const selectManualProfiles = db.prepare('SELECT handle, private, created_at FROM manual_profiles ORDER BY created_at ASC')
  const upsertManualProfile = db.prepare(`
    INSERT INTO manual_profiles (handle, private, created_at) VALUES (?, ?, ?)
    ON CONFLICT(handle) DO UPDATE SET private = excluded.private
  `)
  const deleteManualProfile = db.prepare('DELETE FROM manual_profiles WHERE handle = ?')
  const edgeCache = new Map()
  let graphCache = null
  let historyCache = null
  const MAX_GRAPH_CONNECTIONS = 320
  const DAY_MS = 24 * 60 * 60 * 1000

  function invalidateCaches() {
    graphCache = null
    historyCache = null
  }

  function loadAccountData() {
    const accounts = db.prepare(`
      SELECT a.handle, a.created_at,
        CASE WHEN m.handle IS NULL THEN 0 ELSE 1 END AS manual,
        COALESCE(m.private, 0) AS private
      FROM accounts a
      LEFT JOIN manual_profiles m ON m.handle = a.handle
      ORDER BY a.created_at ASC
    `).all()
      .map((row) => ({
        handle: row.handle,
        createdAt: Number(row.created_at),
        manual: Boolean(row.manual),
        private: Boolean(row.private),
      }))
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
    invalidateCaches()
    return loadFavorites()
  }

  function removeFavorite(handleInput) {
    const handle = normalizeHandle(handleInput)
    if (handle) deleteFavorite.run(handle)
    invalidateCaches()
    return loadFavorites()
  }

  function loadFlagged() {
    return selectFlagged.all().map((row) => row.handle)
  }

  function flagProfile(handleInput) {
    const handle = normalizeHandle(handleInput)
    if (!handle) throw new Error('Digite um @ válido para sinalizar.')
    insertFlagged.run(handle, Date.now())
    invalidateCaches()
    return loadFlagged()
  }

  function unflagProfile(handleInput) {
    const handle = normalizeHandle(handleInput)
    if (handle) deleteFlagged.run(handle)
    invalidateCaches()
    return loadFlagged()
  }

  function loadArchived() {
    return selectArchived.all().map((row) => row.handle)
  }

  function archiveProfile(handleInput) {
    const handle = normalizeHandle(handleInput)
    if (!handle) throw new Error('Digite um @ válido para arquivar.')
    insertArchived.run(handle, Date.now())
    invalidateCaches()
    return loadArchived()
  }

  function unarchiveProfile(handleInput) {
    const handle = normalizeHandle(handleInput)
    if (handle) deleteArchived.run(handle)
    invalidateCaches()
    return loadArchived()
  }

  function addManualProfile(handleInput, makePrivate = true) {
    const handle = normalizeHandle(handleInput)
    if (!handle) throw new Error('Digite um @ válido para adicionar o perfil.')
    const now = Date.now()
    insertAccount.run(handle, now)
    deleteArchived.run(handle)
    upsertManualProfile.run(handle, makePrivate ? 1 : 0, now)
    invalidateCaches()
    return { handle, manual: true, private: Boolean(makePrivate) }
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

  function getHistoryStats(allSnapshots, archived) {
    const cacheKey = `${allSnapshots.map((row) => row.snapshot_key).sort().join('|')}#${[...archived].sort().join(',')}`
    if (historyCache?.key === cacheKey) return historyCache.value

    const snapshots = allSnapshots
      .filter((row) => !archived.has(row.account_handle))
      .sort((a, b) => Number(a.captured_at) - Number(b.captured_at))
    const accountSnapshots = new Map()
    const stats = new Map()

    const ensureEntry = (handle) => {
      let entry = stats.get(handle)
      if (!entry) {
        entry = {
          firstSeen: Infinity,
          lastSeen: -Infinity,
          mutualSince: Infinity,
          scans: new Set(),
          mutualScans: new Set(),
          accounts: new Set(),
          perAccount: new Map(),
        }
        stats.set(handle, entry)
      }
      return entry
    }

    for (const row of snapshots) {
      const account = row.account_handle
      const snapshotKey = row.snapshot_key
      const capturedAt = Number(row.captured_at)
      const partial = Boolean(row.truncated) || Boolean(row.limited_by_instagram)
      let accountInfo = accountSnapshots.get(account)
      if (!accountInfo) {
        accountInfo = { snapshots: new Set(), latest: 0, latestSnapshotKey: '', partial: new Set() }
        accountSnapshots.set(account, accountInfo)
      }
      accountInfo.snapshots.add(snapshotKey)
      if (capturedAt >= accountInfo.latest) {
        accountInfo.latest = capturedAt
        accountInfo.latestSnapshotKey = snapshotKey
      }
      if (partial) accountInfo.partial.add(snapshotKey)

      const lists = snapshotListsCached(snapshotKey)
      const followers = new Set(lists.followers)
      const following = new Set(lists.following)
      const update = (handle, state) => {
        const entry = ensureEntry(handle)
        entry.firstSeen = Math.min(entry.firstSeen, capturedAt)
        entry.lastSeen = Math.max(entry.lastSeen, capturedAt)
        entry.scans.add(snapshotKey)
        entry.accounts.add(account)
        let relation = entry.perAccount.get(account)
        if (!relation) {
          relation = {
            firstSeen: capturedAt,
            lastSeen: capturedAt,
            mutualSince: Infinity,
            scans: new Set(),
            followsScans: new Set(),
            followedByScans: new Set(),
            mutualScans: new Set(),
            partialScans: new Set(),
          }
          entry.perAccount.set(account, relation)
        }
        relation.firstSeen = Math.min(relation.firstSeen, capturedAt)
        relation.lastSeen = Math.max(relation.lastSeen, capturedAt)
        relation.scans.add(snapshotKey)
        if (partial) relation.partialScans.add(snapshotKey)
        if (state === 'mutual') {
          relation.followsScans.add(snapshotKey)
          relation.followedByScans.add(snapshotKey)
          relation.mutualScans.add(snapshotKey)
          relation.mutualSince = Math.min(relation.mutualSince, capturedAt)
          entry.mutualScans.add(snapshotKey)
          entry.mutualSince = Math.min(entry.mutualSince, capturedAt)
        } else if (state === 'follows') {
          relation.followsScans.add(snapshotKey)
        } else if (state === 'followedBy') {
          relation.followedByScans.add(snapshotKey)
        }
      }
      for (const handle of followers) update(handle, following.has(handle) ? 'mutual' : 'follows')
      for (const handle of following) {
        if (!followers.has(handle)) update(handle, 'followedBy')
      }
    }

    for (const entry of stats.values()) {
      entry.firstSeen = Number.isFinite(entry.firstSeen) ? entry.firstSeen : null
      entry.lastSeen = Number.isFinite(entry.lastSeen) ? entry.lastSeen : null
      entry.mutualSince = Number.isFinite(entry.mutualSince) ? entry.mutualSince : null
      for (const relation of entry.perAccount.values()) {
        relation.mutualSince = Number.isFinite(relation.mutualSince) ? relation.mutualSince : null
      }
    }

    const value = { snapshots, accountSnapshots, stats }
    historyCache = { key: cacheKey, value }
    return value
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
    const flagged = new Set(loadFlagged())
    const manualProfiles = new Map(selectManualProfiles.all().map((row) => [row.handle, Boolean(row.private)]))
    const fingerprint = `${[...latest.entries()].map(([handle, row]) => `${handle}:${row.snapshot_key}`).sort().join('|')}#${[...favorites].sort().join(',')}#${[...archived].sort().join(',')}#${[...flagged].sort().join(',')}#${[...manualProfiles.entries()].map(([handle, isPrivate]) => `${handle}:${isPrivate ? 1 : 0}`).sort().join(',')}`
    if (graphCache?.fingerprint === fingerprint && Date.now() - graphCache.cachedAt < 60 * 60 * 1000) return graphCache.value

    const nodes = new Map()
    const directed = new Map()
    const ensureNode = (handle) => {
      let node = nodes.get(handle)
      if (node) return node
      const snapshot = latest.get(handle)
      const favorite = favorites.has(handle)
      const isManual = manualProfiles.has(handle)
      const hasData = Boolean(snapshot)
      node = {
        id: handle,
        tracked: hasData || isManual,
        favorite,
        kind: hasData || isManual ? 'tracked' : favorite ? 'favorite' : 'connection',
        followersCount: snapshot ? Number(snapshot.followers_count) : null,
        followingCount: snapshot ? Number(snapshot.following_count) : null,
        capturedAt: snapshot ? Number(snapshot.captured_at) : null,
        snapshotCount: snapshotCounts.get(handle) ?? 0,
        groupId: handle,
        degree: 0,
        manual: isManual,
        private: isManual ? manualProfiles.get(handle) : false,
        flagged: flagged.has(handle),
        hasData,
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
    for (const handle of manualProfiles.keys()) {
      if (!archived.has(handle)) ensureNode(handle)
    }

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
    const history = getHistoryStats(allSnapshots, archived)
    const totalAnchors = anchors.length
    const now = Date.now()
    const adjacency = new Map()
    for (const { source, target } of directed.values()) {
      if (!adjacency.has(source)) adjacency.set(source, new Set())
      if (!adjacency.has(target)) adjacency.set(target, new Set())
      adjacency.get(source).add(target)
      adjacency.get(target).add(source)
    }
    const isCriticalBridge = (handle, anchorIds) => {
      if (anchorIds.length < 2) return false
      const [start, ...rest] = anchorIds
      const seen = new Set([start])
      const queue = [start]
      while (queue.length) {
        const current = queue.pop()
        for (const next of adjacency.get(current) ?? []) {
          if (next === handle || seen.has(next)) continue
          seen.add(next)
          queue.push(next)
        }
      }
      return rest.some((anchor) => !seen.has(anchor))
    }
    for (const node of connections) {
      const counts = groupCounts.get(node.id) ?? new Map()
      const anchorIds = [...counts.keys()]
      const entry = history.stats.get(node.id)
      const relevantScans = new Set()
      for (const anchor of anchorIds) {
        const account = history.accountSnapshots.get(anchor)
        if (!account) continue
        for (const key of account.snapshots) relevantScans.add(key)
      }
      let presentRelevant = 0
      if (entry) {
        for (const key of entry.scans) if (relevantScans.has(key)) presentRelevant += 1
      }
      const presence = relevantScans.size ? presentRelevant / relevantScans.size : 0
      const mutualContinuity = entry && entry.scans.size ? entry.mutualScans.size / entry.scans.size : 0
      const ageDays = entry?.firstSeen ? Math.max(0, now - entry.firstSeen) / DAY_MS : 0
      const recency = entry?.lastSeen ? Math.exp(-Math.max(0, now - entry.lastSeen) / (DAY_MS * 30)) : 0
      const anchorRelations = []
      for (const anchor of anchorIds) {
        const followsAnchor = directed.has(`${node.id}\u0000${anchor}`)
        const followedByAnchor = directed.has(`${anchor}\u0000${node.id}`)
        const mutual = followsAnchor && followedByAnchor
        const relation = entry?.perAccount.get(anchor)
        const accountScans = history.accountSnapshots.get(anchor)?.snapshots.size ?? 1
        const relationPresence = relation ? relation.scans.size / Math.max(1, accountScans) : 0
        const relationMutual = relation && relation.scans.size ? relation.mutualScans.size / relation.scans.size : 0
        const relationAge = relation?.firstSeen ? Math.max(0, now - relation.firstSeen) / DAY_MS : 0
        const score = Math.round(Math.min(100,
          (mutual ? 55 : (followsAnchor || followedByAnchor ? 25 : 0))
          + relationPresence * 15
          + Math.min(1, relationAge / 90) * 10
          + relationMutual * 20,
        ))
        anchorRelations.push({
          id: anchor,
          mutual,
          follows: followsAnchor,
          followedBy: followedByAnchor,
          score,
          firstSeen: relation?.firstSeen ?? null,
          lastSeen: relation?.lastSeen ?? null,
          mutualSince: relation?.mutualSince ?? null,
        })
      }
      anchorRelations.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
      const mutualAnchors = anchorRelations.filter((relation) => relation.mutual).length
      const bridgePairs = anchorIds.length > 1 ? (anchorIds.length * (anchorIds.length - 1)) / 2 : 0
      const critical = isCriticalBridge(node.id, anchorIds)
      const mutuality = Math.min(1, mutualAnchors / 3)
      const reach = Math.min(1, anchorIds.length / Math.max(1, Math.min(4, totalAnchors)))
      const bridges = Math.min(1, bridgePairs / Math.max(1, totalAnchors - 1))
      const longevity = Math.min(1, ageDays / 120) * 0.6 + presence * 0.4
      const score = Math.round(100 * Math.min(1,
        mutuality * 0.35
        + reach * 0.2
        + bridges * 0.15
        + longevity * 0.2
        + recency * 0.1
        + (critical ? 0.08 : 0),
      ))
      const tier = score >= 80 ? 'intimo' : score >= 60 ? 'proximo' : score >= 40 ? 'conhecido' : score >= 20 ? 'distante' : 'passageiro'
      node.closeness = {
        score,
        tier,
        components: {
          mutuality: Math.round(mutuality * 100),
          reach: Math.round(reach * 100),
          bridges: Math.round(bridges * 100),
          longevity: Math.round(longevity * 100),
          recency: Math.round(recency * 100),
        },
        mutualAnchors,
        anchorCount: anchorIds.length,
        bridgePairs,
        critical,
        firstSeen: entry?.firstSeen ?? null,
        lastSeen: entry?.lastSeen ?? null,
        mutualSince: entry?.mutualSince ?? null,
        scansPresent: presentRelevant,
        scansTotal: relevantScans.size,
        mutualContinuity: Math.round(mutualContinuity * 100),
        ageDays: Math.round(ageDays),
        anchors: anchorRelations,
      }
    }
    connections.sort((a, b) => {
      const monitorsA = groupCounts.get(a.id)?.size ?? 0
      const monitorsB = groupCounts.get(b.id)?.size ?? 0
      return monitorsB - monitorsA || (b.closeness?.score ?? 0) - (a.closeness?.score ?? 0) || b.degree - a.degree || a.id.localeCompare(b.id)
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
    graphCache = { fingerprint, value, cachedAt: Date.now() }
    return value
  }

  function loadNotesFor(handle) {
    const row = selectNotes.get(handle)
    if (!row) return { note: '', tags: [], updatedAt: null }
    const tags = parseJson(row.tags, [])
    return {
      note: typeof row.note === 'string' ? row.note : '',
      tags: Array.isArray(tags) ? tags.filter((tag) => typeof tag === 'string') : [],
      updatedAt: row.updated_at ? Number(row.updated_at) : null,
    }
  }

  function saveNotes(handleInput, data = {}) {
    const handle = normalizeHandle(handleInput)
    if (!handle) throw new Error('Digite um @ válido para salvar a nota.')
    const note = typeof data.note === 'string' ? data.note.slice(0, 4000) : ''
    const tags = Array.isArray(data.tags)
      ? [...new Set(data.tags.filter((tag) => typeof tag === 'string').map((tag) => tag.trim()).filter(Boolean))].slice(0, 12)
      : []
    upsertNotes.run(handle, note, JSON.stringify(tags), Date.now())
    return loadNotesFor(handle)
  }

  function getDossier(handleInput) {
    const handle = normalizeHandle(handleInput)
    if (!handle) return null
    const archived = new Set(loadArchived())
    const favorites = new Set(loadFavorites().filter((item) => !archived.has(item)))
    const allSnapshots = db.prepare('SELECT * FROM snapshots ORDER BY captured_at ASC').all()
    const activeSnapshots = allSnapshots.filter((row) => !archived.has(row.account_handle))
    const latest = new Map()
    for (const row of activeSnapshots) {
      const current = latest.get(row.account_handle)
      if (!current || Number(row.captured_at) > Number(current.captured_at)) latest.set(row.account_handle, row)
    }
    const history = getHistoryStats(allSnapshots, archived)
    const graph = getGraph()
    const node = graph.nodes.find((item) => item.id === handle)
    const entry = history.stats.get(handle)
    const now = Date.now()
    const isAnchor = Boolean(node && node.kind !== 'connection') || favorites.has(handle) || latest.has(handle)
    const anchorIds = [...new Set([...latest.keys(), ...favorites])].filter((anchor) => anchor !== handle && !archived.has(anchor))
    const relationships = []
    for (const anchor of anchorIds) {
      const latestRow = latest.get(anchor)
      let follows = false
      let followedBy = false
      if (latestRow) {
        const lists = snapshotListsCached(latestRow.snapshot_key)
        follows = lists.followers.includes(handle)
        followedBy = lists.following.includes(handle)
      }
      const mutual = follows && followedBy
      const relation = entry?.perAccount.get(anchor)
      const accountScans = history.accountSnapshots.get(anchor)?.snapshots.size ?? 1
      const relationPresence = relation ? relation.scans.size / Math.max(1, accountScans) : 0
      const relationMutual = relation && relation.scans.size ? relation.mutualScans.size / relation.scans.size : 0
      const relationAge = relation?.firstSeen ? Math.max(0, now - relation.firstSeen) / DAY_MS : 0
      const score = Math.round(Math.min(100,
        (mutual ? 55 : (follows || followedBy ? 25 : 0))
        + relationPresence * 15
        + Math.min(1, relationAge / 90) * 10
        + relationMutual * 20,
      ))
      relationships.push({
        id: anchor,
        mutual,
        follows,
        followedBy,
        score,
        firstSeen: relation?.firstSeen ?? null,
        lastSeen: relation?.lastSeen ?? null,
        mutualSince: relation?.mutualSince ?? null,
      })
    }
    relationships.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))

    const events = []
    const seenAccounts = new Set()
    const accounts = []
    for (const row of activeSnapshots) {
      if (seenAccounts.has(row.account_handle)) continue
      seenAccounts.add(row.account_handle)
      accounts.push(row.account_handle)
    }
    for (const account of accounts) {
      const rows = activeSnapshots
        .filter((row) => row.account_handle === account)
        .sort((a, b) => Number(a.captured_at) - Number(b.captured_at))
      let previous = 'none'
      let seen = false
      for (const row of rows) {
        const lists = snapshotListsCached(row.snapshot_key)
        const follows = lists.followers.includes(handle)
        const followedBy = lists.following.includes(handle)
        const partial = Boolean(row.truncated) || Boolean(row.limited_by_instagram)
        const at = Number(row.captured_at)
        if (!follows && !followedBy) {
          if (partial) continue
          if (previous !== 'none') {
            const type = previous === 'mutual' ? 'mutual-ended' : previous === 'follows' ? 'stopped-following' : 'lost-follower'
            events.push({ at, account, type, previous, state: 'none', partial: false })
          }
          previous = 'none'
          continue
        }
        const state = follows && followedBy ? 'mutual' : follows ? 'follows' : 'followedBy'
        if (!seen) {
          events.push({ at, account, type: 'first-seen', previous: 'none', state, partial })
          seen = true
        } else if (state !== previous) {
          const type = state === 'mutual'
            ? 'became-mutual'
            : previous === 'mutual'
              ? (state === 'follows' ? 'lost-follower' : 'stopped-following')
              : state === 'follows' ? 'started-following' : 'gained-follower'
          events.push({ at, account, type, previous, state, partial })
        }
        previous = state
      }
    }
    events.sort((a, b) => b.at - a.at)

    let closest = []
    if (isAnchor) {
      closest = graph.nodes
        .filter((item) => item.kind === 'connection' && item.closeness)
        .map((item) => {
          const relation = item.closeness.anchors.find((anchor) => anchor.id === handle)
          if (!relation) return null
          return {
            id: item.id,
            score: relation.score,
            overall: item.closeness.score,
            mutual: relation.mutual,
            firstSeen: relation.firstSeen,
            lastSeen: relation.lastSeen,
          }
        })
        .filter(Boolean)
        .sort((a, b) => b.score - a.score || b.overall - a.overall || a.id.localeCompare(b.id))
        .slice(0, 12)
    }

    const relevantScans = new Set()
    for (const relationship of relationships) {
      if (!relationship.mutual && !relationship.follows && !relationship.followedBy) continue
      const account = history.accountSnapshots.get(relationship.id)
      if (!account) continue
      for (const key of account.snapshots) relevantScans.add(key)
    }
    let presentRelevant = 0
    if (entry) {
      for (const key of entry.scans) if (relevantScans.has(key)) presentRelevant += 1
    }
    const summary = {
      firstSeen: entry?.firstSeen ?? null,
      lastSeen: entry?.lastSeen ?? null,
      mutualSince: entry?.mutualSince ?? null,
      scansPresent: presentRelevant,
      scansTotal: relevantScans.size,
      mutualScans: entry?.mutualScans.size ?? 0,
      accounts: entry?.accounts.size ?? 0,
      ageDays: entry?.firstSeen ? Math.round((now - entry.firstSeen) / DAY_MS) : 0,
      mutualContinuity: entry && entry.scans.size ? Math.round((entry.mutualScans.size / entry.scans.size) * 100) : 0,
    }

    return {
      handle,
      kind: node?.kind ?? (favorites.has(handle) ? 'favorite' : latest.has(handle) ? 'tracked' : 'connection'),
      isAnchor,
      tracked: Boolean(latest.has(handle) || node?.tracked),
      favorite: favorites.has(handle),
      manual: Boolean(node?.manual),
      private: Boolean(node?.private),
      flagged: Boolean(node?.flagged),
      hasData: Boolean(node?.hasData ?? latest.has(handle)),
      followersCount: node?.followersCount ?? null,
      followingCount: node?.followingCount ?? null,
      capturedAt: node?.capturedAt ?? null,
      snapshotCount: node?.snapshotCount ?? 0,
      closeness: node?.closeness ?? null,
      summary,
      relationships,
      events: events.slice(0, 60),
      closest,
      notes: loadNotesFor(handle),
    }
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
      deleteManualProfile.run(handle)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }

    invalidateCaches()
    return snapshot
  }

  function createBackup() {
    const accounts = db.prepare('SELECT handle, created_at FROM accounts ORDER BY created_at ASC').all()
      .map((row) => ({ handle: row.handle, createdAt: Number(row.created_at) }))
    const snapshots = db.prepare('SELECT * FROM snapshots ORDER BY captured_at ASC').all().map(rowToSnapshot)
    const lists = db.prepare('SELECT * FROM lists').all().map(rowToList)
    const notes = db.prepare('SELECT handle, note, tags, updated_at FROM notes ORDER BY handle ASC').all()
      .map((row) => ({ handle: row.handle, note: row.note, tags: parseJson(row.tags, []), updatedAt: Number(row.updated_at) }))
    const manualProfiles = selectManualProfiles.all()
      .map((row) => ({ handle: row.handle, private: Boolean(row.private), createdAt: Number(row.created_at) }))
    return {
      format: BACKUP_FORMAT,
      version: 1,
      exportedAt: new Date().toISOString(),
      accounts,
      snapshots,
      lists,
      favorites: loadFavorites(),
      flagged: loadFlagged(),
      archived: loadArchived(),
      notes,
      manualProfiles,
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

    const flaggedHandles = Array.isArray(backup.flagged)
      ? backup.flagged.flatMap((item) => {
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
      for (const handle of flaggedHandles) insertFlagged.run(handle, Date.now())
      if (Array.isArray(backup.notes)) {
        for (const entry of backup.notes) {
          if (!entry || typeof entry.handle !== 'string') continue
          const handle = normalizeHandle(entry.handle)
          if (!handle) continue
          const note = typeof entry.note === 'string' ? entry.note.slice(0, 4000) : ''
          const tags = Array.isArray(entry.tags)
            ? [...new Set(entry.tags.filter((tag) => typeof tag === 'string').map((tag) => tag.trim()).filter(Boolean))].slice(0, 12)
            : []
          upsertNotes.run(handle, note, JSON.stringify(tags), Number(entry.updatedAt) || Date.now())
        }
      }
      if (Array.isArray(backup.manualProfiles)) {
        for (const entry of backup.manualProfiles) {
          if (!entry || typeof entry.handle !== 'string') continue
          const handle = normalizeHandle(entry.handle)
          if (!handle) continue
          const createdAt = Number(entry.createdAt) || Date.now()
          if (!selectAccount.get(handle)) insertAccount.run(handle, createdAt)
          upsertManualProfile.run(handle, entry.private === false ? 0 : 1, createdAt)
        }
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }

    invalidateCaches()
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
      deleteManualProfile.run(handle)
      deleteFlagged.run(handle)
      db.exec('COMMIT')
      invalidateCaches()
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
    loadFlagged,
    flagProfile,
    unflagProfile,
    loadArchived,
    archiveProfile,
    unarchiveProfile,
    addManualProfile,
    getGraph,
    getDossier,
    saveNotes,
    saveSnapshot,
    createBackup,
    restoreBackup,
    removeAccount,
    close,
  }
}
