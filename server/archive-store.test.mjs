import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createArchiveStore } from './archive-store.mjs'
import { normalizeSweepInput } from './sweep-core.mjs'

let directory
let store

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-archive-'))
  store = createArchiveStore(path.join(directory, 'argos.db'))
})

afterEach(() => {
  store.close()
  fs.rmSync(directory, { recursive: true, force: true })
})

describe('local archive store', () => {
  it('deduplicates official export retries atomically by profile, files and normalized lists', () => {
    const input = {
      followers: ['Bia', 'ana', 'ana'],
      following: ['Caio'],
      sourceFiles: ['followers_1.json', 'following.json'],
      officialExportImport: true,
    }
    const first = store.saveSnapshot('@My_Profile', input)
    const retry = store.saveSnapshot('my_profile', { ...input, sourceFiles: [...input.sourceFiles].reverse() })

    expect(retry).toMatchObject({ snapshotKey: first.snapshotKey, importDuplicate: true })
    expect(store.loadAccountData().snapshots).toHaveLength(1)
    expect(() => store.saveSnapshot('other_profile', { ...input, sourceFiles: ['followers_1.json', 'following_2.json'] })).toThrow(/partes.*incompletas/i)
    expect(store.loadAccountData().snapshots).toHaveLength(1)
  })

  it('keeps official import idempotent after restoring a backup', () => {
    const input = {
      followers: ['Bia', 'ana'],
      following: ['Caio'],
      sourceFiles: ['followers_1.json', 'following.json'],
      officialExportImport: true,
    }
    const first = store.saveSnapshot('my_profile', input)
    const backup = store.createBackup()
    store.close()
    store = createArchiveStore(path.join(directory, 'restored.db'))

    expect(store.restoreBackup(backup)).toBe(1)
    const retry = store.saveSnapshot('my_profile', { ...input, sourceFiles: [...input.sourceFiles].reverse() })

    expect(retry).toMatchObject({ snapshotKey: first.snapshotKey, importDuplicate: true })
    expect(store.loadAccountData().snapshots).toHaveLength(1)
  })

  it('saves normalized verifications with monotonic timestamps', () => {
    const first = store.saveSnapshot('@My_Profile', {
      followers: ['Bia', 'ana', 'ana', 'in valido', 42],
      following: ['Caio'],
      sourceFiles: ['varredura ao vivo'],
    })
    const second = store.saveSnapshot('my_profile', {
      followers: ['ana', 'duda'],
      following: ['caio', 'enzo'],
      sourceFiles: ['varredura ao vivo'],
      truncated: true,
      limitedByInstagram: true,
    })

    expect(second.capturedAt).toBeGreaterThan(first.capturedAt)
    expect(first).toMatchObject({ followersCount: 2, followingCount: 1, accountHandle: 'my_profile' })
    expect(second).toMatchObject({ followersCount: 2, followingCount: 2, truncated: true, limitedByInstagram: true })
    expect(store.loadSnapshotLists(first.snapshotKey)).toEqual({
      snapshotKey: first.snapshotKey,
      followers: ['ana', 'bia'],
      following: ['caio'],
    })
    expect(store.loadAccountData().snapshots).toHaveLength(2)
    expect(store.loadAccountData().snapshots[0].snapshotKey).toBe(second.snapshotKey)
  })

  it('restores a backup idempotently and removes an account history', () => {
    store.saveSnapshot('my_profile', {
      followers: ['ana', 'bia'],
      following: ['caio'],
      sourceFiles: ['followers_1.json', 'following.json'],
    })
    store.saveSnapshot('my_profile', {
      followers: ['ana', 'duda'],
      following: ['caio', 'enzo'],
      sourceFiles: ['followers_1.json', 'following.json'],
    })

    const backup = store.createBackup()
    expect(backup.format).toBe('argos-local-backup')
    expect(backup.snapshots).toHaveLength(2)

    expect(store.removeAccount('my_profile')).toBe(true)
    expect(store.loadAccountData()).toEqual({ accounts: [], snapshots: [] })
    expect(store.restoreBackup(backup)).toBe(2)
    expect(store.restoreBackup(backup)).toBe(2)

    const restored = store.loadAccountData()
    expect(restored.accounts.map((account) => account.handle)).toEqual(['my_profile'])
    expect(restored.snapshots).toHaveLength(2)
    expect(store.loadSnapshotLists(backup.lists[1].snapshotKey)).toMatchObject({ followers: ['ana', 'duda'] })
  })

  it('accepts backups exported by the previous Fio version', () => {
    const backup = {
      format: 'fio-local-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      accounts: [{ handle: 'perfil', createdAt: 1000 }],
      snapshots: [{
        snapshotKey: 'abc',
        accountHandle: 'perfil',
        capturedAt: 1000,
        sourceFiles: ['followers_1.json'],
        followersCount: 1,
        followingCount: 1,
        truncated: false,
        limitedByInstagram: false,
      }],
      lists: [{ snapshotKey: 'abc', followers: ['ana'], following: ['bia'] }],
    }

    expect(store.restoreBackup(backup)).toBe(1)
    expect(store.loadAccountData().snapshots[0]).toMatchObject({ snapshotKey: 'abc', accountHandle: 'perfil' })
  })

  it('rejects invalid backups and handles', () => {
    expect(() => store.restoreBackup({ format: 'outro', version: 1, snapshots: [] })).toThrow(/backup/i)
    expect(() => store.saveSnapshot('nome com espaço', { followers: [], following: [] })).toThrow(/@ válido/i)
  })

  it('derives directed graph edges and persists favorites', () => {
    store.saveSnapshot('alpha', {
      followers: ['charlie', 'delta'],
      following: ['bravo', 'echo'],
      sourceFiles: ['varredura ao vivo'],
    })
    store.saveSnapshot('bravo', {
      followers: ['alpha', 'foxtrot'],
      following: ['alpha', 'golf'],
      sourceFiles: ['varredura ao vivo'],
    })
    expect(store.addFavorite('echo')).toEqual(['echo'])

    const graph = store.getGraph()
    expect(graph.stats).toMatchObject({ tracked: 2, favorites: 1, connections: 4, edges: 6 })
    expect(graph.nodes.find((node) => node.id === 'echo')).toMatchObject({ kind: 'favorite', favorite: true })
    expect(graph.nodes.find((node) => node.id === 'bravo')).toMatchObject({ kind: 'tracked', groupId: 'bravo' })
    expect(graph.edges).toEqual(expect.arrayContaining([
      { source: 'alpha', target: 'bravo', mutual: true },
      { source: 'alpha', target: 'echo', mutual: false },
      { source: 'charlie', target: 'alpha', mutual: false },
      { source: 'bravo', target: 'golf', mutual: false },
    ]))

    const backup = store.createBackup()
    expect(backup.favorites).toEqual(['echo'])
    expect(store.removeFavorite('echo')).toEqual([])
    store.restoreBackup(backup)
    expect(store.loadFavorites()).toEqual(['echo'])
  })

  it('persists alert flags in the graph, dossier and backup', () => {
    store.saveSnapshot('alpha', {
      followers: ['bravo'],
      following: [],
      sourceFiles: ['varredura ao vivo'],
    })
    expect(store.flagProfile('@Bravo')).toEqual(['bravo'])
    expect(store.getGraph().nodes.find((node) => node.id === 'bravo')).toMatchObject({ flagged: true, alertLevel: 'attention' })
    expect(store.getDossier('bravo')).toMatchObject({ flagged: true, alert: { level: 'attention' } })

    expect(store.saveAlert('bravo', { level: 'danger', reason: 'teste de alerta' })).toMatchObject({ level: 'danger', reason: 'teste de alerta' })
    expect(store.loadAlerts()[0]).toMatchObject({ handle: 'bravo', level: 'danger', reason: 'teste de alerta' })
    expect(store.getGraph().nodes.find((node) => node.id === 'bravo')).toMatchObject({ alertLevel: 'danger' })

    const backup = store.createBackup()
    expect(backup.flagged).toEqual(['bravo'])
    expect(backup.alerts).toEqual([expect.objectContaining({ handle: 'bravo', level: 'danger', reason: 'teste de alerta' })])
    expect(store.unflagProfile('bravo')).toEqual([])
    store.restoreBackup(backup)
    expect(store.loadAlerts()[0]).toMatchObject({ level: 'danger', reason: 'teste de alerta' })
  })

  it('caps very large connection sets and reports truncation', () => {    const followers = Array.from({ length: 400 }, (_, index) => `perfil${String(index).padStart(3, '0')}`)
    store.saveSnapshot('hub', { followers, following: [], sourceFiles: ['varredura ao vivo'] })
    const graph = store.getGraph()
    expect(graph.stats.connections).toBe(320)
    expect(graph.stats.totalConnections).toBe(400)
    expect(graph.truncated).toBe(true)
    expect(graph.nodes).toHaveLength(321)
  })

  it('invalidates the graph cache when a new snapshot arrives', () => {
    store.saveSnapshot('alpha', { followers: ['charlie'], following: [], sourceFiles: ['varredura ao vivo'] })
    expect(store.getGraph().edges).toEqual([{ source: 'charlie', target: 'alpha', mutual: false }])

    store.saveSnapshot('alpha', { followers: ['charlie'], following: ['golf'], sourceFiles: ['varredura ao vivo'] })
    expect(store.getGraph().edges).toEqual(expect.arrayContaining([
      { source: 'alpha', target: 'golf', mutual: false },
    ]))
  })

  it('archives profiles without deleting data and removes them from the graph', () => {
    store.saveSnapshot('alpha', { followers: ['charlie'], following: ['bravo'], sourceFiles: ['varredura ao vivo'] })
    store.saveSnapshot('bravo', { followers: ['alpha'], following: [], sourceFiles: ['varredura ao vivo'] })
    store.addFavorite('echo')
    expect(store.getGraph().nodes.map((node) => node.id)).toEqual(expect.arrayContaining(['alpha', 'bravo', 'charlie', 'echo']))

    expect(store.archiveProfile('bravo')).toEqual(['bravo'])
    expect(store.archiveProfile('echo')).toEqual(expect.arrayContaining(['bravo', 'echo']))
    const graph = store.getGraph()
    expect(graph.nodes.map((node) => node.id)).not.toContain('bravo')
    expect(graph.nodes.map((node) => node.id)).not.toContain('echo')
    expect(graph.edges.every((edge) => edge.source !== 'bravo' && edge.target !== 'bravo')).toBe(true)
    expect(store.loadAccountData().accounts.map((account) => account.handle)).toContain('bravo')
    expect(store.loadFavorites()).toContain('echo')

    const backup = store.createBackup()
    expect(backup.archived).toEqual(expect.arrayContaining(['bravo', 'echo']))
    expect(store.unarchiveProfile('bravo')).toEqual(['echo'])
    expect(store.getGraph().nodes.map((node) => node.id)).toContain('bravo')
  })

  it('calculates an explainable closeness score and builds a dossier', () => {
    store.saveSnapshot('alpha', { followers: ['bridge', 'solo'], following: ['bridge'], sourceFiles: ['varredura ao vivo'] })
    store.saveSnapshot('beta', { followers: ['bridge'], following: ['bridge'], sourceFiles: ['varredura ao vivo'] })

    const graph = store.getGraph()
    const bridge = graph.nodes.find((node) => node.id === 'bridge')
    const solo = graph.nodes.find((node) => node.id === 'solo')

    expect(bridge.closeness).toMatchObject({
      mutualAnchors: 2,
      anchorCount: 2,
      bridgePairs: 1,
      critical: true,
      tier: 'intimo',
    })
    expect(bridge.closeness.score).toBeGreaterThan(solo.closeness.score)
    expect(solo.closeness).toMatchObject({ mutualAnchors: 0, anchorCount: 1, bridgePairs: 0, critical: false })
    expect(bridge.closeness.components.mutuality).toBeGreaterThan(solo.closeness.components.mutuality)
    expect(bridge.closeness.components.bridges).toBeGreaterThan(solo.closeness.components.bridges)

    const dossier = store.getDossier('bridge')
    expect(dossier).toMatchObject({ handle: 'bridge', kind: 'connection', isAnchor: false, tracked: false })
    expect(dossier.closeness.score).toBe(bridge.closeness.score)
    expect(dossier.relationships.filter((relation) => relation.mutual).map((relation) => relation.id).sort()).toEqual(['alpha', 'beta'])
    expect(dossier.events.map((event) => event.type)).toContain('first-seen')
    expect(dossier.summary.scansPresent).toBeGreaterThan(0)

    expect(store.saveNotes('bridge', { note: '  ponte principal  ', tags: [' teste ', 'teste', 'ponte'] })).toMatchObject({
      note: '  ponte principal  ',
      tags: ['teste', 'ponte'],
    })
    expect(store.getDossier('bridge').notes).toMatchObject({ note: '  ponte principal  ', tags: ['teste', 'ponte'] })
    expect(store.createBackup().notes).toEqual([
      expect.objectContaining({ handle: 'bridge', note: '  ponte principal  ', tags: ['teste', 'ponte'] }),
    ])
  })

  it('does not turn absent handles in partial scans into unfollow events', () => {
    store.saveSnapshot('alpha', { followers: ['bridge'], following: ['bridge'], sourceFiles: ['varredura ao vivo'] })
    const before = store.getDossier('bridge').events
    store.saveSnapshot('alpha', { followers: [], following: [], sourceFiles: ['varredura ao vivo'], truncated: true })
    const after = store.getDossier('bridge').events

    expect(after).toEqual(before)
  })

  it('adds a private profile manually and clears the flag after a successful scan', () => {
    expect(store.addManualProfile('@Private.One')).toMatchObject({ handle: 'private.one', manual: true, private: true })
    const data = store.loadAccountData()
    expect(data.accounts).toEqual([expect.objectContaining({ handle: 'private.one', manual: true, private: true })])

    let graph = store.getGraph()
    expect(graph.nodes.find((node) => node.id === 'private.one')).toMatchObject({
      kind: 'tracked',
      tracked: true,
      manual: true,
      private: true,
      hasData: false,
    })
    expect(store.getDossier('private.one')).toMatchObject({
      isAnchor: true,
      tracked: true,
      manual: true,
      private: true,
      hasData: false,
    })
    expect(store.createBackup().manualProfiles).toEqual([
      expect.objectContaining({ handle: 'private.one', private: true }),
    ])

    store.saveSnapshot('private.one', { followers: ['ana'], following: ['bia'], sourceFiles: ['varredura ao vivo'] })
    expect(store.loadAccountData().accounts.find((account) => account.handle === 'private.one')).toMatchObject({
      manual: false,
      private: false,
    })
    graph = store.getGraph()
    expect(graph.nodes.find((node) => node.id === 'private.one')).toMatchObject({
      tracked: true,
      manual: false,
      private: false,
      hasData: true,
    })
  })

  it('persists sweeps, runs and webhooks, including backup round-trips', () => {
    const sweep = store.saveSweep(null, normalizeSweepInput({
      name: 'Rotina diária',
      recurrence: 'daily',
      items: [
        { handle: 'bia', time: '10:00' },
        { handle: 'ana', time: '09:00' },
      ],
    }))
    expect(sweep.items.map((item) => item.handle)).toEqual(['ana', 'bia'])
    expect(sweep.nextRunAt).toBeGreaterThan(Date.now())
    expect(store.loadSweeps()).toHaveLength(1)

    const run = store.createSweepRun({
      sweep,
      trigger: 'manual',
      scheduledFor: Date.now(),
      items: [
        { itemId: sweep.items[0].id, handle: 'ana', time: '09:00', limit: 5000, scheduledAt: Date.now() },
        { itemId: sweep.items[1].id, handle: 'bia', time: '10:00', limit: 5000, scheduledAt: Date.now() + 1 },
      ],
    })
    expect(store.loadSweepRuns()).toHaveLength(1)
    store.updateSweepRunItem(run.items[0].id, { status: 'done', startedAt: 1, finishedAt: 2, summary: { handle: 'ana' } })
    store.updateSweepRun(run.id, { status: 'partial', finishedAt: 3, summary: { total: 2, done: 1, failed: 1 } })
    expect(store.loadSweepRun(run.id)).toMatchObject({
      status: 'partial',
      summary: { total: 2, done: 1, failed: 1 },
    })
    expect(store.loadSweepRun(run.id).items[0]).toMatchObject({ status: 'done', summary: { handle: 'ana' } })

    const hook = store.saveWebhook(null, {
      name: 'Agente',
      url: 'http://127.0.0.1:9999/hook',
      enabled: true,
      events: ['finished', 'started', 'invalid'],
    })
    expect(hook.events).toEqual(['finished', 'started'])
    store.recordWebhookDelivery(hook.id, 200, null)
    expect(store.loadWebhooks()[0]).toMatchObject({ lastStatus: 200, lastError: null })

    const backup = store.createBackup()
    expect(backup.sweeps).toHaveLength(1)
    expect(backup.webhooks).toHaveLength(1)

    store.deleteSweep(sweep.id)
    expect(store.loadSweeps()).toHaveLength(0)
    expect(store.loadSweepRuns()).toHaveLength(0)
    store.deleteWebhook(hook.id)
    expect(store.loadWebhooks()).toHaveLength(0)

    store.restoreBackup(backup)
    expect(store.loadSweeps()).toHaveLength(1)
    expect(store.loadWebhooks()).toHaveLength(1)

    store.seedDefaultWebhooks()
    expect(store.loadWebhooks()).toHaveLength(1)
    store.deleteWebhook(store.loadWebhooks()[0].id)
    store.seedDefaultWebhooks()
    expect(store.loadWebhooks()).toHaveLength(0)
  })

  it('seeds the default agent webhooks only once', () => {
    expect(store.loadWebhooks()).toHaveLength(0)
    store.seedDefaultWebhooks()
    const seeded = store.loadWebhooks()
    expect(seeded.map((webhook) => webhook.name)).toEqual(['OpenCode', 'Codex'])
    expect(seeded.every((webhook) => webhook.enabled === false)).toBe(true)
    store.deleteWebhook(seeded[0].id)
    store.seedDefaultWebhooks()
    expect(store.loadWebhooks()).toHaveLength(1)
  })

  it('organiza casos com itens e linha do tempo', () => {
    store.saveSnapshot('ana', { followers: ['a'], following: [], sourceFiles: ['varredura ao vivo'] })
    store.saveSnapshot('ana', { followers: ['a', 'b'], following: [], sourceFiles: ['varredura ao vivo'] })
    const created = store.saveCase(null, { name: 'Caso Vitória', description: 'teste', status: 'open', color: '#2f6a4a' })
    expect(created).toMatchObject({ name: 'Caso Vitória', status: 'open', itemCount: 0 })
    store.addCaseItem(created.id, { kind: 'profile', handle: 'ana', title: 'Perfil principal' })
    store.addCaseItem(created.id, { kind: 'note', title: 'Print', body: 'Evidência de teste' })
    const detail = store.loadCase(created.id)
    expect(detail.items).toHaveLength(2)
    expect(detail.items[0]).toMatchObject({ kind: 'profile', handle: 'ana', followersCount: 2 })
    expect(detail.timeline.some((event) => event.kind === 'note')).toBe(true)
    expect(detail.timeline.some((event) => event.kind === 'activity' && event.handle === 'b')).toBe(true)
    expect(store.loadCases()[0]).toMatchObject({ itemCount: 2 })
    const backup = store.createBackup()
    expect(backup.cases[0]).toMatchObject({ name: 'Caso Vitória' })
    expect(backup.cases[0].items).toHaveLength(2)
    expect(store.removeCaseItem(created.id, detail.items[0].id)).toBe(true)
    expect(store.loadCase(created.id).items).toHaveLength(1)
    expect(store.deleteCase(created.id)).toBe(true)
    expect(store.loadCases()).toHaveLength(0)
  })

  it('tracks radar changes, username changes, history and search', () => {    store.saveSnapshot('ana', {
      followers: ['alvo'],
      following: [],
      sourceFiles: ['varredura ao vivo'],
      userId: 'u1',
    })
    expect(store.addRadarHandle('alvo', 'handle de teste')).toMatchObject({
      handle: 'alvo',
      current: [{ account: 'ana', relation: 'follower' }],
    })
    expect(store.refreshRadar().changes).toHaveLength(0)

    store.saveSnapshot('ana', {
      followers: [],
      following: ['alvo'],
      sourceFiles: ['varredura ao vivo'],
      userId: 'u1',
    })
    expect(store.refreshRadar().changes).toEqual([
      { handle: 'alvo', account: 'ana', type: 'relation-changed', from: 'follower', to: 'following' },
    ])
    const history = store.getProfileHistory('ana')
    expect(history.series).toHaveLength(2)
    expect(history.series[1]).toMatchObject({ lostFollowers: 1, newFollowing: 1, followers: 0, following: 1 })
    const preview = store.previewRule({
      name: 'Prévia de queda',
      trigger: 'follower-drop',
      action: 'alert',
      scope: { accounts: [], handles: [], threshold: 1, relation: '', alertedOnly: false },
      actionConfig: { level: 'attention', reason: 'Queda' },
    })
    expect(preview.total).toBeGreaterThan(0)

    store.saveSnapshot('ana_nova', {
      followers: [],
      following: [],
      sourceFiles: ['varredura ao vivo'],
      userId: 'u1',
    })
    expect(store.loadIdentityChanges()[0]).toMatchObject({ userId: 'u1', from: 'ana', to: 'ana_nova' })
    expect(store.getIdentity('ana_nova')).toMatchObject({ userId: 'u1', formerHandles: ['ana'] })

    const backup = store.createBackup()
    expect(backup.radar).toEqual([expect.objectContaining({ handle: 'alvo' })])
    expect(backup.identities[0]).toMatchObject({ userId: 'u1', handle: 'ana_nova' })
    expect(backup.usernameChanges[0]).toMatchObject({ from: 'ana', to: 'ana_nova' })

    store.saveNotes('alvo', { note: 'nota do alvo', tags: ['teste'] })
    store.saveAlert('alvo', { level: 'danger', reason: 'motivo do alerta' })
    const search = store.search('alvo')
    expect(search.notes[0]).toMatchObject({ handle: 'alvo', note: 'nota do alvo' })
    expect(search.alerts[0]).toMatchObject({ handle: 'alvo', level: 'danger' })
    expect(search.radar[0]).toMatchObject({ handle: 'alvo' })
    expect(store.search('ana_nova').profiles[0]).toMatchObject({ handle: 'ana_nova' })
  })
})
