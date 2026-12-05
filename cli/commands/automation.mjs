import fs from 'node:fs'
import path from 'node:path'
import { CliError } from '../lib/client.mjs'
import { booleanFlag, listFlag, numberFlag, requireArg, splitHandles, stringFlag } from '../lib/args.mjs'
import { formatDateTime, formatNumber, heading, keyValue, table, truncate } from '../lib/format.mjs'

export const RULE_TRIGGER_LABELS = {
  'radar-appeared': 'Handle do radar apareceu',
  'radar-disappeared': 'Handle do radar sumiu',
  'radar-relation': 'Relação do radar mudou',
  'new-follower': 'Novo seguidor',
  'lost-follower': 'Seguidor perdido',
  'new-following': 'Passou a seguir',
  'stopped-following': 'Deixou de seguir',
  'became-mutual': 'Virou mútuo',
  'lost-mutual': 'Mútuo terminou',
  'follower-drop': 'Queda de seguidores',
  'follower-gain': 'Ganho de seguidores',
  'identity-change': 'Perfil mudou de @',
}

export const RULE_ACTION_LABELS = {
  alert: 'Criar/atualizar alerta',
  webhook: 'Disparar webhook',
  note: 'Adicionar nota ao dossiê',
  radar: 'Adicionar ao radar',
}

const RELATION_LABELS = { mutual: 'mútuo', follower: 'seguidor', following: 'seguindo' }

export function readJsonFile(file) {
  if (!file) return null
  const resolved = path.resolve(String(file))
  let raw
  try {
    raw = fs.readFileSync(resolved, 'utf8')
  } catch {
    throw new CliError(`Não consegui ler ${resolved}.`, { code: 'file_not_found' })
  }
  try {
    return JSON.parse(raw)
  } catch (error) {
    throw new CliError(`O arquivo ${resolved} não é um JSON válido: ${error.message}`, { code: 'invalid_json' })
  }
}

export function findMatch(items, reference, { nameKey = 'name', handleKey = 'handle' } = {}) {
  const raw = String(reference ?? '').trim()
  if (!raw || !Array.isArray(items)) return null
  const value = raw.toLowerCase()
  const bare = value.replace(/^@+/, '')
  const id = (item) => String(item.id ?? '').toLowerCase()
  const name = (item) => String(item[nameKey] ?? '').toLowerCase()
  const handle = (item) => String(item[handleKey] ?? '').toLowerCase()
  return items.find((item) => id(item) === value)
    ?? items.find((item) => name(item) === value)
    ?? items.find((item) => handle(item) === bare)
    ?? items.find((item) => value.length >= 4 && id(item).startsWith(value))
    ?? (value ? items.find((item) => name(item).includes(value)) : null)
    ?? (bare ? items.find((item) => handle(item).includes(bare)) : null)
    ?? null
}

export function requireMatch(items, reference, label) {
  const found = findMatch(items, reference)
  if (found) return found
  const available = items.map((item) => item.name ?? (item.handle ? `@${item.handle}` : item.id)).filter(Boolean)
  const hint = available.length ? ` Disponíveis: ${available.slice(0, 8).join(', ')}${available.length > 8 ? '…' : ''}.` : ''
  throw new CliError(`${label} "${reference}" não encontrado.${hint}`, { code: 'not_found', status: 404 })
}

async function resolveWebhookId(client, reference) {
  if (!reference) return ''
  const { webhooks } = await client.get('/api/webhooks')
  const webhook = findMatch(webhooks, reference)
  if (!webhook) {
    const names = webhooks.map((item) => item.name).join(', ') || 'nenhum cadastrado'
    throw new CliError(`Webhook "${reference}" não encontrado. Cadastrados: ${names}.`, { code: 'not_found' })
  }
  return webhook.id
}

export function ruleScopeSummary(rule) {
  const parts = []
  if (rule.scope?.accounts?.length) parts.push(`${rule.scope.accounts.length} conta${rule.scope.accounts.length === 1 ? '' : 's'}`)
  if (rule.scope?.handles?.length) parts.push(`${rule.scope.handles.length} handle${rule.scope.handles.length === 1 ? '' : 's'}`)
  if (rule.trigger === 'follower-drop' || rule.trigger === 'follower-gain') parts.push(`limite ${rule.scope?.threshold ?? 5}`)
  if (rule.trigger === 'radar-relation' && rule.scope?.relation) parts.push(RELATION_LABELS[rule.scope.relation] ?? rule.scope.relation)
  if (rule.scope?.alertedOnly) parts.push('só sinalizados')
  return parts.length ? parts.join(' · ') : 'todos os perfis'
}

export function ruleActionSummary(rule) {
  const config = rule.actionConfig ?? {}
  if (rule.action === 'alert') return `alerta ${config.level === 'danger' ? 'de perigo' : 'de atenção'}${config.reason ? ` · ${config.reason}` : ''}`
  if (rule.action === 'webhook') return `webhook ${config.webhookId || '—'}`
  if (rule.action === 'note') return `nota${config.tags?.length ? ` [${config.tags.join(', ')}]` : ''}`
  if (rule.action === 'radar') return `radar${config.note ? ` · ${config.note}` : ''}`
  return rule.action
}

