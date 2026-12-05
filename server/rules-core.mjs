import { normalizeUsername } from './scan-core.mjs'

export const RULE_TRIGGERS = {
  'radar-appeared': 'Handle do radar apareceu',
  'radar-disappeared': 'Handle do radar sumiu',
  'radar-relation': 'Relação de um handle do radar mudou',
  'new-follower': 'Novo seguidor em um perfil',
  'lost-follower': 'Seguidor perdido',
  'new-following': 'Perfil passou a seguir alguém',
  'stopped-following': 'Perfil deixou de seguir alguém',
  'became-mutual': 'Relação virou mútua',
  'lost-mutual': 'Relação mútua terminou',
  'follower-drop': 'Queda de seguidores acima do limite',
  'follower-gain': 'Ganho de seguidores acima do limite',
  'identity-change': 'Perfil mudou de @',
}

export const RULE_ACTIONS = {
  alert: 'Criar/atualizar alerta',
  webhook: 'Disparar webhook',
  note: 'Adicionar nota ao dossiê',
  radar: 'Adicionar ao radar',
}

export const RULE_RELATIONS = ['mutual', 'follower', 'following']

function normalizeList(value) {
  if (!Array.isArray(value)) return []
  const handles = new Set()
  for (const item of value) {
    const handle = normalizeUsername(item)
    if (handle) handles.add(handle)
  }
  return [...handles].sort((a, b) => a.localeCompare(b))
}

export function normalizeRuleInput(input = {}) {
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 80) : ''
  if (!name) throw new Error('Dê um nome para a regra.')
  const trigger = Object.hasOwn(RULE_TRIGGERS, input.trigger) ? input.trigger : ''
  if (!trigger) throw new Error('Escolha um gatilho válido.')
  const action = Object.hasOwn(RULE_ACTIONS, input.action) ? input.action : ''
  if (!action) throw new Error('Escolha uma ação válida.')

  const scopeInput = input.scope && typeof input.scope === 'object' ? input.scope : {}
  const scope = {
    accounts: normalizeList(scopeInput.accounts),
    handles: normalizeList(scopeInput.handles),
    threshold: Math.max(1, Math.min(100000, Number(scopeInput.threshold) || 5)),
    relation: RULE_RELATIONS.includes(scopeInput.relation) ? scopeInput.relation : '',
    alertedOnly: Boolean(scopeInput.alertedOnly),
  }

  const configInput = input.actionConfig && typeof input.actionConfig === 'object' ? input.actionConfig : {}
  let actionConfig = {}
  if (action === 'alert') {
    actionConfig = {
      level: configInput.level === 'danger' ? 'danger' : 'attention',
      reason: typeof configInput.reason === 'string' ? configInput.reason.trim().slice(0, 500) : '',
    }
  } else if (action === 'webhook') {
    actionConfig = { webhookId: typeof configInput.webhookId === 'string' ? configInput.webhookId : '' }
    if (!actionConfig.webhookId) throw new Error('Escolha o webhook que vai receber o evento.')
  } else if (action === 'note') {
    actionConfig = {
      text: typeof configInput.text === 'string' ? configInput.text.trim().slice(0, 2000) : '',
      tags: Array.isArray(configInput.tags)
        ? [...new Set(configInput.tags.filter((tag) => typeof tag === 'string').map((tag) => tag.trim()).filter(Boolean))].slice(0, 12)
        : [],
    }
    if (!actionConfig.text) throw new Error('Escreva o texto da nota.')
  } else if (action === 'radar') {
    actionConfig = { note: typeof configInput.note === 'string' ? configInput.note.trim().slice(0, 500) : '' }
  }

  return {
    name,
    enabled: input.enabled !== false,
    trigger,
    scope,
    action,
    actionConfig,
  }
}

export function eventKey(event) {
  return [event.type, event.handle ?? '', event.account ?? '', event.at ?? '', event.count ?? ''].join(':')
}

export function renderTemplate(value, event) {
  if (typeof value !== 'string') return ''
  return value
    .replaceAll('{handle}', event.handle ? `@${event.handle}` : '')
    .replaceAll('{account}', event.account ? `@${event.account}` : '')
    .replaceAll('{type}', event.type ?? '')
    .replaceAll('{count}', String(event.count ?? ''))
    .replaceAll('{from}', event.from ?? '')
    .replaceAll('{to}', event.to ?? '')
}

export function matchesRule(rule, event) {
  if (!rule.enabled || rule.trigger !== event.type) return false
  if (rule.scope.accounts.length > 0 && !rule.scope.accounts.includes(event.account)) return false
  if (rule.scope.handles.length > 0 && !rule.scope.handles.includes(event.handle)) return false
  if (rule.scope.alertedOnly && !event.alerted) return false
  if ((rule.trigger === 'follower-drop' || rule.trigger === 'follower-gain') && Number(event.count ?? 0) < rule.scope.threshold) return false
  if (rule.trigger === 'radar-relation' && rule.scope.relation && event.to !== rule.scope.relation) return false
  return true
}

export function ruleTriggerLabel(trigger) {
  return RULE_TRIGGERS[trigger] ?? trigger
}

export function ruleActionLabel(action) {
  return RULE_ACTIONS[action] ?? action
}
