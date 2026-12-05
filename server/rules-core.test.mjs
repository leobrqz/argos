import { describe, expect, it } from 'vitest'
import { eventKey, matchesRule, normalizeRuleInput, renderTemplate } from './rules-core.mjs'

const base = {
  name: 'Radar perigoso',
  trigger: 'radar-appeared',
  action: 'alert',
  scope: { accounts: ['vitoriaderesende'], handles: ['alvo'] },
  actionConfig: { level: 'danger', reason: 'Handle {handle} apareceu em {account}' },
}

describe('rules core', () => {
  it('normalizes rule input and templates', () => {
    const rule = normalizeRuleInput(base)
    expect(rule).toMatchObject({ name: 'Radar perigoso', trigger: 'radar-appeared', action: 'alert', enabled: true })
    expect(rule.scope.accounts).toEqual(['vitoriaderesende'])
    expect(rule.actionConfig.level).toBe('danger')
    expect(renderTemplate(rule.actionConfig.reason, { handle: 'alvo', account: 'vitoriaderesende' })).toBe('Handle @alvo apareceu em @vitoriaderesende')
  })

  it('matches trigger, scope, threshold and relation', () => {
    const rule = normalizeRuleInput(base)
    expect(matchesRule(rule, { type: 'radar-appeared', handle: 'alvo', account: 'vitoriaderesende' })).toBe(true)
    expect(matchesRule(rule, { type: 'radar-appeared', handle: 'outro', account: 'vitoriaderesende' })).toBe(false)
    expect(matchesRule(rule, { type: 'radar-appeared', handle: 'alvo', account: 'outro' })).toBe(false)

    const drop = normalizeRuleInput({
      name: 'Queda',
      trigger: 'follower-drop',
      action: 'webhook',
      scope: { threshold: 5 },
      actionConfig: { webhookId: 'w1' },
    })
    expect(matchesRule(drop, { type: 'follower-drop', account: 'ana', handle: 'ana', count: 4 })).toBe(false)
    expect(matchesRule(drop, { type: 'follower-drop', account: 'ana', handle: 'ana', count: 6 })).toBe(true)

    const relation = normalizeRuleInput({
      name: 'Mútuo',
      trigger: 'radar-relation',
      action: 'radar',
      scope: { relation: 'mutual' },
    })
    expect(matchesRule(relation, { type: 'radar-relation', handle: 'alvo', account: 'ana', to: 'follower' })).toBe(false)
    expect(matchesRule(relation, { type: 'radar-relation', handle: 'alvo', account: 'ana', to: 'mutual' })).toBe(true)
  })

  it('requires action configuration', () => {
    expect(() => normalizeRuleInput({ name: 'x', trigger: 'new-follower', action: 'webhook', actionConfig: {} })).toThrow(/webhook/i)
    expect(() => normalizeRuleInput({ name: 'x', trigger: 'new-follower', action: 'note', actionConfig: {} })).toThrow(/nota/i)
  })

  it('builds stable event keys', () => {
    expect(eventKey({ type: 'new-follower', handle: 'a', account: 'b', at: 1 })).toBe('new-follower:a:b:1:')
    expect(eventKey({ type: 'follower-drop', handle: 'a', account: 'a', at: 2, count: 5 })).toBe('follower-drop:a:a:2:5')
  })
})
