import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createArchiveStore } from './archive-store.mjs'
import { createRuleEngine } from './rule-engine.mjs'

let directory
let store
let engine

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-rules-'))
  store = createArchiveStore(path.join(directory, 'argos.db'))
  engine = createRuleEngine({ archive: store, logger: { warn: () => {} } })
})

afterEach(() => {
  store.close()
  fs.rmSync(directory, { recursive: true, force: true })
})

describe('rule engine', () => {
  it('executes alert, note and radar actions once per event', async () => {
    store.saveRule(null, {
      name: 'Novo seguidor vira alerta',
      trigger: 'new-follower',
      action: 'alert',
      scope: { accounts: ['ana'], handles: [], threshold: 5, relation: '', alertedOnly: false },
      actionConfig: { level: 'danger', reason: '{handle} apareceu em {account}' },
    })
    store.saveRule(null, {
      name: 'Anotar novo seguidor',
      trigger: 'new-follower',
      action: 'note',
      scope: { accounts: ['ana'], handles: [], threshold: 5, relation: '', alertedOnly: false },
      actionConfig: { text: 'Entrou em {account}', tags: ['regra'] },
    })
    store.saveRule(null, {
      name: 'Radarizar novo seguidor',
      trigger: 'new-follower',
      action: 'radar',
      scope: { accounts: ['ana'], handles: [], threshold: 5, relation: '', alertedOnly: false },
      actionConfig: { note: 'Veio pela regra' },
    })

    const event = { type: 'new-follower', handle: 'novo', account: 'ana', at: 123456 }
    const results = await engine.evaluate([event])
    expect(results).toHaveLength(3)
    expect(store.loadAlerts()[0]).toMatchObject({ handle: 'novo', level: 'danger', reason: '@novo apareceu em @ana' })
    expect(store.getDossier('novo')?.notes).toMatchObject({ note: 'Entrou em @ana', tags: ['regra'] })
    expect(store.loadRadar()[0]).toMatchObject({ handle: 'novo', note: 'Veio pela regra' })
    expect(store.loadRuleRuns()).toHaveLength(3)

    const repeated = await engine.evaluate([event])
    expect(repeated).toHaveLength(0)
    expect(store.loadRuleRuns()).toHaveLength(3)
  })

  it('respects scope, threshold and alertedOnly', async () => {
    store.saveRule(null, {
      name: 'Queda grande',
      trigger: 'follower-drop',
      action: 'alert',
      scope: { accounts: [], handles: [], threshold: 5, relation: '', alertedOnly: false },
      actionConfig: { level: 'attention', reason: 'Queda de {count}' },
    })
    expect(await engine.evaluate([{ type: 'follower-drop', handle: 'ana', account: 'ana', at: 1, count: 2 }])).toHaveLength(0)
    expect(await engine.evaluate([{ type: 'follower-drop', handle: 'ana', account: 'ana', at: 2, count: 7 }])).toHaveLength(1)
    expect(store.loadAlerts()[0]).toMatchObject({ handle: 'ana', reason: 'Queda de 7' })
  })
})
