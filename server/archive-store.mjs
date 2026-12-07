import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { normalizeUsername } from './scan-core.mjs'
import { nextOccurrence, normalizeSweepInput } from './sweep-core.mjs'
import { ACTIVITY_TYPES, buildActivityFeed } from './activity-core.mjs'
import { buildComparison } from './compare-core.mjs'
import { detectCommunities } from './community-core.mjs'
import { computeRadarPresence, diffRadarState } from './radar-core.mjs'
import { eventKey, matchesRule, normalizeRuleInput } from './rules-core.mjs'
import { buildInsights } from './insights-core.mjs'
import { recommendCoverage } from './coverage-core.mjs'
import { DATA_DIR } from './paths.mjs'

export const DEFAULT_DB_FILE = path.join(DATA_DIR, 'argos.db')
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

function normalizeOfficialExportSourceFiles(value) {
  if (!Array.isArray(value) || value.length < 2 || value.length > 20) {
    throw new Error('A exportação oficial precisa dos arquivos de seguidores e seguindo.')
  }
  const names = value.map((name) => typeof name === 'string' ? name : '')
  const uniqueNames = new Set(names.map((name) => name.toLowerCase()))
  if (names.some((name) => !/^(followers|following)(?:_\d+)?\.json$/i.test(name)) || uniqueNames.size !== names.length) {
    throw new Error('A lista de arquivos da exportação oficial é inválida ou contém repetidos.')
  }
  for (const kind of ['followers', 'following']) {
    const indices = names.filter((name) => name.toLowerCase().startsWith(kind))
      .map((name) => name.match(/_(\d+)\.json$/i)?.[1] ?? null)
    if (!indices.length || (indices.includes(null) && indices.length > 1)) {
      throw new Error(`A exportação oficial está sem arquivos válidos de ${kind}.`)
    }
    if (!indices.includes(null)) {
      const sorted = indices.map(Number).sort((a, b) => a - b)
      if (sorted[0] !== 1 || sorted.some((index, position) => index !== position + 1)) {
        throw new Error(`As partes de ${kind} estão incompletas ou repetidas.`)
      }
    }
  }
  return names.map((name) => name.toLowerCase()).sort()
}

function toSet(value) {
  return new Set(Array.isArray(value) ? value : [])
}

function makeSnapshotKey(handle, capturedAt, followers, following) {
  const content = JSON.stringify([handle, capturedAt, followers, following])
  return crypto.createHash('sha256').update(content).digest('hex')
}