export async function buildRuleInput(ctx, base = null) {
  const file = readJsonFile(ctx.flags.file)
  const merged = { ...(base ?? {}), ...(file ?? {}) }
  const flags = ctx.flags
  const scope = merged.scope ?? {}
  const input = {
    name: stringFlag(flags, 'name', merged.name ?? '').trim(),
    enabled: booleanFlag(flags, 'disabled') ? false : booleanFlag(flags, 'enabled') ? true : merged.enabled !== false,
    trigger: stringFlag(flags, 'trigger', merged.trigger ?? '').trim(),
    action: stringFlag(flags, 'action', merged.action ?? '').trim(),
    scope: {
      accounts: flags.account !== undefined ? splitHandles(listFlag(flags, 'account').join(',')) : Array.isArray(scope.accounts) ? scope.accounts : [],
      handles: flags.handle !== undefined ? splitHandles(listFlag(flags, 'handle').join(',')) : Array.isArray(scope.handles) ? scope.handles : [],
      threshold: flags.threshold !== undefined ? numberFlag(flags, 'threshold', 5) : Number(scope.threshold) || 5,
      relation: stringFlag(flags, 'relation', scope.relation ?? '').trim(),
      alertedOnly: flags['alerted-only'] !== undefined ? booleanFlag(flags, 'alerted-only') : Boolean(scope.alertedOnly),
    },
    actionConfig: { ...(merged.actionConfig ?? {}) },
  }
  if (flags.level !== undefined) input.actionConfig.level = stringFlag(flags, 'level', 'attention').trim()
  if (flags.reason !== undefined) input.actionConfig.reason = stringFlag(flags, 'reason')
  if (flags.text !== undefined) input.actionConfig.text = stringFlag(flags, 'text')
  if (flags.tags !== undefined) input.actionConfig.tags = listFlag(flags, 'tags')
  if (flags.note !== undefined) input.actionConfig.note = stringFlag(flags, 'note')
  if (flags.webhook !== undefined) input.actionConfig.webhookId = await resolveWebhookId(ctx.client, stringFlag(flags, 'webhook'))
  if (!input.name) throw new CliError('Informe --name "..." para a regra.', { code: 'usage' })
  if (!input.trigger) throw new CliError('Informe --trigger <gatilho>. Veja as opções em argos help rules.', { code: 'usage' })
  if (!RULE_TRIGGER_LABELS[input.trigger]) throw new CliError(`Gatilho inválido: ${input.trigger}. Veja as opções em argos help rules.`, { code: 'usage' })
  if (!input.action) throw new CliError('Informe --action <ação>. Veja as opções em argos help rules.', { code: 'usage' })
  if (!RULE_ACTION_LABELS[input.action]) throw new CliError(`Ação inválida: ${input.action}. Use alert, webhook, note ou radar.`, { code: 'usage' })
  if (input.scope.relation && !RELATION_LABELS[input.scope.relation]) {
    throw new CliError('Relação inválida. Use mutual, follower ou following.', { code: 'usage' })
  }
  if (input.action === 'alert') {
    const level = input.actionConfig.level ?? 'attention'
    if (level !== 'attention' && level !== 'danger') throw new CliError('Nível inválido. Use attention ou danger.', { code: 'usage' })
    input.actionConfig.level = level
  }
  return input
}

function printRule(rule, ctx) {
  const config = rule.actionConfig ?? {}
  const lines = [
    heading(`Regra: ${rule.name}`, ctx.color),
    keyValue([
      ['ID', rule.id],
      ['Status', rule.enabled ? 'ativa' : 'pausada'],
      ['Gatilho', RULE_TRIGGER_LABELS[rule.trigger] ?? rule.trigger],
      ['Escopo', ruleScopeSummary(rule)],
      ['Ação', RULE_ACTION_LABELS[rule.action] ?? rule.action],
      ['Detalhe', ruleActionSummary(rule)],
      ['Contas', rule.scope?.accounts?.length ? rule.scope.accounts.map((account) => `@${account}`).join(', ') : 'todas'],
      ['Handles', rule.scope?.handles?.length ? rule.scope.handles.map((handle) => `@${handle}`).join(', ') : 'todos'],
      ['Disparos', formatNumber(rule.triggerCount)],
      ['Último', formatDateTime(rule.lastTriggeredAt)],
      ['Criada', formatDateTime(rule.createdAt)],
      ['Atualizada', formatDateTime(rule.updatedAt)],
    ], ctx.color),
  ]
  if (rule.action === 'alert' && config.reason) lines.push('', heading('Motivo', ctx.color), config.reason)
  if (rule.action === 'note' && config.text) lines.push('', heading('Texto da nota', ctx.color), config.text)
  if (rule.action === 'note' && config.tags?.length) lines.push(`Tags: ${config.tags.join(', ')}`)
  if (rule.action === 'webhook') lines.push('', `Webhook: ${config.webhookId ?? '—'}`)
  return lines.join('\n')
}

async function loadRuleByRef(ctx, reference) {
  const { rules } = await ctx.client.get('/api/rules')
  return requireMatch(rules, reference, 'Regra')
}

function requireConfirmation(ctx, message) {
  if (booleanFlag(ctx.flags, 'yes')) return
  throw new CliError(`${message} Use --yes para confirmar.`, { code: 'confirmation_required' })
}

