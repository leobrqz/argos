import { describe, expect, it } from 'vitest'
import { buildCaseReport, buildRuleInput, findMatch, ruleActionSummary, ruleScopeSummary } from './automation.mjs'

describe('cli automation', () => {
  it('finds entities by id prefix, name and handle', () => {
    const items = [
      { id: 'abc12345-0000', name: 'Rotina', handle: 'ana' },
      { id: 'def67890-0000', name: 'Radar diário', handle: 'bia' },
    ]
    expect(findMatch(items, 'abc123')?.name).toBe('Rotina')
    expect(findMatch(items, 'rotina')?.name).toBe('Rotina')
    expect(findMatch(items, '@bia')?.name).toBe('Radar diário')
    expect(findMatch(items, 'nada')).toBeNull()
  })

  it('builds a rule input from flags', async () => {
    const input = await buildRuleInput({
      client: {},
      flags: {
        name: 'Queda grande',
        trigger: 'follower-drop',
        action: 'alert',
        account: ['@Ana', 'bia'],
        handle: ['alvo'],
        threshold: '10',
        level: ' danger ',
        reason: 'Queda de {count}',
        'alerted-only': true,
      },
    })
    expect(input).toMatchObject({ name: 'Queda grande', enabled: true, trigger: 'follower-drop', action: 'alert' })
    expect(input.scope).toMatchObject({ accounts: ['ana', 'bia'], handles: ['alvo'], threshold: 10, alertedOnly: true })
    expect(input.actionConfig.level).toBe('danger')
  })

  it('summarizes rule scope and action', () => {
    expect(ruleScopeSummary({
      trigger: 'follower-drop',
      scope: { accounts: ['ana'], handles: ['bia'], threshold: 5, relation: '', alertedOnly: true },
      action: 'alert',
      actionConfig: { level: 'danger', reason: 'Queda' },
    })).toBe('1 conta · 1 handle · limite 5 · só sinalizados')
    expect(ruleActionSummary({ action: 'note', actionConfig: { tags: ['radar'] } })).toBe('nota [radar]')
    expect(ruleActionSummary({ action: 'webhook', actionConfig: { webhookId: 'w1' } })).toBe('webhook w1')
  })

  it('renders a case report in markdown', () => {
    const report = buildCaseReport({
      case: { name: 'Caso Vitória', description: 'Contexto', status: 'open', updatedAt: 0, createdAt: 0, id: 'c1', color: '', itemCount: 2 },
      items: [
        { kind: 'profile', handle: 'ana', followersCount: 10, followingCount: 5, alertLevel: 'danger', title: 'Principal', createdAt: 0, at: null, body: '', id: 'i1' },
        { kind: 'note', handle: null, title: 'Print', body: 'Evidência', createdAt: 0, at: 0, id: 'i2' },
      ],
      timeline: [
        { kind: 'activity', id: 'a1', type: 'new-follower', handle: 'novo', account: 'ana', at: 0 },
      ],
    })
    expect(report).toContain('# Caso: Caso Vitória')
    expect(report).toContain('- @ana: 10 seguidores · 5 seguindo · alerta de perigo · Principal')
    expect(report).toContain('**Print**: Evidência')
    expect(report).toContain('novo seguidor · @novo ↔ @ana')
  })
})