function makeOfficialImportSnapshotKey(importKey) {
  return crypto.createHash('sha256').update(JSON.stringify(['official-import-snapshot-v1', importKey])).digest('hex')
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
      level TEXT NOT NULL DEFAULT 'attention',
      reason TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER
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
    CREATE TABLE IF NOT EXISTS sweeps (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      recurrence TEXT NOT NULL DEFAULT 'once',
      weekdays TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      next_run_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS sweep_items (
      id TEXT PRIMARY KEY,
      sweep_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      handle TEXT NOT NULL,
      time TEXT NOT NULL,
      limit_value INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sweep_items_sweep ON sweep_items (sweep_id, position);
    CREATE TABLE IF NOT EXISTS sweep_runs (
      id TEXT PRIMARY KEY,
      sweep_id TEXT NOT NULL,
      sweep_name TEXT NOT NULL,
      status TEXT NOT NULL,
      trigger TEXT NOT NULL,
      scheduled_for INTEGER,
      started_at INTEGER NOT NULL,
      finished_at INTEGER,
      cancel_requested INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      summary TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_sweep_runs_sweep ON sweep_runs (sweep_id, started_at DESC);
    CREATE TABLE IF NOT EXISTS sweep_run_items (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      item_id TEXT,
      handle TEXT NOT NULL,
      time TEXT NOT NULL,
      limit_value INTEGER NOT NULL,
      scheduled_at INTEGER,
      status TEXT NOT NULL DEFAULT 'pending',
      started_at INTEGER,
      finished_at INTEGER,
      error TEXT,
      summary TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_sweep_run_items_run ON sweep_run_items (run_id, scheduled_at ASC);
    CREATE TABLE IF NOT EXISTS webhooks (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      events TEXT NOT NULL DEFAULT '["started","error","finished"]',
      created_at INTEGER NOT NULL,
      last_delivery_at INTEGER,
      last_status INTEGER,
      last_error TEXT
    );
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS radar_handles (
      handle TEXT PRIMARY KEY,
      note TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      state TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS radar_events (
      id TEXT PRIMARY KEY,
      handle TEXT NOT NULL,
      account TEXT NOT NULL,
      type TEXT NOT NULL,
      from_relation TEXT,
      to_relation TEXT,
      at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_radar_events_at ON radar_events (at DESC);
    CREATE TABLE IF NOT EXISTS account_identities (
      user_id TEXT PRIMARY KEY,
      handle TEXT NOT NULL UNIQUE,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS username_changes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      from_handle TEXT NOT NULL,
      to_handle TEXT NOT NULL,
      detected_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_username_changes_at ON username_changes (detected_at DESC);
    CREATE TABLE IF NOT EXISTS rules (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      trigger TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT '{}',
      action TEXT NOT NULL,
      action_config TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      last_triggered_at INTEGER,
      trigger_count INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS rule_runs (
      id TEXT PRIMARY KEY,
      rule_id TEXT NOT NULL,
      rule_name TEXT NOT NULL,
      event_key TEXT NOT NULL,
      event_type TEXT NOT NULL,
      handle TEXT,
      account TEXT,
      at INTEGER NOT NULL,
      status TEXT NOT NULL,
      message TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_rule_runs_unique ON rule_runs (rule_id, event_key);
    CREATE INDEX IF NOT EXISTS idx_rule_runs_at ON rule_runs (created_at DESC);
    CREATE TABLE IF NOT EXISTS cases (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      color TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS case_items (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      handle TEXT,
      title TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_case_items_case ON case_items (case_id, created_at ASC);
  `)

  const flaggedColumns = db.prepare('PRAGMA table_info(flagged_profiles)').all().map((column) => column.name)
  if (!flaggedColumns.includes('level')) db.exec("ALTER TABLE flagged_profiles ADD COLUMN level TEXT NOT NULL DEFAULT 'attention'")
  if (!flaggedColumns.includes('reason')) db.exec('ALTER TABLE flagged_profiles ADD COLUMN reason TEXT')
  if (!flaggedColumns.includes('updated_at')) db.exec('ALTER TABLE flagged_profiles ADD COLUMN updated_at INTEGER')
  db.exec('UPDATE flagged_profiles SET updated_at = created_at WHERE updated_at IS NULL')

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
  const selectSnapshotByKey = db.prepare('SELECT * FROM snapshots WHERE snapshot_key = ?')
  const selectFavorites = db.prepare('SELECT handle FROM favorites ORDER BY handle ASC')
  const insertFavorite = db.prepare('INSERT INTO favorites (handle, created_at) VALUES (?, ?) ON CONFLICT(handle) DO NOTHING')
  const deleteFavorite = db.prepare('DELETE FROM favorites WHERE handle = ?')
  const selectFlagged = db.prepare('SELECT handle, level, reason, created_at, updated_at FROM flagged_profiles ORDER BY updated_at DESC, handle ASC')
  const selectAlert = db.prepare('SELECT handle, level, reason, created_at, updated_at FROM flagged_profiles WHERE handle = ?')
  const insertFlagged = db.prepare(`
    INSERT INTO flagged_profiles (handle, level, reason, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(handle) DO UPDATE SET level = excluded.level, reason = excluded.reason, updated_at = excluded.updated_at
  `)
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
  const selectSweeps = db.prepare('SELECT * FROM sweeps ORDER BY created_at ASC')
  const selectSweep = db.prepare('SELECT * FROM sweeps WHERE id = ?')
  const insertSweep = db.prepare(`
    INSERT INTO sweeps (id, name, enabled, recurrence, weekdays, created_at, updated_at, next_run_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const updateSweepRow = db.prepare(`
    UPDATE sweeps SET name = ?, enabled = ?, recurrence = ?, weekdays = ?, updated_at = ?, next_run_at = ? WHERE id = ?
  `)
  const updateSweepSchedule = db.prepare('UPDATE sweeps SET next_run_at = ?, updated_at = ? WHERE id = ?')
  const deleteSweepRow = db.prepare('DELETE FROM sweeps WHERE id = ?')
  const deleteSweepItems = db.prepare('DELETE FROM sweep_items WHERE sweep_id = ?')
  const selectSweepItems = db.prepare('SELECT * FROM sweep_items WHERE sweep_id = ? ORDER BY position ASC, time ASC')
  const insertSweepItem = db.prepare(`
    INSERT INTO sweep_items (id, sweep_id, position, handle, time, limit_value, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
  const selectDueSweeps = db.prepare('SELECT * FROM sweeps WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at ASC')
  const selectSweepRuns = db.prepare('SELECT * FROM sweep_runs ORDER BY started_at DESC LIMIT ?')
  const selectSweepRunsBySweep = db.prepare('SELECT * FROM sweep_runs WHERE sweep_id = ? ORDER BY started_at DESC LIMIT 1')
  const selectSweepRun = db.prepare('SELECT * FROM sweep_runs WHERE id = ?')
  const insertSweepRun = db.prepare(`
    INSERT INTO sweep_runs (id, sweep_id, sweep_name, status, trigger, scheduled_for, started_at, finished_at, cancel_requested, error, summary)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const updateSweepRunRow = db.prepare(`
    UPDATE sweep_runs SET status = ?, finished_at = ?, cancel_requested = ?, error = ?, summary = ? WHERE id = ?
  `)
  const selectSweepRunItems = db.prepare('SELECT * FROM sweep_run_items WHERE run_id = ? ORDER BY scheduled_at ASC, rowid ASC')
  const insertSweepRunItem = db.prepare(`
    INSERT INTO sweep_run_items (id, run_id, item_id, handle, time, limit_value, scheduled_at, status, started_at, finished_at, error, summary)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const updateSweepRunItemRow = db.prepare(`
    UPDATE sweep_run_items SET status = ?, started_at = ?, finished_at = ?, error = ?, summary = ? WHERE id = ?
  `)
  const selectWebhooks = db.prepare('SELECT * FROM webhooks ORDER BY created_at ASC')
  const selectWebhook = db.prepare('SELECT * FROM webhooks WHERE id = ?')
  const insertWebhook = db.prepare(`
    INSERT INTO webhooks (id, name, url, enabled, events, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `)
  const updateWebhookRow = db.prepare('UPDATE webhooks SET name = ?, url = ?, enabled = ?, events = ? WHERE id = ?')
  const deleteWebhookRow = db.prepare('DELETE FROM webhooks WHERE id = ?')
  const updateWebhookDelivery = db.prepare('UPDATE webhooks SET last_delivery_at = ?, last_status = ?, last_error = ? WHERE id = ?')
  const selectLatestSnapshot = db.prepare('SELECT * FROM snapshots WHERE account_handle = ? ORDER BY captured_at DESC LIMIT 1')
  const selectLatestCompleteSnapshot = db.prepare('SELECT * FROM snapshots WHERE account_handle = ? AND truncated = 0 AND limited_by_instagram = 0 ORDER BY captured_at DESC LIMIT 1')
  const selectMeta = db.prepare('SELECT value FROM meta WHERE key = ?')
  const upsertMeta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
  const selectRadarHandles = db.prepare('SELECT * FROM radar_handles ORDER BY created_at ASC')
  const selectRadarHandle = db.prepare('SELECT * FROM radar_handles WHERE handle = ?')
  const insertRadarHandle = db.prepare(`
    INSERT INTO radar_handles (handle, note, enabled, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(handle) DO UPDATE SET note = excluded.note, updated_at = excluded.updated_at
  `)
  const updateRadarHandleRow = db.prepare('UPDATE radar_handles SET note = ?, enabled = ?, updated_at = ? WHERE handle = ?')
  const updateRadarState = db.prepare('UPDATE radar_handles SET state = ?, updated_at = ? WHERE handle = ?')
  const deleteRadarHandleRow = db.prepare('DELETE FROM radar_handles WHERE handle = ?')
  const insertRadarEvent = db.prepare(`
    INSERT INTO radar_events (id, handle, account, type, from_relation, to_relation, at) VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
  const selectRadarEvents = db.prepare('SELECT * FROM radar_events ORDER BY at DESC LIMIT ?')
  const selectLastRadarEvent = db.prepare('SELECT MAX(at) AS at FROM radar_events WHERE handle = ?')
  const selectIdentityByUser = db.prepare('SELECT * FROM account_identities WHERE user_id = ?')
  const selectIdentityByHandle = db.prepare('SELECT * FROM account_identities WHERE handle = ?')
  const insertIdentity = db.prepare('INSERT INTO account_identities (user_id, handle, updated_at) VALUES (?, ?, ?)')
  const updateIdentityHandle = db.prepare('UPDATE account_identities SET handle = ?, updated_at = ? WHERE user_id = ?')
  const touchIdentity = db.prepare('UPDATE account_identities SET updated_at = ? WHERE user_id = ?')
  const deleteIdentityByHandle = db.prepare('DELETE FROM account_identities WHERE handle = ?')
  const insertUsernameChange = db.prepare(`
    INSERT INTO username_changes (id, user_id, from_handle, to_handle, detected_at) VALUES (?, ?, ?, ?, ?)
  `)
  const selectUsernameChanges = db.prepare('SELECT * FROM username_changes ORDER BY detected_at DESC LIMIT ?')
  const selectUsernameChangesByUser = db.prepare('SELECT * FROM username_changes WHERE user_id = ? ORDER BY detected_at ASC')
  const selectRules = db.prepare('SELECT * FROM rules ORDER BY created_at ASC')
  const selectRule = db.prepare('SELECT * FROM rules WHERE id = ?')
  const insertRule = db.prepare(`
    INSERT INTO rules (id, name, enabled, trigger, scope, action, action_config, created_at, updated_at, last_triggered_at, trigger_count)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const updateRuleRow = db.prepare(`
    UPDATE rules SET name = ?, enabled = ?, trigger = ?, scope = ?, action = ?, action_config = ?, updated_at = ? WHERE id = ?
  `)
  const deleteRuleRow = db.prepare('DELETE FROM rules WHERE id = ?')
  const deleteRuleRuns = db.prepare('DELETE FROM rule_runs WHERE rule_id = ?')
  const touchRuleTrigger = db.prepare('UPDATE rules SET last_triggered_at = ?, trigger_count = trigger_count + 1 WHERE id = ?')
  const selectRuleRunKey = db.prepare('SELECT id FROM rule_runs WHERE rule_id = ? AND event_key = ?')
  const insertRuleRun = db.prepare(`
    INSERT INTO rule_runs (id, rule_id, rule_name, event_key, event_type, handle, account, at, status, message, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const selectRuleRuns = db.prepare('SELECT * FROM rule_runs ORDER BY created_at DESC LIMIT ?')
  const selectCases = db.prepare('SELECT * FROM cases ORDER BY updated_at DESC, created_at DESC')
  const selectCase = db.prepare('SELECT * FROM cases WHERE id = ?')
  const insertCase = db.prepare('INSERT INTO cases (id, name, description, status, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
  const updateCaseRow = db.prepare('UPDATE cases SET name = ?, description = ?, status = ?, color = ?, updated_at = ? WHERE id = ?')
  const deleteCaseRow = db.prepare('DELETE FROM cases WHERE id = ?')
  const deleteCaseItems = db.prepare('DELETE FROM case_items WHERE case_id = ?')
  const selectCaseItems = db.prepare('SELECT * FROM case_items WHERE case_id = ? ORDER BY created_at ASC')
  const insertCaseItem = db.prepare('INSERT INTO case_items (id, case_id, kind, handle, title, body, at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  const deleteCaseItemRow = db.prepare('DELETE FROM case_items WHERE id = ? AND case_id = ?')
  const edgeCache = new Map()
  let graphCache = null
  let historyCache = null
  let activityCache = null
  const MAX_GRAPH_CONNECTIONS = 320
  const DAY_MS = 24 * 60 * 60 * 1000

  function invalidateCaches() {
    graphCache = null
    historyCache = null
    activityCache = null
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

  function rowToAlert(row) {
    return {
      handle: row.handle,
      level: row.level === 'danger' ? 'danger' : 'attention',
      reason: row.reason ?? '',
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at ?? row.created_at),
    }
  }

  function enrichAlert(row) {
    const snapshot = selectLatestSnapshot.get(row.handle)
    return {
      ...rowToAlert(row),
      followersCount: snapshot ? Number(snapshot.followers_count) : null,
      followingCount: snapshot ? Number(snapshot.following_count) : null,
      capturedAt: snapshot ? Number(snapshot.captured_at) : null,
      notes: loadNotesFor(row.handle),
    }
  }

  function loadFlagged() {
    return selectFlagged.all().map((row) => row.handle)
  }

  function loadAlerts() {
    return selectFlagged.all().map(enrichAlert)
  }

  function flagProfile(handleInput, options = {}) {
    const handle = normalizeHandle(handleInput)
    if (!handle) throw new Error('Digite um @ válido para sinalizar.')
    const level = options.level === 'danger' ? 'danger' : 'attention'
    const reason = typeof options.reason === 'string' ? options.reason.trim().slice(0, 500) : ''
    const now = Date.now()
    insertFlagged.run(handle, level, reason, now, now)
    invalidateCaches()
    return loadFlagged()
  }

  function saveAlert(handleInput, options = {}) {
    flagProfile(handleInput, options)
    const handle = normalizeHandle(handleInput)
    const row = selectAlert.get(handle)
    return row ? enrichAlert(row) : null
  }

  function unflagProfile(handleInput) {
    const handle = normalizeHandle(handleInput)
    if (handle) deleteFlagged.run(handle)
    invalidateCaches()
    return loadFlagged()
  }

  function removeAlert(handleInput) {
    return unflagProfile(handleInput)
  }

  function radarAccounts() {
    const archived = new Set(loadArchived())
    const rows = db.prepare('SELECT * FROM snapshots WHERE truncated = 0 AND limited_by_instagram = 0 ORDER BY captured_at DESC').all()
    const seen = new Set()
    const accounts = []
    for (const row of rows) {
      if (archived.has(row.account_handle) || seen.has(row.account_handle)) continue
      seen.add(row.account_handle)
      accounts.push({ handle: row.account_handle, lists: snapshotListsCached(row.snapshot_key) })
    }
    return accounts
  }

  function radarPresence(handles) {
    return computeRadarPresence(handles, radarAccounts())
  }

  function rowToRadarHandle(row, presence) {
    return {
      handle: row.handle,
      note: row.note ?? '',
      enabled: Boolean(row.enabled),
      current: presence?.get(row.handle) ?? [],
      state: parseJson(row.state, []),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      lastChangeAt: selectLastRadarEvent.get(row.handle)?.at ? Number(selectLastRadarEvent.get(row.handle).at) : null,
    }
  }

  function loadRadar() {
    const rows = selectRadarHandles.all()
    const presence = radarPresence(rows.map((row) => row.handle))
    return rows.map((row) => rowToRadarHandle(row, presence))
  }

  function addRadarHandle(handleInput, note = '') {
    const handle = normalizeHandle(handleInput)
    if (!handle) throw new Error('Digite um @ válido para o radar.')
    const now = Date.now()
    const text = typeof note === 'string' ? note.trim().slice(0, 500) : ''
    insertRadarHandle.run(handle, text, 1, '[]', now, now)
    const presence = radarPresence([handle]).get(handle) ?? []
    updateRadarState.run(JSON.stringify(presence), now, handle)
    return loadRadar().find((item) => item.handle === handle) ?? null
  }

  function updateRadarHandle(handleInput, input = {}) {
    const handle = normalizeHandle(handleInput)
    if (!handle) throw new Error('Digite um @ válido para o radar.')
    const row = selectRadarHandle.get(handle)
    if (!row) throw new Error('Handle não está no radar.')
    const enabled = input.enabled === false ? 0 : 1
    const note = typeof input.note === 'string' ? input.note.trim().slice(0, 500) : row.note ?? ''
    const now = Date.now()
    if (enabled && !row.enabled) {
      const presence = radarPresence([handle]).get(handle) ?? []
      updateRadarState.run(JSON.stringify(presence), now, handle)
    }
    updateRadarHandleRow.run(note, enabled, now, handle)
    return loadRadar().find((item) => item.handle === handle) ?? null
  }

  function deleteRadarHandle(handleInput) {
    const handle = normalizeHandle(handleInput)
    if (!handle) return false
    db.prepare('DELETE FROM radar_events WHERE handle = ?').run(handle)
    const result = deleteRadarHandleRow.run(handle)
    return Number(result.changes) > 0
  }

  function refreshRadar() {
    const rows = selectRadarHandles.all().filter((row) => Boolean(row.enabled))
    if (rows.length === 0) return { changes: [], at: Date.now() }
    const presence = radarPresence(rows.map((row) => row.handle))
    const at = Date.now()
    const changes = []
    for (const row of rows) {
      const current = presence.get(row.handle) ?? []
      const previous = parseJson(row.state, [])
      if (JSON.stringify(previous) === JSON.stringify(current)) continue
      const diff = diffRadarState(previous, current)
      for (const change of diff) {
        insertRadarEvent.run(crypto.randomUUID(), row.handle, change.account, change.type, change.from, change.to, at)
        changes.push({ handle: row.handle, ...change })
      }
      updateRadarState.run(JSON.stringify(current), at, row.handle)
    }
    return { changes, at }
  }

  function loadRadarEvents(limit = 60) {
    return selectRadarEvents.all(Math.max(1, Math.min(300, Number(limit) || 60))).map((row) => ({
      id: row.id,
      handle: row.handle,
      account: row.account,
      type: row.type,
      from: row.from_relation,
      to: row.to_relation,
      at: Number(row.at),
    }))
  }

  function recordIdentity(handleInput, userIdInput) {
    const handle = normalizeHandle(handleInput)
    const userId = typeof userIdInput === 'string' || typeof userIdInput === 'number' ? String(userIdInput).trim() : ''
    if (!handle || !userId) return null
    const now = Date.now()
    const existing = selectIdentityByUser.get(userId)
    if (!existing) {
      const byHandle = selectIdentityByHandle.get(handle)
      if (byHandle && byHandle.user_id !== userId) deleteIdentityByHandle.run(handle)
      insertIdentity.run(userId, handle, now)
      return null
    }
    if (existing.handle === handle) {
      touchIdentity.run(now, userId)
      return null
    }
    const byHandle = selectIdentityByHandle.get(handle)
    if (byHandle && byHandle.user_id !== userId) deleteIdentityByHandle.run(handle)
    insertUsernameChange.run(crypto.randomUUID(), userId, existing.handle, handle, now)
    updateIdentityHandle.run(handle, now, userId)
    return { userId, from: existing.handle, to: handle, detectedAt: now }
  }

  function getIdentity(handleInput) {
    const handle = normalizeHandle(handleInput)
    if (!handle) return null
    const row = selectIdentityByHandle.get(handle)
    if (!row) return null
    const changes = selectUsernameChangesByUser.all(row.user_id).map((change) => ({
      from: change.from_handle,
      to: change.to_handle,
      at: Number(change.detected_at),
    }))
    const formerHandles = [...new Set(changes.map((change) => change.from).filter((item) => item !== row.handle))]
    return { userId: row.user_id, handle: row.handle, formerHandles, changes }
  }

  function loadIdentityChanges(limit = 50, since = 0) {
    return selectUsernameChanges.all(Math.max(1, Math.min(300, Number(limit) || 50)))
      .filter((row) => !since || Number(row.detected_at) >= since)
      .map((row) => ({
        id: row.id,
        userId: row.user_id,
        from: row.from_handle,
        to: row.to_handle,
        detectedAt: Number(row.detected_at),
      }))
  }

  function search(query, limit = 20) {
    const value = String(query ?? '').trim().toLowerCase().replace(/^@+/, '')
    if (!value) return { profiles: [], notes: [], alerts: [], radar: [] }
    const max = Math.max(1, Math.min(50, Number(limit) || 20))
    const favorites = new Set(loadFavorites())
    const alerts = new Map(selectFlagged.all().map((row) => [row.handle, row]))
    const accounts = db.prepare('SELECT handle FROM accounts ORDER BY handle ASC').all()
    const profiles = accounts
      .filter((row) => row.handle.includes(value))
      .sort((a, b) => Number(b.handle.startsWith(value)) - Number(a.handle.startsWith(value)) || a.handle.localeCompare(b.handle))
      .slice(0, max)
      .map((row) => {
        const snapshot = selectLatestSnapshot.get(row.handle)
        const alert = alerts.get(row.handle)
        return {
          handle: row.handle,
          favorite: favorites.has(row.handle),
          alertLevel: alert ? (alert.level === 'danger' ? 'danger' : 'attention') : null,
          followersCount: snapshot ? Number(snapshot.followers_count) : null,
          followingCount: snapshot ? Number(snapshot.following_count) : null,
          capturedAt: snapshot ? Number(snapshot.captured_at) : null,
        }
      })
    const notes = db.prepare('SELECT handle, note, tags FROM notes ORDER BY updated_at DESC').all()
      .filter((row) => row.handle.includes(value) || String(row.note ?? '').toLowerCase().includes(value) || String(row.tags ?? '').toLowerCase().includes(value))
      .slice(0, max)
      .map((row) => ({ handle: row.handle, note: row.note, tags: parseJson(row.tags, []) }))
    const alertResults = [...alerts.values()]
      .filter((row) => row.handle.includes(value) || String(row.reason ?? '').toLowerCase().includes(value))
      .slice(0, max)
      .map((row) => ({ handle: row.handle, level: row.level === 'danger' ? 'danger' : 'attention', reason: row.reason ?? '' }))
    const radar = selectRadarHandles.all()
      .filter((row) => row.handle.includes(value) || String(row.note ?? '').toLowerCase().includes(value))
      .slice(0, max)
      .map((row) => ({ handle: row.handle, note: row.note ?? '', enabled: Boolean(row.enabled) }))
    return { profiles, notes, alerts: alertResults, radar }
  }

  function rowToRule(row) {
    return {
      id: row.id,
      name: row.name,
      enabled: Boolean(row.enabled),
      trigger: row.trigger,
      scope: parseJson(row.scope, {}),
      action: row.action,
      actionConfig: parseJson(row.action_config, {}),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      lastTriggeredAt: row.last_triggered_at === null ? null : Number(row.last_triggered_at),
      triggerCount: Number(row.trigger_count),
    }
  }

  function loadRules() {
    return selectRules.all().map(rowToRule)
  }

  function loadRule(id) {
    const row = selectRule.get(id)
    return row ? rowToRule(row) : null
  }

  function saveRule(id, input) {
    const normalized = normalizeRuleInput(input)
    const now = Date.now()
    const ruleId = typeof id === 'string' && id ? id : crypto.randomUUID()
    const existing = selectRule.get(ruleId)
    if (existing) {
      updateRuleRow.run(
        normalized.name,
        normalized.enabled ? 1 : 0,
        normalized.trigger,
        JSON.stringify(normalized.scope),
        normalized.action,
        JSON.stringify(normalized.actionConfig),
        now,
        ruleId,
      )
    } else {
      insertRule.run(
        ruleId,
        normalized.name,
        normalized.enabled ? 1 : 0,
        normalized.trigger,
        JSON.stringify(normalized.scope),
        normalized.action,
        JSON.stringify(normalized.actionConfig),
        now,
        now,
        null,
        0,
      )
    }
    return loadRule(ruleId)
  }

  function deleteRule(id) {
    const ruleId = typeof id === 'string' ? id : ''
    if (!ruleId) return false
    deleteRuleRuns.run(ruleId)
    const result = deleteRuleRow.run(ruleId)
    return Number(result.changes) > 0
  }

  function setRuleEnabled(id, enabled) {
    const rule = loadRule(id)
    if (!rule) throw new Error('Regra não encontrada.')
    return saveRule(id, { ...rule, enabled })
  }

  function hasRuleRun(ruleId, key) {
    return Boolean(selectRuleRunKey.get(ruleId, key))
  }

  function recordRuleRun({ rule, event, status = 'ok', message = '' }) {
    const key = eventKey(event)
    if (hasRuleRun(rule.id, key)) return null
    const id = crypto.randomUUID()
    const now = Date.now()
    insertRuleRun.run(
      id,
      rule.id,
      rule.name,
      key,
      event.type,
      event.handle ?? null,
      event.account ?? null,
      Number(event.at) || now,
      status,
      message || null,
      now,
    )
    touchRuleTrigger.run(now, rule.id)
    return { id, ruleId: rule.id, ruleName: rule.name, eventKey: key, status, message, at: Number(event.at) || now }
  }

  function loadRuleRuns(limit = 80) {
    return selectRuleRuns.all(Math.max(1, Math.min(300, Number(limit) || 80))).map((row) => ({
      id: row.id,
      ruleId: row.rule_id,
      ruleName: row.rule_name,
      eventType: row.event_type,
      handle: row.handle,
      account: row.account,
      at: Number(row.at),
      status: row.status,
      message: row.message ?? '',
      createdAt: Number(row.created_at),
    }))
  }

  function buildSnapshotEvents(handleInput, snapshotKey) {    const handle = normalizeHandle(handleInput)
    if (!handle) return []
    const rows = db.prepare('SELECT * FROM snapshots WHERE account_handle = ? ORDER BY captured_at ASC').all(handle)
    const index = rows.findIndex((row) => row.snapshot_key === snapshotKey)
    if (index <= 0) return []
    const current = rows[index]
    const previous = rows[index - 1]
    if (current.truncated || current.limited_by_instagram || previous.truncated || previous.limited_by_instagram) return []
    const previousLists = snapshotListsCached(previous.snapshot_key)
    const currentLists = snapshotListsCached(current.snapshot_key)
    const beforeFollowers = toSet(previousLists.followers)
    const beforeFollowing = toSet(previousLists.following)
    const afterFollowers = toSet(currentLists.followers)
    const afterFollowing = toSet(currentLists.following)
    const handles = new Set([...beforeFollowers, ...beforeFollowing, ...afterFollowers, ...afterFollowing])
    const events = []
    const at = Number(current.captured_at)
    const push = (type, target, extra = {}) => events.push({ type, handle: target, account: handle, at, ...extra })
    for (const target of handles) {
      const wasFollower = beforeFollowers.has(target)
      const wasFollowing = beforeFollowing.has(target)
      const isFollower = afterFollowers.has(target)
      const isFollowing = afterFollowing.has(target)
      const wasMutual = wasFollower && wasFollowing
      const isMutual = isFollower && isFollowing
      if (!wasMutual && isMutual) {
        push('became-mutual', target)
        continue
      }
      if (wasMutual && !isMutual) {
        push('lost-mutual', target)
        continue
      }
      if (!wasFollower && isFollower) push('new-follower', target)
      if (wasFollower && !isFollower) push('lost-follower', target)
      if (!wasFollowing && isFollowing) push('new-following', target)
      if (wasFollowing && !isFollowing) push('stopped-following', target)
    }
    const lostCount = [...beforeFollowers].filter((item) => !afterFollowers.has(item)).length
    const gainedCount = [...afterFollowers].filter((item) => !beforeFollowers.has(item)).length
    if (lostCount > 0) events.push({ type: 'follower-drop', handle, account: handle, at, count: lostCount })
    if (gainedCount > 0) events.push({ type: 'follower-gain', handle, account: handle, at, count: gainedCount })
    return events
  }

  function getRecentRuleEvents(limit = 300) {
    const events = []
    const accounts = db.prepare('SELECT DISTINCT account_handle FROM snapshots').all()
    for (const account of accounts) {
      const latest = selectLatestSnapshot.get(account.account_handle)
      if (!latest) continue
      events.push(...buildSnapshotEvents(account.account_handle, latest.snapshot_key))
    }
    for (const row of selectRadarEvents.all(100)) {
      events.push({
        type: row.type === 'appeared' ? 'radar-appeared' : row.type === 'disappeared' ? 'radar-disappeared' : 'radar-relation',
        handle: row.handle,
        account: row.account,
        at: Number(row.at),
        from: row.from_relation,
        to: row.to_relation,
      })
    }
    for (const change of loadIdentityChanges(100)) {
      events.push({ type: 'identity-change', handle: change.to, account: change.to, at: change.detectedAt, from: change.from, to: change.to })
    }
    return events.sort((a, b) => b.at - a.at).slice(0, Math.max(1, Math.min(1000, Number(limit) || 300)))
  }

  function previewRule(input) {
    const rule = { ...normalizeRuleInput(input), enabled: true, id: 'preview' }
    const alerts = new Set(loadAlerts().map((alert) => alert.handle))
    const events = getRecentRuleEvents(300)
      .map((event) => ({ ...event, alerted: Boolean(alerts.has(event.account) || alerts.has(event.handle)) }))
      .filter((event) => matchesRule(rule, event))
    return { total: events.length, matches: events.slice(0, 10) }
  }

  function rowToCase(row, itemCount = 0) {
    return {
      id: row.id,
      name: row.name,
      description: row.description ?? '',
      status: row.status === 'archived' ? 'archived' : 'open',
      color: row.color ?? '',
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      itemCount,
    }
  }

  function loadCases() {
    return selectCases.all().map((row) => rowToCase(row, Number(db.prepare('SELECT COUNT(*) AS n FROM case_items WHERE case_id = ?').get(row.id).n)))
  }

  function saveCase(id, input = {}) {
    const name = typeof input.name === 'string' ? input.name.trim().slice(0, 80) : ''
    if (!name) throw new Error('Dê um nome para o caso.')
    const description = typeof input.description === 'string' ? input.description.trim().slice(0, 4000) : ''
    const status = input.status === 'archived' ? 'archived' : 'open'
    const color = typeof input.color === 'string' ? input.color.slice(0, 20) : ''
    const now = Date.now()
    const caseId = typeof id === 'string' && id ? id : crypto.randomUUID()
    if (selectCase.get(caseId)) updateCaseRow.run(name, description, status, color, now, caseId)
    else insertCase.run(caseId, name, description, status, color, now, now)
    return rowToCase(selectCase.get(caseId), Number(db.prepare('SELECT COUNT(*) AS n FROM case_items WHERE case_id = ?').get(caseId).n))
  }

  function deleteCase(id) {
    const caseId = typeof id === 'string' ? id : ''
    if (!caseId) return false
    deleteCaseItems.run(caseId)
    const result = deleteCaseRow.run(caseId)
    return Number(result.changes) > 0
  }

  function addCaseItem(caseId, input = {}) {
    if (!selectCase.get(caseId)) throw new Error('Caso não encontrado.')
    const kind = ['profile', 'radar', 'alert', 'note'].includes(input.kind) ? input.kind : ''
    if (!kind) throw new Error('Tipo de item inválido.')
    const handle = kind === 'note' ? null : normalizeHandle(input.handle)
    if (kind !== 'note' && !handle) throw new Error('Informe um @ válido.')
    const title = typeof input.title === 'string' ? input.title.trim().slice(0, 200) : ''
    const body = typeof input.body === 'string' ? input.body.trim().slice(0, 4000) : ''
    if (kind === 'note' && !body) throw new Error('Escreva a nota.')
    const at = Number(input.at) || null
    const id = crypto.randomUUID()
    insertCaseItem.run(id, caseId, kind, handle, title, body, at, Date.now())
    db.prepare('UPDATE cases SET updated_at = ? WHERE id = ?').run(Date.now(), caseId)
    return id
  }

  function removeCaseItem(caseId, itemId) {
    const result = deleteCaseItemRow.run(itemId, caseId)
    if (Number(result.changes) > 0) db.prepare('UPDATE cases SET updated_at = ? WHERE id = ?').run(Date.now(), caseId)
    return Number(result.changes) > 0
  }

  function loadCase(id) {    const row = selectCase.get(id)
    if (!row) return null
    const items = selectCaseItems.all(id).map((item) => {
      const base = {
        id: item.id,
        kind: item.kind,
        handle: item.handle,
        title: item.title ?? '',
        body: item.body ?? '',
        at: item.at === null ? null : Number(item.at),
        createdAt: Number(item.created_at),
      }
      if (item.kind === 'profile' && item.handle) {
        const snapshot = selectLatestSnapshot.get(item.handle)
        const alert = selectAlert.get(item.handle)
        return {
          ...base,
          followersCount: snapshot ? Number(snapshot.followers_count) : null,
          followingCount: snapshot ? Number(snapshot.following_count) : null,
          capturedAt: snapshot ? Number(snapshot.captured_at) : null,
          alertLevel: alert ? (alert.level === 'danger' ? 'danger' : 'attention') : null,
        }
      }
      if (item.kind === 'alert' && item.handle) {
        const alert = selectAlert.get(item.handle)
        return { ...base, level: alert?.level === 'danger' ? 'danger' : 'attention', reason: alert?.reason ?? '' }
      }
      return base
    })
    const profileAccounts = new Set(items.filter((item) => item.kind === 'profile' && item.handle).map((item) => item.handle))
    const watchedHandles = new Set(items.filter((item) => item.handle).map((item) => item.handle))
    const feed = getActivityFeed({ limit: 1000 })
    const activity = feed.events
      .filter((event) => profileAccounts.has(event.account) || watchedHandles.has(event.handle))
      .slice(0, 100)
      .map((event) => ({ kind: 'activity', ...event }))
    const notes = items
      .filter((item) => item.kind === 'note')
      .map((item) => ({ kind: 'note', id: item.id, at: item.at ?? item.createdAt, title: item.title, body: item.body, createdAt: item.createdAt }))
    const timeline = [...activity, ...notes].sort((a, b) => b.at - a.at).slice(0, 120)
    return {
      case: rowToCase(row, items.length),
      items,
      timeline,
    }
  }

  function getInsights(days = 30) {
    const period = Math.max(1, Math.min(365, Number(days) || 30))
    const now = Date.now()
    const archived = new Set(loadArchived())
    const rows = db.prepare('SELECT * FROM snapshots ORDER BY captured_at ASC').all()
    const byAccount = new Map()
    for (const row of rows) {
      if (archived.has(row.account_handle)) continue
      if (!byAccount.has(row.account_handle)) byAccount.set(row.account_handle, [])
      byAccount.get(row.account_handle).push({
        capturedAt: Number(row.captured_at),
        followers: Number(row.followers_count),
        partial: Boolean(row.truncated || row.limited_by_instagram),
      })
    }
    const seriesByAccount = [...byAccount.entries()].map(([handle, series]) => ({ handle, series }))
    const events = getActivityFeed({ limit: 1000 }).events
    const graph = getGraph()
    const alerts = loadAlerts()
    return {
      insights: buildInsights({ seriesByAccount, events, graph, alerts, days: period, now }),
      days: period,
      generatedAt: now,
    }
  }

  function getCoverageRecommendations(limit = 8) {
    const graph = getGraph()
    return {
      suggestions: recommendCoverage(graph, { limit }),
      generatedAt: Date.now(),
    }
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

  function rowToSweepItem(row) {
    return {
      id: row.id,
      handle: row.handle,
      time: row.time,
      limit: Number(row.limit_value),
    }
  }

  function rowToSweep(row, items, lastRun) {
    return {
      id: row.id,
      name: row.name,
      enabled: Boolean(row.enabled),
      recurrence: row.recurrence,
      weekdays: parseJson(row.weekdays, []),
      items,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      nextRunAt: row.next_run_at === null ? null : Number(row.next_run_at),
      lastRun: lastRun ?? null,
    }
  }

  function rowToSweepRunItem(row) {
    return {
      id: row.id,
      runId: row.run_id,
      itemId: row.item_id,
      handle: row.handle,
      time: row.time,
      limit: Number(row.limit_value),
      scheduledAt: row.scheduled_at === null ? null : Number(row.scheduled_at),
      status: row.status,
      startedAt: row.started_at === null ? null : Number(row.started_at),
      finishedAt: row.finished_at === null ? null : Number(row.finished_at),
      error: row.error ?? null,
      summary: parseJson(row.summary, {}),
    }
  }

  function rowToSweepRun(row, items = []) {
    return {
      id: row.id,
      sweepId: row.sweep_id,
      sweepName: row.sweep_name,
      status: row.status,
      trigger: row.trigger,
      scheduledFor: row.scheduled_for === null ? null : Number(row.scheduled_for),
      startedAt: Number(row.started_at),
      finishedAt: row.finished_at === null ? null : Number(row.finished_at),
      cancelRequested: Boolean(row.cancel_requested),
      error: row.error ?? null,
      summary: parseJson(row.summary, {}),
      items,
    }
  }

  function rowToWebhook(row) {
    return {
      id: row.id,
      name: row.name,
      url: row.url,
      enabled: Boolean(row.enabled),
      events: parseJson(row.events, []),
      createdAt: Number(row.created_at),
      lastDeliveryAt: row.last_delivery_at === null ? null : Number(row.last_delivery_at),
      lastStatus: row.last_status === null ? null : Number(row.last_status),
      lastError: row.last_error ?? null,
    }
  }

  function loadSweepItems(sweepId) {
    return selectSweepItems.all(sweepId).map(rowToSweepItem)
  }

  function loadLastRunForSweep(sweepId) {
    const row = selectSweepRunsBySweep.get(sweepId)
    if (!row) return null
    return {
      id: row.id,
      status: row.status,
      trigger: row.trigger,
      startedAt: Number(row.started_at),
      finishedAt: row.finished_at === null ? null : Number(row.finished_at),
      summary: parseJson(row.summary, {}),
    }
  }

  function loadSweepById(id) {
    const row = selectSweep.get(id)
    if (!row) return null
    return rowToSweep(row, loadSweepItems(id), loadLastRunForSweep(id))
  }

  function loadSweeps() {
    return selectSweeps.all().map((row) => rowToSweep(row, loadSweepItems(row.id), loadLastRunForSweep(row.id)))
  }

  function writeSweep(sweepId, input, now = Date.now()) {
    const enabled = input.enabled !== false
    const nextRunAt = enabled ? nextOccurrence({ ...input, items: input.items }, now) : null
    const weekdays = JSON.stringify(input.weekdays ?? [])
    const existing = selectSweep.get(sweepId)
    if (existing) {
      updateSweepRow.run(input.name, enabled ? 1 : 0, input.recurrence, weekdays, now, nextRunAt, sweepId)
    } else {
      insertSweep.run(sweepId, input.name, enabled ? 1 : 0, input.recurrence, weekdays, now, now, nextRunAt)
    }
    deleteSweepItems.run(sweepId)
    input.items.forEach((item, index) => {
      insertSweepItem.run(crypto.randomUUID(), sweepId, index, item.handle, item.time, item.limit, now)
    })
    return sweepId
  }

  function saveSweep(id, input) {
    const sweepId = typeof id === 'string' && id ? id : crypto.randomUUID()
    db.exec('BEGIN')
    try {
      writeSweep(sweepId, input)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    return loadSweepById(sweepId)
  }

  function deleteSweep(id) {
    const sweepId = typeof id === 'string' ? id : ''
    if (!sweepId) return false
    db.exec('BEGIN')
    try {
      db.prepare('DELETE FROM sweep_run_items WHERE run_id IN (SELECT id FROM sweep_runs WHERE sweep_id = ?)').run(sweepId)
      db.prepare('DELETE FROM sweep_runs WHERE sweep_id = ?').run(sweepId)
      deleteSweepItems.run(sweepId)
      const result = deleteSweepRow.run(sweepId)
      db.exec('COMMIT')
      return Number(result.changes) > 0
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  function setSweepEnabled(id, enabled) {
    const row = selectSweep.get(id)
    if (!row) throw new Error('Varredura não encontrada.')
    const sweep = rowToSweep(row, loadSweepItems(id), loadLastRunForSweep(id))
    const nextRunAt = enabled ? nextOccurrence(sweep, Date.now()) : null
    updateSweepRow.run(sweep.name, enabled ? 1 : 0, sweep.recurrence, JSON.stringify(sweep.weekdays), Date.now(), nextRunAt, id)
    return loadSweepById(id)
  }

  function advanceSweepSchedule(id, from = Date.now()) {
    const sweep = loadSweepById(id)
    if (!sweep) return null
    if (sweep.recurrence === 'once') {
      db.prepare('UPDATE sweeps SET next_run_at = NULL, updated_at = ? WHERE id = ?').run(Date.now(), id)
      return loadSweepById(id)
    }
    const nextRunAt = nextOccurrence(sweep, from)
    updateSweepSchedule.run(nextRunAt, Date.now(), id)
    return loadSweepById(id)
  }

  function findDueSweeps(now = Date.now()) {
    return selectDueSweeps.all(now).map((row) => rowToSweep(row, loadSweepItems(row.id), loadLastRunForSweep(row.id)))
  }

  function createSweepRun({ sweep, trigger, scheduledFor, items }) {
    const runId = crypto.randomUUID()
    const now = Date.now()
    insertSweepRun.run(runId, sweep.id, sweep.name, 'running', trigger, scheduledFor ?? null, now, null, 0, null, '{}')
    for (const item of items) {
      insertSweepRunItem.run(
        crypto.randomUUID(),
        runId,
        item.itemId ?? null,
        item.handle,
        item.time,
        item.limit,
        item.scheduledAt ?? null,
        'pending',
        null,
        null,
        null,
        '{}',
      )
    }
    return loadSweepRunById(runId)
  }

  function loadSweepRunById(id) {
    const row = selectSweepRun.get(id)
    if (!row) return null
    const items = selectSweepRunItems.all(id).map(rowToSweepRunItem)
    return rowToSweepRun(row, items)
  }

  function loadSweepRuns(limit = 30, sweepId = '') {
    const rows = sweepId
      ? db.prepare('SELECT * FROM sweep_runs WHERE sweep_id = ? ORDER BY started_at DESC LIMIT ?').all(sweepId, limit)
      : selectSweepRuns.all(limit)
    return rows.map((row) => rowToSweepRun(row, selectSweepRunItems.all(row.id).map(rowToSweepRunItem)))
  }

  function updateSweepRunItem(id, patch = {}) {
    const row = db.prepare('SELECT * FROM sweep_run_items WHERE id = ?').get(id)
    if (!row) return null
    updateSweepRunItemRow.run(
      patch.status ?? row.status,
      patch.startedAt !== undefined ? patch.startedAt : row.started_at,
      patch.finishedAt !== undefined ? patch.finishedAt : row.finished_at,
      patch.error !== undefined ? patch.error : row.error,
      JSON.stringify(patch.summary !== undefined ? patch.summary : parseJson(row.summary, {})),
      id,
    )
    return rowToSweepRunItem(db.prepare('SELECT * FROM sweep_run_items WHERE id = ?').get(id))
  }

  function updateSweepRun(id, patch = {}) {
    const row = selectSweepRun.get(id)
    if (!row) return null
    updateSweepRunRow.run(
      patch.status ?? row.status,
      patch.finishedAt !== undefined ? patch.finishedAt : row.finished_at,
      patch.cancelRequested !== undefined ? (patch.cancelRequested ? 1 : 0) : row.cancel_requested,
      patch.error !== undefined ? patch.error : row.error,
      JSON.stringify(patch.summary !== undefined ? patch.summary : parseJson(row.summary, {})),
      id,
    )
    return loadSweepRunById(id)
  }

  function cancelSweepRun(id) {
    const run = loadSweepRunById(id)
    if (!run) return null
    updateSweepRun(id, { cancelRequested: true })
    db.prepare(`
      UPDATE sweep_run_items SET status = 'skipped', finished_at = ?, error = 'Cancelada pelo usuário.'
      WHERE run_id = ? AND status IN ('pending', 'queued')
    `).run(Date.now(), id)
    return loadSweepRunById(id)
  }

  function markInterruptedSweepRuns() {
    const rows = db.prepare("SELECT id FROM sweep_runs WHERE status = 'running'").all()
    const now = Date.now()
    for (const row of rows) {
      updateSweepRunRow.run('error', now, 0, 'Servidor reiniciado durante a varredura.', '{}', row.id)
      db.prepare(`
        UPDATE sweep_run_items SET status = 'error', finished_at = ?, error = 'Varredura interrompida pelo reinício do servidor.'
        WHERE run_id = ? AND status IN ('pending', 'queued', 'running')
      `).run(now, row.id)
    }
    db.prepare("UPDATE sweeps SET enabled = 0 WHERE recurrence = 'once' AND next_run_at IS NULL AND enabled = 1").run()
    return rows.length
  }

  function loadWebhooks() {
    return selectWebhooks.all().map(rowToWebhook)
  }

  function saveWebhook(id, input = {}) {
    const name = typeof input.name === 'string' ? input.name.trim().slice(0, 60) : ''
    if (!name) throw new Error('Dê um nome para o webhook.')
    const url = typeof input.url === 'string' ? input.url.trim() : ''
    if (!/^https?:\/\//i.test(url)) throw new Error('Informe uma URL http(s) válida.')
    const events = Array.isArray(input.events)
      ? [...new Set(input.events.filter((event) => ['started', 'error', 'finished', 'radar'].includes(event)))]
      : ['started', 'error', 'finished']
    if (events.length === 0) throw new Error('Escolha pelo menos um evento.')
    const webhookId = typeof id === 'string' && id ? id : crypto.randomUUID()
    const existing = selectWebhook.get(webhookId)
    if (existing) {
      updateWebhookRow.run(name, url, input.enabled === false ? 0 : 1, JSON.stringify(events), webhookId)
    } else {
      insertWebhook.run(webhookId, name, url, input.enabled === false ? 0 : 1, JSON.stringify(events), Date.now())
    }
    return rowToWebhook(selectWebhook.get(webhookId))
  }

  function deleteWebhook(id) {
    const result = deleteWebhookRow.run(typeof id === 'string' ? id : '')
    return Number(result.changes) > 0
  }

  function recordWebhookDelivery(id, status, error) {
    updateWebhookDelivery.run(Date.now(), status, error ?? null, id)
  }

  function seedDefaultWebhooks() {
    if (selectMeta.get('webhooks_seeded')) return
    if (selectWebhooks.all().length === 0) {
      const now = Date.now()
      insertWebhook.run(crypto.randomUUID(), 'OpenCode', 'http://127.0.0.1:8790/opencode', 0, JSON.stringify(['started', 'error', 'finished', 'radar']), now)
      insertWebhook.run(crypto.randomUUID(), 'Codex', 'http://127.0.0.1:8790/codex', 0, JSON.stringify(['started', 'error', 'finished', 'radar']), now + 1)
    }
    upsertMeta.run('webhooks_seeded', String(Date.now()))
  }

  function getLatestSnapshot(handleInput) {
    const handle = normalizeHandle(handleInput)
    if (!handle) return null
    const row = selectLatestSnapshot.get(handle)
    return row ? rowToSnapshot(row) : null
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
    const alerts = new Map(loadAlerts().map((alert) => [alert.handle, alert]))
    const manualProfiles = new Map(selectManualProfiles.all().map((row) => [row.handle, Boolean(row.private)]))
    const fingerprint = `${[...latest.entries()].map(([handle, row]) => `${handle}:${row.snapshot_key}`).sort().join('|')}#${[...favorites].sort().join(',')}#${[...archived].sort().join(',')}#${[...alerts.entries()].map(([handle, alert]) => `${handle}:${alert.level}:${alert.reason ?? ''}`).sort().join(',')}#${[...manualProfiles.entries()].map(([handle, isPrivate]) => `${handle}:${isPrivate ? 1 : 0}`).sort().join(',')}`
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
        flagged: alerts.has(handle),
        alertLevel: alerts.get(handle)?.level ?? null,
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

    const { communities, byNode } = detectCommunities(selectedNodes, edges)
    for (const node of selectedNodes) {
      node.communityId = byNode[node.id]?.id ?? null
      node.communityColor = byNode[node.id]?.color ?? null
    }

    const value = {
      nodes: selectedNodes,
      edges,
      communities,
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

  function getActivityFeed({ limit = 300, account = '', type = '', since = 0 } = {}) {
    const archived = new Set(loadArchived())
    const rows = db.prepare('SELECT * FROM snapshots ORDER BY captured_at ASC').all()
    const snapshots = rows.filter((row) => !archived.has(row.account_handle)).map(rowToSnapshot)
    const accounts = [...new Set(snapshots.map((snapshot) => snapshot.accountHandle))]
    const fingerprint = `${snapshots.map((snapshot) => snapshot.snapshotKey).join('|')}#${[...archived].sort().join(',')}`

    if (!activityCache || activityCache.fingerprint !== fingerprint) {
      const lists = new Map()
      for (const snapshot of snapshots) {
        if (snapshot.truncated || snapshot.limitedByInstagram) continue
        const row = selectLists.get(snapshot.snapshotKey)
        if (row) lists.set(snapshot.snapshotKey, { followers: parseJson(row.followers, []), following: parseJson(row.following, []) })
      }
      const feed = buildActivityFeed({ accounts, snapshots, lists, limit: 5000 })
      activityCache = { fingerprint, feed, cachedAt: Date.now() }
    }

    let events = activityCache.feed.events
    if (account) events = events.filter((event) => event.account === account)
    if (since) events = events.filter((event) => event.at >= since)
    const stats = Object.fromEntries(ACTIVITY_TYPES.map((activityType) => [activityType, 0]))
    for (const event of events) stats[event.type] = (stats[event.type] ?? 0) + 1
    if (type) events = events.filter((event) => event.type === type)
    const max = Math.max(1, Math.min(1000, Number(limit) || 300))
    return {
      events: events.slice(0, max),
      total: events.length,
      stats,
      generatedAt: activityCache.feed.generatedAt,
    }
  }

  function compareProfiles(handlesInput) {
    const handles = [...new Set((Array.isArray(handlesInput) ? handlesInput : []).map(normalizeHandle).filter(Boolean))]
    if (handles.length < 2) throw new Error('Escolha pelo menos dois perfis para comparar.')
    const archived = new Set(loadArchived())
    const profiles = handles.map((handle) => {
      if (archived.has(handle)) throw new Error(`@${handle} está arquivado. Desarquive para comparar.`)
      const row = selectLatestCompleteSnapshot.get(handle) ?? selectLatestSnapshot.get(handle)
      if (!row) return { handle, snapshot: null, lists: { followers: [], following: [] } }
      return {
        handle,
        snapshot: rowToSnapshot(row),
        lists: snapshotListsCached(row.snapshot_key),
      }
    })
    return buildComparison({ handles, profiles })
  }

  function getProfileHistory(handleInput) {
    const handle = normalizeHandle(handleInput)
    if (!handle) return null
    if (loadArchived().includes(handle)) return null
    const rows = db.prepare('SELECT * FROM snapshots WHERE account_handle = ? ORDER BY captured_at ASC').all(handle)
    let previous = null
    const series = []
    for (const row of rows) {
      const lists = snapshotListsCached(row.snapshot_key)
      const followers = toSet(lists.followers)
      const following = toSet(lists.following)
      const mutuals = new Set([...followers].filter((item) => following.has(item)))
      const partial = Boolean(row.truncated || row.limited_by_instagram)
      let churn = { newFollowers: 0, lostFollowers: 0, newFollowing: 0, stoppedFollowing: 0, newMutuals: 0, lostMutuals: 0 }
      if (!partial && previous) {
        const previousMutuals = new Set([...previous.followers].filter((item) => previous.following.has(item)))
        const diff = (left, right) => [...left].filter((item) => !right.has(item)).length
        churn = {
          newFollowers: diff(followers, previous.followers),
          lostFollowers: diff(previous.followers, followers),
          newFollowing: diff(following, previous.following),
          stoppedFollowing: diff(previous.following, following),
          newMutuals: diff(mutuals, previousMutuals),
          lostMutuals: diff(previousMutuals, mutuals),
        }
      }
      series.push({
        capturedAt: Number(row.captured_at),
        followers: followers.size,
        following: following.size,
        mutuals: mutuals.size,
        partial,
        ...churn,
      })
      if (!partial) previous = { followers, following }
    }
    return { handle, series, identity: getIdentity(handle) }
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
      alert: (() => {
        const row = selectAlert.get(handle)
        return row
          ? { level: row.level === 'danger' ? 'danger' : 'attention', reason: row.reason ?? '', updatedAt: Number(row.updated_at ?? row.created_at) }
          : null
      })(),
      identity: getIdentity(handle),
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
    const officialImportKey = data.officialExportImport === true
      ? crypto.createHash('sha256').update(JSON.stringify([
        'official-instagram-export-v1',
        handle,
        normalizeOfficialExportSourceFiles(data.sourceFiles),
        followers,
        following,
      ])).digest('hex')
      : null
    const previous = selectPrevious.get(handle)
    const capturedAt = Math.max(Date.now(), Number(previous?.captured_at ?? 0) + 1)
    const snapshotKey = officialImportKey
      ? makeOfficialImportSnapshotKey(officialImportKey)
      : makeSnapshotKey(handle, capturedAt, followers, following)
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
      if (officialImportKey) {
        const existing = selectSnapshotByKey.get(snapshotKey)
        if (existing) {
          db.exec('COMMIT')
          return { ...rowToSnapshot(existing), importDuplicate: true }
        }
      }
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
    const identityChange = recordIdentity(handle, data.userId)
    if (identityChange) snapshot.identityChange = identityChange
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
      alerts: loadAlerts().map((alert) => ({ handle: alert.handle, level: alert.level, reason: alert.reason, createdAt: alert.createdAt, updatedAt: alert.updatedAt })),
      archived: loadArchived(),
      notes,
      manualProfiles,
      sweeps: loadSweeps().map((sweep) => ({
        name: sweep.name,
        enabled: sweep.enabled,
        recurrence: sweep.recurrence,
        weekdays: sweep.weekdays,
        items: sweep.items.map((item) => ({ handle: item.handle, time: item.time, limit: item.limit })),
      })),
      webhooks: loadWebhooks().map((webhook) => ({
        name: webhook.name,
        url: webhook.url,
        enabled: webhook.enabled,
        events: webhook.events,
      })),
      radar: loadRadar().map((item) => ({ handle: item.handle, note: item.note, enabled: item.enabled })),
      identities: db.prepare('SELECT user_id, handle, updated_at FROM account_identities ORDER BY updated_at ASC').all()
        .map((row) => ({ userId: row.user_id, handle: row.handle, updatedAt: Number(row.updated_at) })),
      usernameChanges: loadIdentityChanges(500),
      rules: loadRules(),
      cases: loadCases().map((item) => ({
        ...item,
        items: (loadCase(item.id)?.items ?? []).map((entry) => ({
          kind: entry.kind,
          handle: entry.handle,
          title: entry.title,
          body: entry.body,
          at: entry.at,
        })),
      })),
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
      for (const handle of flaggedHandles) flagProfile(handle)
      if (Array.isArray(backup.alerts)) {
        for (const entry of backup.alerts) {
          if (!entry || typeof entry.handle !== 'string') continue
          const handle = normalizeHandle(entry.handle)
          if (!handle) continue
          flagProfile(handle, { level: entry.level, reason: entry.reason })
        }
      }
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
      if (Array.isArray(backup.sweeps)) {
        for (const entry of backup.sweeps) {
          try {
            const input = normalizeSweepInput(entry)
            writeSweep(crypto.randomUUID(), input)
          } catch { /* entradas inválidas do backup são ignoradas */ }
        }
      }
      if (Array.isArray(backup.webhooks)) {
        for (const entry of backup.webhooks) {
          try {
            saveWebhook(null, entry)
          } catch { /* entradas inválidas do backup são ignoradas */ }
        }
      }
      if (Array.isArray(backup.radar)) {
        for (const entry of backup.radar) {
          try {
            const handle = normalizeHandle(entry?.handle)
            if (!handle) continue
            addRadarHandle(handle, entry.note ?? '')
            if (entry.enabled === false) updateRadarHandle(handle, { enabled: false, note: entry.note ?? '' })
          } catch { /* entradas inválidas do backup são ignoradas */ }
        }
      }
      if (Array.isArray(backup.identities)) {
        const insertIdentity = db.prepare('INSERT OR IGNORE INTO account_identities (user_id, handle, updated_at) VALUES (?, ?, ?)')
        for (const entry of backup.identities) {
          const userId = entry?.userId ? String(entry.userId) : ''
          const handle = normalizeHandle(entry?.handle)
          if (!userId || !handle) continue
          insertIdentity.run(userId, handle, Number(entry.updatedAt) || Date.now())
        }
      }
      if (Array.isArray(backup.usernameChanges)) {
        const insertChange = db.prepare('INSERT OR IGNORE INTO username_changes (id, user_id, from_handle, to_handle, detected_at) VALUES (?, ?, ?, ?, ?)')
        for (const entry of backup.usernameChanges) {
          const userId = entry?.userId ? String(entry.userId) : ''
          const from = normalizeHandle(entry?.from)
          const to = normalizeHandle(entry?.to)
          if (!userId || !from || !to) continue
          insertChange.run(entry.id ?? crypto.randomUUID(), userId, from, to, Number(entry.detectedAt) || Date.now())
        }
      }
      if (Array.isArray(backup.rules)) {
        for (const entry of backup.rules) {
          try {
            saveRule(null, entry)
          } catch { /* entradas inválidas do backup são ignoradas */ }
        }
      }
      if (Array.isArray(backup.cases)) {
        for (const entry of backup.cases) {
          try {
            const saved = saveCase(null, entry)
            for (const item of entry.items ?? []) {
              try { addCaseItem(saved.id, item) } catch { /* item inválido */ }
            }
          } catch { /* caso inválido */ }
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
    loadAlerts,
    saveAlert,
    removeAlert,
    loadArchived,
    archiveProfile,
    unarchiveProfile,
    addManualProfile,
    getLatestSnapshot,
    loadSweeps,
    loadSweep: loadSweepById,
    saveSweep,
    deleteSweep,
    setSweepEnabled,
    advanceSweepSchedule,
    findDueSweeps,
    createSweepRun,
    loadSweepRun: loadSweepRunById,
    loadSweepRuns,
    updateSweepRunItem,
    updateSweepRun,
    cancelSweepRun,
    markInterruptedSweepRuns,
    loadWebhooks,
    saveWebhook,
    deleteWebhook,
    recordWebhookDelivery,
    seedDefaultWebhooks,
    getGraph,
    getActivityFeed,
    compareProfiles,
    getDossier,
    saveNotes,
    getProfileHistory,
    loadRadar,
    addRadarHandle,
    updateRadarHandle,
    deleteRadarHandle,
    refreshRadar,
    loadRadarEvents,
    recordIdentity,
    getIdentity,
    loadIdentityChanges,
    search,
    loadRules,
    saveRule,
    deleteRule,
    setRuleEnabled,
    hasRuleRun,
    recordRuleRun,
    loadRuleRuns,
    buildSnapshotEvents,
    previewRule,
    loadCases,
    saveCase,
    deleteCase,
    loadCase,
    addCaseItem,
    removeCaseItem,
    getInsights,
    getCoverageRecommendations,
    saveSnapshot,
    createBackup,
    restoreBackup,
    removeAccount,
    close,
  }
}