export const automationCommands = {
  async alerts(ctx) {
    const sub = ctx.positionals[1] ?? 'list'
    if (sub === 'list' || sub === 'ls') {
      const result = await ctx.client.get('/api/alerts')
      if (ctx.json) { ctx.emit(result, ''); return }
      if (result.alerts.length === 0) { ctx.emit(result, 'Nenhum perfil sinalizado.'); return }
      ctx.emit(result, table(result.alerts, [
        { key: 'handle', label: 'HANDLE', format: (row) => `@${row.handle}` },
        { key: 'level', label: 'NÍVEL', format: (row) => row.level === 'danger' ? 'perigo' : 'atenção' },
        { key: 'followersCount', label: 'SEGUIDORES', align: 'right', format: (row) => formatNumber(row.followersCount) },
        { key: 'followingCount', label: 'SEGUINDO', align: 'right', format: (row) => formatNumber(row.followingCount) },
        { key: 'reason', label: 'MOTIVO', maxWidth: 40, format: (row) => row.reason || '—' },
        { key: 'updatedAt', label: 'ATUALIZADO', format: (row) => formatDateTime(row.updatedAt) },
      ], { color: ctx.color }))
      return
    }
    if (sub === 'show') {
      const handle = requireArg(ctx.positionals, 2, 'Informe o @: argos alerts show @perfil').replace(/^@+/, '').toLowerCase()
      const result = await ctx.client.get('/api/alerts')
      const alert = result.alerts.find((item) => item.handle === handle)
      if (!alert) throw new CliError(`@${handle} não está sinalizado.`, { code: 'not_found', status: 404 })
      const data = { alert }
      ctx.emit(data, [
        heading(`Alerta: @${alert.handle}`, ctx.color),
        keyValue([
          ['Nível', alert.level === 'danger' ? 'perigo' : 'atenção'],
          ['Motivo', alert.reason || '—'],
          ['Seguidores', formatNumber(alert.followersCount)],
          ['Seguindo', formatNumber(alert.followingCount)],
          ['Criado', formatDateTime(alert.createdAt)],
          ['Atualizado', formatDateTime(alert.updatedAt)],
          ['Nota', alert.notes?.note ? truncate(alert.notes.note, 160) : '—'],
          ['Tags', alert.notes?.tags?.length ? alert.notes.tags.join(', ') : '—'],
        ], ctx.color),
      ].join('\n'))
      return
    }
    if (sub === 'add' || sub === 'set' || sub === 'update') {
      const handle = requireArg(ctx.positionals, 2, `Informe o @: argos alerts ${sub} @perfil`).replace(/^@+/, '').toLowerCase()
      const rawLevel = stringFlag(ctx.flags, 'level', 'attention')
      if (rawLevel !== 'attention' && rawLevel !== 'danger') throw new CliError('Nível inválido. Use attention ou danger.', { code: 'usage' })
      const level = rawLevel
      const reason = stringFlag(ctx.flags, 'reason')
      const alert = await ctx.client.put(`/api/alerts/${encodeURIComponent(handle)}`, { level, reason })
      ctx.emit(alert, `@${handle} sinalizado como ${level === 'danger' ? 'perigo' : 'atenção'}${reason ? ` · ${reason}` : ''}.`)
      return
    }
    if (sub === 'remove' || sub === 'rm' || sub === 'delete') {
      const handle = requireArg(ctx.positionals, 2, 'Informe o @: argos alerts remove @perfil --yes').replace(/^@+/, '').toLowerCase()
      requireConfirmation(ctx, `Remover o alerta de @${handle}?`)
      const result = await ctx.client.delete(`/api/alerts/${encodeURIComponent(handle)}`)
      ctx.emit(result, result.flagged ? `Alerta de @${handle} removido.` : `@${handle} não estava sinalizado.`)
      return
    }
    throw new CliError(`Subcomando de alertas desconhecido: ${sub}`, { code: 'usage' })
  },

  async radar(ctx) {
    const sub = ctx.positionals[1] ?? 'list'
    const load = () => ctx.client.get('/api/radar')
    if (sub === 'list' || sub === 'ls') {
      const result = await load()
      if (ctx.json) { ctx.emit(result, ''); return }
      if (result.handles.length === 0) { ctx.emit(result, 'Nenhum handle no radar.'); return }
      const lines = [table(result.handles, [
        { key: 'handle', label: 'HANDLE', format: (row) => `@${row.handle}` },
        { key: 'enabled', label: 'STATUS', format: (row) => row.enabled ? 'ativo' : 'pausado' },
        { key: 'current', label: 'PRESENTE EM', align: 'right', format: (row) => row.current.length },
        { key: 'note', label: 'NOTA', maxWidth: 36, format: (row) => row.note || '—' },
        { key: 'lastChangeAt', label: 'ÚLTIMA MUDANÇA', format: (row) => formatDateTime(row.lastChangeAt) },
      ], { color: ctx.color })]
      if (result.events?.length) {
        lines.push('', heading('Últimos eventos', ctx.color), table(result.events.slice(0, 10), [
          { key: 'at', label: 'QUANDO', format: (row) => formatDateTime(row.at) },
          { key: 'type', label: 'EVENTO' },
          { key: 'handle', label: 'HANDLE', format: (row) => `@${row.handle}` },
          { key: 'account', label: 'PERFIL', format: (row) => `@${row.account}` },
          { key: 'to', label: 'PARA', format: (row) => row.to ?? '—' },
        ], { color: ctx.color }))
      }
      ctx.emit(result, lines.join('\n'))
      return
    }
    if (sub === 'show') {
      const handle = requireArg(ctx.positionals, 2, 'Informe o @: argos radar show @handle').replace(/^@+/, '').toLowerCase()
      const result = await load()
      const found = result.handles.find((item) => item.handle === handle)
      if (!found) throw new CliError(`@${handle} não está no radar.`, { code: 'not_found', status: 404 })
      const data = { handle: found, events: result.events.filter((event) => event.handle === handle) }
      ctx.emit(data, [
        heading(`Radar: @${found.handle}`, ctx.color),
        keyValue([
          ['Status', found.enabled ? 'ativo' : 'pausado'],
          ['Nota', found.note || '—'],
          ['Presente em', found.current.length ? found.current.map((item) => `@${item}`).join(', ') : 'nenhum perfil'],
          ['Última mudança', formatDateTime(found.lastChangeAt)],
          ['Criado', formatDateTime(found.createdAt)],
          ['Atualizado', formatDateTime(found.updatedAt)],
        ], ctx.color),
      ].join('\n'))
      return
    }
    if (sub === 'add') {
      const handle = requireArg(ctx.positionals, 2, 'Informe o @: argos radar add @handle --note "..."')
      const note = stringFlag(ctx.flags, 'note')
      const saved = await ctx.client.post('/api/radar', { handle, note })
      ctx.emit(saved, `@${saved.handle} adicionado ao radar.`)
      return
    }
    if (sub === 'edit' || sub === 'update') {
      const handle = requireArg(ctx.positionals, 2, 'Informe o @: argos radar edit @handle --note "..."').replace(/^@+/, '').toLowerCase()
      const result = await load()
      const found = result.handles.find((item) => item.handle === handle)
      if (!found) throw new CliError(`@${handle} não está no radar.`, { code: 'not_found', status: 404 })
      const enabled = ctx.flags.enabled !== undefined ? true : ctx.flags.disabled !== undefined ? false : found.enabled
      const note = ctx.flags.note !== undefined ? stringFlag(ctx.flags, 'note') : found.note
      const saved = await ctx.client.put(`/api/radar/${encodeURIComponent(handle)}`, { enabled, note })
      ctx.emit(saved, `@${handle} atualizado no radar.`)
      return
    }
    if (sub === 'enable' || sub === 'disable') {
      const handle = requireArg(ctx.positionals, 2, `Informe o @: argos radar ${sub} @handle`).replace(/^@+/, '').toLowerCase()
      const result = await load()
      const found = result.handles.find((item) => item.handle === handle)
      if (!found) throw new CliError(`@${handle} não está no radar.`, { code: 'not_found', status: 404 })
      const enabled = sub === 'enable'
      const saved = await ctx.client.put(`/api/radar/${encodeURIComponent(handle)}`, { enabled, note: found.note })
      ctx.emit(saved, `@${handle} ${enabled ? 'ativado' : 'pausado'} no radar.`)
      return
    }
    if (sub === 'remove' || sub === 'rm' || sub === 'delete') {
      const handle = requireArg(ctx.positionals, 2, 'Informe o @: argos radar remove @handle --yes').replace(/^@+/, '').toLowerCase()
      requireConfirmation(ctx, `Remover @${handle} do radar e apagar o histórico dele?`)
      const result = await ctx.client.delete(`/api/radar/${encodeURIComponent(handle)}`)
      ctx.emit(result, result.removed ? `@${handle} removido do radar.` : `@${handle} não estava no radar.`)
      return
    }
    if (sub === 'refresh') {
      const result = await ctx.client.post('/api/radar/refresh', undefined, { timeout: 60000 })
      if (ctx.json) { ctx.emit(result, ''); return }
      const lines = [
        heading('Radar atualizado', ctx.color),
        `${result.changes.length} mudança${result.changes.length === 1 ? '' : 's'} · ${result.handles.length} handle${result.handles.length === 1 ? '' : 's'} observado${result.handles.length === 1 ? '' : 's'}`,
      ]
      if (result.changes.length) {
        lines.push('', table(result.changes, [
          { key: 'type', label: 'TIPO' },
          { key: 'handle', label: 'HANDLE', format: (row) => `@${row.handle}` },
          { key: 'account', label: 'PERFIL', format: (row) => `@${row.account}` },
          { key: 'from', label: 'DE', format: (row) => row.from ?? '—' },
          { key: 'to', label: 'PARA', format: (row) => row.to ?? '—' },
        ], { color: ctx.color }))
      }
      ctx.emit(result, lines.join('\n'))
      return
    }
    if (sub === 'events') {
      const limit = numberFlag(ctx.flags, 'limit', 60)
      const result = await ctx.client.get(`/api/radar/events?limit=${limit}`)
      if (ctx.json) { ctx.emit(result, ''); return }
      if (result.events.length === 0) { ctx.emit(result, 'Nenhum evento do radar.'); return }
      ctx.emit(result, table(result.events, [
        { key: 'at', label: 'QUANDO', format: (row) => formatDateTime(row.at) },
        { key: 'type', label: 'EVENTO' },
        { key: 'handle', label: 'HANDLE', format: (row) => `@${row.handle}` },
        { key: 'account', label: 'PERFIL', format: (row) => `@${row.account}` },
        { key: 'from', label: 'DE', format: (row) => row.from ?? '—' },
        { key: 'to', label: 'PARA', format: (row) => row.to ?? '—' },
      ], { color: ctx.color }))
      return
    }
    throw new CliError(`Subcomando do radar desconhecido: ${sub}`, { code: 'usage' })
  },

  async rules(ctx) {
    const sub = ctx.positionals[1] ?? 'list'
    if (sub === 'list' || sub === 'ls') {
      const result = await ctx.client.get('/api/rules')
      if (ctx.json) { ctx.emit(result, ''); return }
      if (result.rules.length === 0) {
        ctx.emit(result, 'Nenhuma regra criada. Use argos rules create --name "..." --trigger ... --action ...')
        return
      }
      const lines = [table(result.rules, [
        { key: 'name', label: 'REGRA', maxWidth: 28 },
        { key: 'trigger', label: 'GATILHO', maxWidth: 30, format: (row) => RULE_TRIGGER_LABELS[row.trigger] ?? row.trigger },
        { key: 'action', label: 'AÇÃO', format: (row) => RULE_ACTION_LABELS[row.action] ?? row.action },
        { key: 'scope', label: 'ESCOPO', maxWidth: 32, format: (row) => ruleScopeSummary(row) },
        { key: 'enabled', label: 'STATUS', format: (row) => row.enabled ? 'ativa' : 'pausada' },
        { key: 'triggerCount', label: 'DISPAROS', align: 'right' },
        { key: 'lastTriggeredAt', label: 'ÚLTIMO', format: (row) => formatDateTime(row.lastTriggeredAt) },
      ], { color: ctx.color })]
      if (booleanFlag(ctx.flags, 'runs')) {
        lines.push('', heading('Últimos disparos', ctx.color), result.runs.length ? table(result.runs.slice(0, 15), [
          { key: 'at', label: 'QUANDO', format: (row) => formatDateTime(row.at) },
          { key: 'ruleName', label: 'REGRA', maxWidth: 24 },
          { key: 'eventType', label: 'EVENTO' },
          { key: 'handle', label: 'HANDLE', format: (row) => row.handle ? `@${row.handle}` : '—' },
          { key: 'status', label: 'STATUS' },
          { key: 'message', label: 'RESULTADO', maxWidth: 32 },
        ], { color: ctx.color }) : 'Nenhum disparo registrado.')
      }
      ctx.emit(result, lines.join('\n'))
      return
    }
    if (sub === 'show') {
      const reference = requireArg(ctx.positionals, 2, 'Informe a regra: argos rules show "nome"')
      const rule = await loadRuleByRef(ctx, reference)
      ctx.emit(rule, printRule(rule, ctx))
      return
    }
    if (sub === 'create' || sub === 'new') {
      const input = await buildRuleInput(ctx)
      const rule = await ctx.client.post('/api/rules', input)
      ctx.emit(rule, `Regra “${rule.name}” criada (${rule.id}).`)
      return
    }
    if (sub === 'edit' || sub === 'update') {
      const reference = requireArg(ctx.positionals, 2, 'Informe a regra: argos rules edit "nome" --name "novo nome"')
      const current = await loadRuleByRef(ctx, reference)
      const input = await buildRuleInput(ctx, current)
      const rule = await ctx.client.put(`/api/rules/${encodeURIComponent(current.id)}`, input)
      ctx.emit(rule, `Regra “${rule.name}” atualizada.`)
      return
    }
    if (sub === 'enable' || sub === 'disable') {
      const reference = requireArg(ctx.positionals, 2, `Informe a regra: argos rules ${sub} "nome"`)
      const current = await loadRuleByRef(ctx, reference)
      const rule = await ctx.client.put(`/api/rules/${encodeURIComponent(current.id)}/enabled`, { enabled: sub === 'enable' })
      ctx.emit(rule, `Regra “${rule.name}” ${sub === 'enable' ? 'ativada' : 'pausada'}.`)
      return
    }
    if (sub === 'delete' || sub === 'remove' || sub === 'rm') {
      const reference = requireArg(ctx.positionals, 2, 'Informe a regra: argos rules delete "nome" --yes')
      const current = await loadRuleByRef(ctx, reference)
      requireConfirmation(ctx, `Excluir a regra “${current.name}” e o histórico de disparos?`)
      const result = await ctx.client.delete(`/api/rules/${encodeURIComponent(current.id)}`)
      ctx.emit(result, result.removed ? `Regra “${current.name}” excluída.` : 'Regra não encontrada.')
      return
    }
    if (sub === 'preview' || sub === 'test') {
      const reference = ctx.positionals[2]
      const base = reference
        ? await loadRuleByRef(ctx, reference)
        : { name: 'Prévia', enabled: true, trigger: 'new-follower', action: 'alert', scope: { accounts: [], handles: [], threshold: 5, relation: '', alertedOnly: false }, actionConfig: { level: 'attention', reason: '' } }
      const input = await buildRuleInput(ctx, base)
      const preview = await ctx.client.post('/api/rules/preview', input)
      if (ctx.json) { ctx.emit(preview, ''); return }
      const lines = [
        heading(`Simulação: ${input.name}`, ctx.color),
        preview.total === 0
          ? 'Nenhum evento recente corresponde à regra.'
          : `${preview.total} evento${preview.total === 1 ? '' : 's'} recente${preview.total === 1 ? '' : 's'} corresponde${preview.total === 1 ? '' : 'm'}.`,
      ]
      if (preview.matches.length) {
        lines.push('', table(preview.matches, [
          { key: 'type', label: 'EVENTO' },
          { key: 'handle', label: 'HANDLE', format: (row) => row.handle ? `@${row.handle}` : '—' },
          { key: 'account', label: 'PERFIL', format: (row) => row.account ? `@${row.account}` : '—' },
          { key: 'at', label: 'QUANDO', format: (row) => formatDateTime(row.at) },
          { key: 'count', label: 'CONTAGEM', align: 'right', format: (row) => row.count ?? '' },
        ], { color: ctx.color }))
      }
      lines.push('', 'Simulação sem executar a ação.')
      ctx.emit(preview, lines.join('\n'))
      return
    }
    if (sub === 'runs') {
      const limit = numberFlag(ctx.flags, 'limit', 80)
      const result = await ctx.client.get(`/api/rules/runs?limit=${limit}`)
      if (ctx.json) { ctx.emit(result, ''); return }
      if (result.runs.length === 0) { ctx.emit(result, 'Nenhum disparo registrado.'); return }
      ctx.emit(result, table(result.runs, [
        { key: 'at', label: 'QUANDO', format: (row) => formatDateTime(row.at) },
        { key: 'ruleName', label: 'REGRA', maxWidth: 24 },
        { key: 'eventType', label: 'EVENTO' },
        { key: 'handle', label: 'HANDLE', format: (row) => row.handle ? `@${row.handle}` : '—' },
        { key: 'account', label: 'PERFIL', format: (row) => row.account ? `@${row.account}` : '—' },
        { key: 'status', label: 'STATUS', format: (row) => row.status === 'ok' ? 'ok' : 'erro' },
        { key: 'message', label: 'RESULTADO', maxWidth: 36 },
      ], { color: ctx.color }))
      return
    }
    throw new CliError(`Subcomando de regras desconhecido: ${sub}`, { code: 'usage' })
  },

  async cases(ctx) {
    const sub = ctx.positionals[1] ?? 'list'
    if (sub === 'list' || sub === 'ls') {
      const result = await ctx.client.get('/api/cases')
      if (ctx.json) { ctx.emit(result, ''); return }
      if (result.cases.length === 0) { ctx.emit(result, 'Nenhum caso criado. Use argos cases create "Nome do caso".'); return }
      ctx.emit(result, table(result.cases, [
        { key: 'name', label: 'CASO', maxWidth: 30 },
        { key: 'status', label: 'STATUS', format: (row) => row.status === 'open' ? 'aberto' : 'arquivado' },
        { key: 'itemCount', label: 'ITENS', align: 'right' },
        { key: 'description', label: 'DESCRIÇÃO', maxWidth: 48, format: (row) => row.description || '—' },
        { key: 'updatedAt', label: 'ATUALIZADO', format: (row) => formatDateTime(row.updatedAt) },
      ], { color: ctx.color }))
      return
    }
    if (sub === 'show') {
      const reference = requireArg(ctx.positionals, 2, 'Informe o caso: argos cases show "nome"')
      const { cases } = await ctx.client.get('/api/cases')
      const found = requireMatch(cases, reference, 'Caso')
      const detail = await ctx.client.get(`/api/cases/${encodeURIComponent(found.id)}`)
      if (ctx.json) { ctx.emit(detail, ''); return }
      const profiles = detail.items.filter((item) => item.kind === 'profile')
      const radar = detail.items.filter((item) => item.kind === 'radar')
      const alerts = detail.items.filter((item) => item.kind === 'alert')
      const notes = detail.items.filter((item) => item.kind === 'note')
      const lines = [
        heading(`Caso: ${detail.case.name}`, ctx.color),
        keyValue([
          ['ID', detail.case.id],
          ['Status', detail.case.status === 'open' ? 'aberto' : 'arquivado'],
          ['Descrição', detail.case.description || '—'],
          ['Itens', `${detail.items.length} · ${profiles.length} perfis · ${radar.length} radar · ${alerts.length} alertas · ${notes.length} notas`],
          ['Criado', formatDateTime(detail.case.createdAt)],
          ['Atualizado', formatDateTime(detail.case.updatedAt)],
        ], ctx.color),
      ]
      if (profiles.length) {
        lines.push('', heading('Perfis', ctx.color), table(profiles, [
          { key: 'id', label: 'ID', format: (row) => row.id.slice(0, 8) },
          { key: 'handle', label: 'PERFIL', format: (row) => `@${row.handle}` },
          { key: 'followersCount', label: 'SEGUIDORES', align: 'right', format: (row) => formatNumber(row.followersCount) },
          { key: 'followingCount', label: 'SEGUINDO', align: 'right', format: (row) => formatNumber(row.followingCount) },
          { key: 'alertLevel', label: 'ALERTA', format: (row) => row.alertLevel ?? '—' },
          { key: 'title', label: 'TÍTULO', maxWidth: 28, format: (row) => row.title || '—' },
        ], { color: ctx.color }))
      }
      if (radar.length) lines.push('', heading('Radar', ctx.color), radar.map((item) => `@${item.handle} · ${item.id.slice(0, 8)}`).join('\n'))
      if (alerts.length) lines.push('', heading('Alertas', ctx.color), alerts.map((item) => `@${item.handle} · ${item.id.slice(0, 8)} · ${item.level === 'danger' ? 'perigo' : 'atenção'}${item.reason ? ` · ${item.reason}` : ''}`).join('\n'))
      if (notes.length) lines.push('', heading('Notas', ctx.color), notes.map((item) => `• ${item.id.slice(0, 8)} · ${formatDateTime(item.at ?? item.createdAt)}${item.title ? ` · ${item.title}` : ''}: ${truncate(item.body, 200)}`).join('\n'))
      if (detail.timeline.length) {
        lines.push('', heading('Linha do tempo', ctx.color), table(detail.timeline.slice(0, 30), [
          { key: 'at', label: 'QUANDO', format: (row) => formatDateTime(row.at) },
          { key: 'kind', label: 'TIPO' },
          { key: 'description', label: 'EVENTO', maxWidth: 70, format: (row) => row.kind === 'note' ? (row.title || row.body) : `${row.type} · @${row.handle} · @${row.account}` },
        ], { color: ctx.color }))
      }
      ctx.emit(detail, lines.join('\n'))
      return
    }
    if (sub === 'create' || sub === 'new') {
      const file = readJsonFile(ctx.flags.file) ?? {}
      const positionalName = ctx.positionals[2] ?? ''
      const status = stringFlag(ctx.flags, 'status', file.status ?? 'open')
      if (status !== 'open' && status !== 'archived') throw new CliError('Status inválido. Use open ou archived.', { code: 'usage' })
      const input = {
        name: stringFlag(ctx.flags, 'name', file.name ?? positionalName),
        description: stringFlag(ctx.flags, 'description', file.description ?? ''),
        status,
        color: stringFlag(ctx.flags, 'color', file.color ?? ''),
      }
      if (!input.name) throw new CliError('Informe --name "..." ou o nome do caso.', { code: 'usage' })
      const created = await ctx.client.post('/api/cases', input)
      ctx.emit(created, `Caso “${created.name}” criado (${created.id}).`)
      return
    }
    if (sub === 'edit' || sub === 'update') {
      const reference = requireArg(ctx.positionals, 2, 'Informe o caso: argos cases edit "nome" --description "..."')
      const { cases } = await ctx.client.get('/api/cases')
      const current = requireMatch(cases, reference, 'Caso')
      const file = readJsonFile(ctx.flags.file) ?? {}
      const status = stringFlag(ctx.flags, 'status', file.status ?? current.status)
      if (status !== 'open' && status !== 'archived') throw new CliError('Status inválido. Use open ou archived.', { code: 'usage' })
      const input = {
        name: stringFlag(ctx.flags, 'name', file.name ?? current.name),
        description: stringFlag(ctx.flags, 'description', file.description ?? current.description),
        status,
        color: stringFlag(ctx.flags, 'color', file.color ?? current.color),
      }
      if (!input.name) throw new CliError('O caso precisa de um nome.', { code: 'usage' })
      const saved = await ctx.client.put(`/api/cases/${encodeURIComponent(current.id)}`, input)
      ctx.emit(saved, `Caso “${saved.name}” atualizado.`)
      return
    }
    if (sub === 'delete' || sub === 'remove' || sub === 'rm') {
      const reference = requireArg(ctx.positionals, 2, 'Informe o caso: argos cases delete "nome" --yes')
      const { cases } = await ctx.client.get('/api/cases')
      const current = requireMatch(cases, reference, 'Caso')
      requireConfirmation(ctx, `Excluir o caso “${current.name}” e todos os itens dele?`)
      const result = await ctx.client.delete(`/api/cases/${encodeURIComponent(current.id)}`)
      ctx.emit(result, result.removed ? `Caso “${current.name}” excluído.` : 'Caso não encontrado.')
      return
    }
    if (sub === 'add' || sub === 'add-profile' || sub === 'add-radar' || sub === 'add-alert' || sub === 'add-note') {
      const reference = requireArg(ctx.positionals, 2, `Informe o caso: argos cases ${sub} "nome" ...`)
      const { cases } = await ctx.client.get('/api/cases')
      const current = requireMatch(cases, reference, 'Caso')
      const kind = sub === 'add' ? (stringFlag(ctx.flags, 'kind', 'profile') || 'profile') : sub.replace('add-', '')
      if (!['profile', 'radar', 'alert', 'note'].includes(kind)) throw new CliError('Use --kind profile|radar|alert|note.', { code: 'usage' })
      let handle
      let body = stringFlag(ctx.flags, 'body') || stringFlag(ctx.flags, 'text')
      if (kind === 'note') {
        body = body || ctx.positionals[3] || ''
        if (!body) throw new CliError('Escreva a nota: argos cases add-note "caso" "texto"', { code: 'usage' })
      } else {
        handle = ctx.positionals[3] || stringFlag(ctx.flags, 'handle')
        if (!handle) throw new CliError(`Informe o @ do item: argos cases ${sub} "caso" @perfil`, { code: 'usage' })
      }
      const title = stringFlag(ctx.flags, 'title')
      const result = await ctx.client.post(`/api/cases/${encodeURIComponent(current.id)}/items`, { kind, handle, title, body })
      const label = kind === 'note' ? 'Nota adicionada' : `@${String(handle).replace(/^@+/, '')} adicionado`
      ctx.emit(result, `${label} ao caso “${current.name}”.`)
      return
    }
    if (sub === 'remove-item' || sub === 'rm-item') {
      const reference = requireArg(ctx.positionals, 2, 'Informe o caso: argos cases remove-item "nome" <itemId> --yes')
      const itemReference = requireArg(ctx.positionals, 3, 'Informe o id do item (ou o começo dele).')
      const { cases } = await ctx.client.get('/api/cases')
      const current = requireMatch(cases, reference, 'Caso')
      const detail = await ctx.client.get(`/api/cases/${encodeURIComponent(current.id)}`)
      const item = detail.items.find((entry) => entry.id === itemReference)
        ?? detail.items.find((entry) => itemReference.length >= 4 && entry.id.startsWith(itemReference))
      if (!item) throw new CliError(`Item "${itemReference}" não encontrado neste caso.`, { code: 'not_found', status: 404 })
      requireConfirmation(ctx, 'Remover este item do caso?')
      const result = await ctx.client.delete(`/api/cases/${encodeURIComponent(current.id)}/items/${encodeURIComponent(item.id)}`)
      ctx.emit(result, result.removed ? 'Item removido do caso.' : 'Item não encontrado.')
      return
    }
    if (sub === 'report') {
      const reference = requireArg(ctx.positionals, 2, 'Informe o caso: argos cases report "nome"')
      const { cases } = await ctx.client.get('/api/cases')
      const found = requireMatch(cases, reference, 'Caso')
      const detail = await ctx.client.get(`/api/cases/${encodeURIComponent(found.id)}`)
      const markdown = buildCaseReport(detail)
      const out = stringFlag(ctx.flags, 'out')
      if (out) fs.writeFileSync(path.resolve(out), markdown)
      const data = { case: detail.case, report: markdown, file: out ? path.resolve(out) : null }
      if (ctx.json) { ctx.emit(data, ''); return }
      ctx.emit(data, out ? `Relatório salvo em ${path.resolve(out)}.` : markdown)
      return
    }
    throw new CliError(`Subcomando de casos desconhecido: ${sub}`, { code: 'usage' })
  },
}

