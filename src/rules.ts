import { apiRequest } from './api'
import type { AlertLevel } from './db'

export type RuleTrigger =
  | 'radar-appeared'
  | 'radar-disappeared'
  | 'radar-relation'
  | 'new-follower'
  | 'lost-follower'
  | 'new-following'
  | 'stopped-following'
  | 'became-mutual'
  | 'lost-mutual'
  | 'follower-drop'
  | 'follower-gain'
  | 'identity-change'

export type RuleAction = 'alert' | 'webhook' | 'note' | 'radar'

export type RuleScope = {
  accounts: string[]
  handles: string[]
  threshold: number
  relation: '' | 'mutual' | 'follower' | 'following'
  alertedOnly: boolean
}

export type RuleActionConfig = {
  level?: AlertLevel
  reason?: string
  webhookId?: string
  text?: string
  tags?: string[]
  note?: string
}

export type Rule = {
  id: string
  name: string
  enabled: boolean
  trigger: RuleTrigger
  scope: RuleScope
  action: RuleAction
  actionConfig: RuleActionConfig
  createdAt: number
  updatedAt: number
  lastTriggeredAt: number | null
  triggerCount: number
}

export type RuleRun = {
  id: string
  ruleId: string
  ruleName: string
  eventType: string
  handle: string | null
  account: string | null
  at: number
  status: 'ok' | 'error'
  message: string
  createdAt: number
}

export type RuleInput = Omit<Rule, 'id' | 'createdAt' | 'updatedAt' | 'lastTriggeredAt' | 'triggerCount'>

export type RulePreview = {
  total: number
  matches: Array<{
    type: string
    handle: string | null
    account: string | null
    at: number
    count?: number
    from?: string | null
    to?: string | null
  }>
}

export async function loadRules(): Promise<{ rules: Rule[]; runs: RuleRun[] }> {
  return apiRequest('/api/rules', {}, 20000)
}

export function createRule(input: RuleInput): Promise<Rule> {
  return apiRequest('/api/rules', { method: 'POST', body: JSON.stringify(input) }, 20000)
}

export function updateRule(id: string, input: RuleInput): Promise<Rule> {
  return apiRequest(`/api/rules/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(input) }, 20000)
}

export function previewRule(input: RuleInput): Promise<RulePreview> {
  return apiRequest('/api/rules/preview', { method: 'POST', body: JSON.stringify(input) }, 20000)
}

export function setRuleEnabled(id: string, enabled: boolean): Promise<Rule> {
  return apiRequest(`/api/rules/${encodeURIComponent(id)}/enabled`, { method: 'PUT', body: JSON.stringify({ enabled }) }, 20000)
}

export function deleteRule(id: string): Promise<{ removed: boolean }> {
  return apiRequest(`/api/rules/${encodeURIComponent(id)}`, { method: 'DELETE' }, 20000)
}