const CASE_EVENT_LABELS = {
  'new-follower': 'novo seguidor',
  'lost-follower': 'seguidor perdido',
  'new-following': 'passou a seguir',
  'stopped-following': 'deixou de seguir',
  'became-mutual': 'novo mútuo',
  'lost-mutual': 'mútuo perdido',
  'first-seen': 'primeira aparição',
  'started-following': 'começou a seguir',
  'gained-follower': 'ganhou seguidor',
  'mutual-ended': 'mútuo terminou',
}

export function buildCaseReport(detail) {
  const lines = [`# Caso: ${detail.case.name}`, '']
  if (detail.case.description) lines.push(detail.case.description, '')
  lines.push(`- Status: ${detail.case.status === 'open' ? 'Aberto' : 'Arquivado'}`)
  lines.push(`- Itens: ${detail.items.length}`)
  lines.push(`- Atualizado: ${formatDateTime(detail.case.updatedAt)}`)
  lines.push('')
  const groups = [
    ['Perfis', detail.items.filter((item) => item.kind === 'profile'), (item) => `- @${item.handle}: ${item.followersCount ?? '—'} seguidores · ${item.followingCount ?? '—'} seguindo${item.alertLevel ? ` · alerta de ${item.alertLevel === 'danger' ? 'perigo' : 'atenção'}` : ''}${item.title ? ` · ${item.title}` : ''}`],
    ['Radar', detail.items.filter((item) => item.kind === 'radar'), (item) => `- @${item.handle}${item.title ? ` · ${item.title}` : ''}`],
    ['Alertas', detail.items.filter((item) => item.kind === 'alert'), (item) => `- @${item.handle}: ${item.level === 'danger' ? 'perigo' : 'atenção'}${item.reason ? ` · ${item.reason}` : ''}`],
    ['Notas e evidências', detail.items.filter((item) => item.kind === 'note'), (item) => `- ${formatDateTime(item.at ?? item.createdAt)}${item.title ? ` · **${item.title}**` : ''}: ${item.body}`],
  ]
  for (const [title, items, format] of groups) {
    if (!items.length) continue
    lines.push(`## ${title}`)
    for (const item of items) lines.push(format(item))
    lines.push('')
  }
  if (detail.timeline.length) {
    lines.push('## Linha do tempo')
    for (const event of detail.timeline.slice(0, 100)) {
      if (event.kind === 'note') lines.push(`- ${formatDateTime(event.at)} · nota · ${event.title || event.body}`)
      else lines.push(`- ${formatDateTime(event.at)} · ${CASE_EVENT_LABELS[event.type] ?? event.type} · @${event.handle} ↔ @${event.account}`)
    }
  }
  return lines.join('\n').trim() + '\n'
}
