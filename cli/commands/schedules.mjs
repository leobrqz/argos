import path from 'node:path'
import { CliError, waitForRun } from '../lib/client.mjs'
import { PACKAGE_ROOT } from '../lib/package.mjs'
import { runForeground } from '../lib/process.mjs'
import { booleanFlag, listFlag, numberFlag, requireArg, stringFlag } from '../lib/args.mjs'
import { formatDateTime, formatNumber, heading, keyValue, table } from '../lib/format.mjs'
import { findMatch, readJsonFile, requireMatch } from './automation.mjs'

export const RECURRENCE_LABELS = { once: 'uma vez', daily: 'diária', weekly: 'semanal' }
export const WEBHOOK_EVENTS = ['started', 'error', 'finished', 'radar']
const WEEKDAYS = {
  dom: 0, domingo: 0, sunday: 0,
  seg: 1, segunda: 1, monday: 1,
  ter: 2, terca: 2, terça: 2, tuesday: 2,
  qua: 3, quarta: 3, wednesday: 3,
  qui: 4, quinta: 4, thursday: 4,
  sex: 5, sexta: 5, friday: 5,
  sab: 6, sáb: 6, sabado: 6, sábado: 6, saturday: 6,
}

export function normalizeClock(value, fallback = '09:00') {
  const raw = String(value ?? '').trim()
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(raw)
  if (!match) {
    if (value === undefined || value === null || value === '') return fallback
    throw new CliError(`Horário inválido: ${raw}. Use HH:MM (00:00–23:59).`, { code: 'usage' })
  }
  return `${String(match[1]).padStart(2, '0')}:${match[2]}`
}

export function parseWeekdays(values) {
  const tokens = (Array.isArray(values) ? values : [values])
    .flatMap((value) => String(value ?? '').split(/[,\s]+/))
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean)
  const days = new Set()
  for (const token of tokens) {
    if (/^[0-6]$/.test(token)) {
      days.add(Number(token))
      continue
    }
    if (WEEKDAYS[token] !== undefined) {
      days.add(WEEKDAYS[token])
      continue
    }
    throw new CliError(`Dia da semana inválido: ${token}. Use 0-6 ou dom, seg, ter, qua, qui, sex, sáb.`, { code: 'usage' })
  }
  return [...days].sort((a, b) => a - b)
}

export function parseSweepItem(value, fallbackTime = '09:00') {
  const raw = String(value ?? '').trim()
  if (!raw) return null
  const time = normalizeClock(fallbackTime)
  const timed = /^@?([A-Za-z0-9._]+)\s*[@=]\s*([01]?\d|2[0-3]):([0-5]\d)$/.exec(raw)
    ?? /^@?([A-Za-z0-9._]+)\s+([01]?\d|2[0-3]):([0-5]\d)$/.exec(raw)
  if (timed) return { handle: timed[1].toLowerCase(), time: `${String(timed[2]).padStart(2, '0')}:${timed[3]}` }
  const bare = raw.replace(/^@+/, '').toLowerCase()
  if (/^[a-z0-9._]+$/.test(bare)) return { handle: bare, time }
  return null
}

export function buildSweepItems(flags, baseItems = []) {
  const itemFlags = listFlag(flags, 'item').flatMap((value) => String(value).split(','))
  const handleFlags = listFlag(flags, 'handle').flatMap((value) => String(value).split(','))
  if (itemFlags.length === 0 && handleFlags.length === 0) {
    if (booleanFlag(flags, 'clear-items')) return []
    return (Array.isArray(baseItems) ? baseItems : []).map((item) => ({
      handle: item.handle,
      time: item.time,
      limit: Number(item.limit) || 5000,
    }))
  }
  const time = normalizeClock(stringFlag(flags, 'time', '09:00'))
  const limit = numberFlag(flags, 'limit', 5000)
  const items = []
  for (const raw of itemFlags) {
    const parsed = parseSweepItem(raw, time)
    if (!parsed) throw new CliError(`Item inválido: ${raw}. Use @perfil@HH:MM ou @perfil.`, { code: 'usage' })
    items.push({ ...parsed, limit })
  }
  for (const raw of handleFlags) {
    const parsed = parseSweepItem(raw, time)
    if (!parsed) throw new CliError(`Perfil inválido: ${raw}.`, { code: 'usage' })
    items.push({ ...parsed, limit })
  }
  return items
}

export function buildSweepInput(ctx, base = null) {
  const file = readJsonFile(ctx.flags.file)
  const merged = { ...(base ?? {}), ...(file ?? {}) }
  const flags = ctx.flags
  const recurrence = stringFlag(flags, 'recurrence', merged.recurrence ?? 'once')
  if (!['once', 'daily', 'weekly'].includes(recurrence)) {
    throw new CliError('Use --recurrence once|daily|weekly.', { code: 'usage' })
  }
  const weekdayValues = flags.weekday !== undefined
    ? listFlag(flags, 'weekday')
    : flags.weekdays !== undefined
      ? listFlag(flags, 'weekdays')
      : null
  const weekdays = recurrence === 'weekly'
    ? weekdayValues !== null
      ? parseWeekdays(weekdayValues)
      : Array.isArray(merged.weekdays) ? merged.weekdays : []
    : []
  if (recurrence === 'weekly' && weekdays.length === 0) {
    throw new CliError('Varredura semanal precisa de --weekday (0-6 ou dom, seg, ter…).', { code: 'usage' })
  }
  const items = buildSweepItems(flags, merged.items ?? [])
  const name = stringFlag(flags, 'name', merged.name ?? '')
  if (!name) throw new CliError('Informe --name "..." para a varredura.', { code: 'usage' })
  if (items.length === 0) {
    throw new CliError('Adicione pelo menos um perfil com --item @perfil@HH:MM ou --handle @perfil --time HH:MM.', { code: 'usage' })
  }
  return {
    name,
    enabled: booleanFlag(flags, 'disabled') ? false : booleanFlag(flags, 'enabled') ? true : merged.enabled !== false,
    recurrence,
    weekdays,
    items,
  }
}

export function buildWebhookInput(ctx, base = null) {
  const file = readJsonFile(ctx.flags.file)
  const merged = { ...(base ?? {}), ...(file ?? {}) }
  const flags = ctx.flags
  const eventValues = flags.event !== undefined
    ? listFlag(flags, 'event')
    : flags.events !== undefined
      ? listFlag(flags, 'events')
      : null
  const events = eventValues !== null
    ? [...new Set(eventValues.flatMap((value) => String(value).split(',')).map((value) => value.trim().toLowerCase()).filter(Boolean))]
    : Array.isArray(merged.events) ? merged.events : ['started', 'error', 'finished']
  const invalid = events.filter((event) => !WEBHOOK_EVENTS.includes(event))
  if (invalid.length) throw new CliError(`Evento inválido: ${invalid.join(', ')}. Use ${WEBHOOK_EVENTS.join(', ')}.`, { code: 'usage' })
  if (events.length === 0) throw new CliError('Escolha pelo menos um evento (--event started).', { code: 'usage' })
  const name = stringFlag(flags, 'name', merged.name ?? '')
  const url = stringFlag(flags, 'url', merged.url ?? '')
  if (!name) throw new CliError('Informe --name "..." para o webhook.', { code: 'usage' })
  if (!/^https?:\/\//i.test(url)) throw new CliError('Informe --url http(s)://... para o webhook.', { code: 'usage' })
  return {
    name,
    url,
    enabled: booleanFlag(flags, 'disabled') ? false : booleanFlag(flags, 'enabled') ? true : merged.enabled !== false,
    events,
  }
}

function sweepItemsTable(items, color) {
  return table(items, [
    { key: 'handle', label: 'PERFIL', format: (row) => `@${row.handle}` },
    { key: 'time', label: 'HORÁRIO' },
    { key: 'limit', label: 'LIMITE', align: 'right', format: (row) => formatNumber(row.limit) },
  ], { color })
}

function printSweep(sweep, ctx) {
  const lines = [
    heading(`Varredura: ${sweep.name}`, ctx.color),
    keyValue([
      ['ID', sweep.id],
      ['Status', sweep.enabled ? 'ativa' : 'pausada'],
      ['Repetição', RECURRENCE_LABELS[sweep.recurrence] ?? sweep.recurrence],
      ['Dias', sweep.recurrence === 'weekly' ? sweep.weekdays.join(', ') : '—'],
      ['Próxima', formatDateTime(sweep.nextRunAt)],
      ['Itens', String(sweep.items.length)],
      ['Criada', formatDateTime(sweep.createdAt)],
      ['Atualizada', formatDateTime(sweep.updatedAt)],
    ], ctx.color),
    '',
    sweepItemsTable(sweep.items, ctx.color),
  ]
  if (sweep.lastRun) {
    lines.push('', heading('Última execução', ctx.color), keyValue([
      ['ID', sweep.lastRun.id],
      ['Status', sweep.lastRun.status],
      ['Disparo', sweep.lastRun.trigger],
      ['Início', formatDateTime(sweep.lastRun.startedAt)],
      ['Fim', formatDateTime(sweep.lastRun.finishedAt)],
      ['Resumo', sweep.lastRun.summary ? `${sweep.lastRun.summary.done} ok · ${sweep.lastRun.summary.failed} erro(s) · ${sweep.lastRun.summary.skipped} ignorado(s)` : '—'],
    ], ctx.color))
  }
  return lines.join('\n')
}

export function formatRunItem(item) {
  const summary = item.summary
  if (!summary?.after) {
    return [`@${item.handle}: ${item.error ? `erro · ${item.error}` : 'sem resumo'}`]
  }
  const before = summary.before
  const after = summary.after
  const delta = (from, to) => Number(to ?? 0) - Number(from ?? 0)
  const lines = summary.firstSnapshot || !before
    ? [`@${item.handle}: primeira verificação · ${formatNumber(after.followers)} seguidores · ${formatNumber(after.following)} seguindo · ${formatNumber(after.mutuals)} mútuos`]
    : [`@${item.handle}: ${formatNumber(before.followers)} → ${formatNumber(after.followers)} seguidores (${delta(before.followers, after.followers) >= 0 ? '+' : ''}${formatNumber(delta(before.followers, after.followers))}) · ${formatNumber(before.following)} → ${formatNumber(after.following)} seguindo · ${formatNumber(before.mutuals)} → ${formatNumber(after.mutuals)} mútuos`]
  const list = (label, values) => {
    if (!Array.isArray(values) || values.length === 0) return
    lines.push(`  ${label}: ${values.slice(0, 12).map((handle) => `@${handle}`).join(', ')}${values.length > 12 ? ` +${values.length - 12}` : ''}`)
  }
  list('+ seguidores', summary.newFollowers)
  list('− seguidores', summary.lostFollowers)
  list('+ seguindo', summary.newFollowing)
  list('− seguindo', summary.stoppedFollowing)
  list('+ mútuos', summary.newMutuals)
  list('− mútuos', summary.lostMutuals)
  if (summary.truncated || summary.limitedByInstagram) lines.push('  lista parcial nesta verificação')
  return lines
}

function printRun(run, ctx) {
  const title = run.sweepName ? `Execução ${run.id.slice(0, 8)} · ${run.sweepName}` : `Execução ${run.id.slice(0, 8)}`
  const lines = [
    heading(title, ctx.color),
    keyValue([
      ['ID', run.id],
      ['Status', run.status],
      ['Disparo', run.trigger === 'manual' ? 'manual' : 'agendado'],
      ['Agendada para', formatDateTime(run.scheduledFor)],
      ['Início', formatDateTime(run.startedAt)],
      ['Fim', formatDateTime(run.finishedAt)],
      ['Resumo', run.summary ? `${run.summary.total} perfis · ${run.summary.done} ok · ${run.summary.failed} erro(s) · ${run.summary.skipped} ignorado(s)` : '—'],
      ['Erro', run.error || '—'],
    ], ctx.color),
    '',
    table(run.items, [
      { key: 'handle', label: 'PERFIL', format: (row) => `@${row.handle}` },
      { key: 'status', label: 'STATUS', format: (row) => row.status },
      { key: 'time', label: 'HORÁRIO' },
      { key: 'error', label: 'ERRO', maxWidth: 40, format: (row) => row.error || '—' },
    ], { color: ctx.color }),
  ]
  const withSummary = run.items.filter((item) => item.summary?.after)
  if (withSummary.length) {
    lines.push('', heading('Mudanças', ctx.color))
    for (const item of withSummary) lines.push(...formatRunItem(item), '')
    if (lines[lines.length - 1] === '') lines.pop()
  }
  return lines.join('\n')
}

function requireConfirmation(ctx, message) {
  if (booleanFlag(ctx.flags, 'yes')) return
  throw new CliError(`${message} Use --yes para confirmar.`, { code: 'confirmation_required' })
}

async function loadSweepByRef(ctx, reference) {
  const { sweeps } = await ctx.client.get('/api/sweeps')
  return requireMatch(sweeps, reference, 'Varredura')
}

async function loadWebhookByRef(ctx, reference) {
  const { webhooks } = await ctx.client.get('/api/webhooks')
  return requireMatch(webhooks, reference, 'Webhook')
}

async function resolveRunId(ctx, reference) {
  const { runs } = await ctx.client.get('/api/sweeps/runs?limit=100')
  return runs.find((run) => run.id === reference)?.id
    ?? runs.find((run) => reference.length >= 4 && run.id.startsWith(reference))?.id
    ?? reference
}

export const scheduleCommands = {
  async sweeps(ctx) {
    const sub = ctx.positionals[1] ?? 'list'
    if (sub === 'list' || sub === 'ls') {
      const result = await ctx.client.get('/api/sweeps')
      if (ctx.json) { ctx.emit(result, ''); return }
      if (result.sweeps.length === 0) { ctx.emit(result, 'Nenhuma varredura criada.'); return }
      ctx.emit(result, table(result.sweeps, [
        { key: 'name', label: 'VARREDURA', maxWidth: 26 },
        { key: 'enabled', label: 'STATUS', format: (row) => row.enabled ? 'ativa' : 'pausada' },
        { key: 'recurrence', label: 'REPETIÇÃO', format: (row) => RECURRENCE_LABELS[row.recurrence] ?? row.recurrence },
        { key: 'items', label: 'PERFIS', align: 'right', format: (row) => row.items.length },
        { key: 'nextRunAt', label: 'PRÓXIMA', format: (row) => formatDateTime(row.nextRunAt) },
        { key: 'lastRun', label: 'ÚLTIMA', format: (row) => row.lastRun ? `${row.lastRun.status} · ${formatDateTime(row.lastRun.startedAt)}` : '—' },
      ], { color: ctx.color }))
      return
    }
    if (sub === 'show') {
      const reference = requireArg(ctx.positionals, 2, 'Informe a varredura: argos sweeps show "nome"')
      const sweep = await loadSweepByRef(ctx, reference)
      ctx.emit(sweep, printSweep(sweep, ctx))
      return
    }
    if (sub === 'create' || sub === 'new') {
      const input = buildSweepInput(ctx)
      const sweep = await ctx.client.post('/api/sweeps', input)
      ctx.emit(sweep, `Varredura “${sweep.name}” criada (${sweep.id}).`)
      return
    }
    if (sub === 'edit' || sub === 'update') {
      const reference = requireArg(ctx.positionals, 2, 'Informe a varredura: argos sweeps edit "nome" --time 18:00')
      const current = await loadSweepByRef(ctx, reference)
      const input = buildSweepInput(ctx, current)
      const sweep = await ctx.client.put(`/api/sweeps/${encodeURIComponent(current.id)}`, input)
      ctx.emit(sweep, `Varredura “${sweep.name}” atualizada.`)
      return
    }
    if (sub === 'enable' || sub === 'disable') {
      const reference = requireArg(ctx.positionals, 2, `Informe a varredura: argos sweeps ${sub} "nome"`)
      const current = await loadSweepByRef(ctx, reference)
      const sweep = await ctx.client.put(`/api/sweeps/${encodeURIComponent(current.id)}/enabled`, { enabled: sub === 'enable' })
      ctx.emit(sweep, `Varredura “${sweep.name}” ${sub === 'enable' ? 'ativada' : 'pausada'}.`)
      return
    }
    if (sub === 'delete' || sub === 'remove' || sub === 'rm') {
      const reference = requireArg(ctx.positionals, 2, 'Informe a varredura: argos sweeps delete "nome" --yes')
      const current = await loadSweepByRef(ctx, reference)
      requireConfirmation(ctx, `Excluir a varredura “${current.name}” e todo o histórico dela?`)
      const result = await ctx.client.delete(`/api/sweeps/${encodeURIComponent(current.id)}`)
      ctx.emit(result, result.removed ? `Varredura “${current.name}” excluída.` : 'Varredura não encontrada.')
      return
    }
    if (sub === 'run') {
      const reference = requireArg(ctx.positionals, 2, 'Informe a varredura: argos sweeps run "nome"')
      const current = await loadSweepByRef(ctx, reference)
      let run = await ctx.client.post(`/api/sweeps/${encodeURIComponent(current.id)}/run`, undefined, { timeout: 30000 })
      if (booleanFlag(ctx.flags, 'wait')) {
        run = await waitForRun(ctx.client, run.id, {
          onProgress: (currentRun) => {
            if (ctx.json || ctx.quiet) return
            const done = currentRun.items.filter((item) => item.status === 'done').length
            const failed = currentRun.items.filter((item) => item.status === 'error').length
            process.stderr.write(`\r${currentRun.status} · ${done} ok · ${failed} erro(s)   `)
          },
        })
        if (!ctx.json && !ctx.quiet) process.stderr.write('\n')
      }
      if (ctx.json) { ctx.emit({ sweep: current, run }, ''); return }
      if (run.status === 'error' || (run.summary?.failed ?? 0) > 0) process.exitCode = 1
      ctx.emit({ sweep: current, run }, booleanFlag(ctx.flags, 'wait')
        ? printRun(run, ctx)
        : `Execução iniciada: ${run.id}\nAcompanhe com: argos sweeps run-show ${run.id}${run.status === 'running' ? ' --wait' : ''}`)
      return
    }
    if (sub === 'runs') {
      const limit = numberFlag(ctx.flags, 'limit', 30)
      const result = await ctx.client.get(`/api/sweeps/runs?limit=${limit}`)
      if (ctx.json) { ctx.emit(result, ''); return }
      if (result.runs.length === 0) { ctx.emit(result, 'Nenhuma execução registrada.'); return }
      ctx.emit(result, table(result.runs, [
        { key: 'id', label: 'ID', format: (row) => row.id.slice(0, 8) },
        { key: 'sweepName', label: 'VARREDURA', maxWidth: 24 },
        { key: 'status', label: 'STATUS' },
        { key: 'trigger', label: 'DISPARO' },
        { key: 'startedAt', label: 'INÍCIO', format: (row) => formatDateTime(row.startedAt) },
        { key: 'finishedAt', label: 'FIM', format: (row) => formatDateTime(row.finishedAt) },
        { key: 'summary', label: 'RESUMO', format: (row) => row.summary ? `${row.summary.done} ok · ${row.summary.failed} erro(s)` : '—' },
      ], { color: ctx.color }))
      return
    }
    if (sub === 'run-show' || sub === 'run-view') {
      const reference = requireArg(ctx.positionals, 2, 'Informe o id da execução: argos sweeps run-show <id>')
      const id = await resolveRunId(ctx, reference)
      let run = await ctx.client.get(`/api/sweeps/runs/${encodeURIComponent(id)}`)
      if (booleanFlag(ctx.flags, 'wait') && run.status === 'running') {
        run = await waitForRun(ctx.client, run.id, {
          onProgress: (currentRun) => {
            if (ctx.json || ctx.quiet) return
            process.stderr.write(`\r${currentRun.status}   `)
          },
        })
        if (!ctx.json && !ctx.quiet) process.stderr.write('\n')
      }
      ctx.emit(run, printRun(run, ctx))
      return
    }
    if (sub === 'cancel') {
      const reference = requireArg(ctx.positionals, 2, 'Informe o id da execução: argos sweeps cancel <id>')
      const id = await resolveRunId(ctx, reference)
      const run = await ctx.client.post(`/api/sweeps/runs/${encodeURIComponent(id)}/cancel`)
      ctx.emit(run, `Execução ${run.id.slice(0, 8)} cancelada (itens pendentes ignorados).`)
      return
    }
    throw new CliError(`Subcomando de varreduras desconhecido: ${sub}`, { code: 'usage' })
  },

  async webhooks(ctx) {
    const sub = ctx.positionals[1] ?? 'list'
    if (sub === 'serve') {
      const script = path.join(PACKAGE_ROOT, 'scripts', 'agent-webhook-receiver.mjs')
      const port = numberFlag(ctx.flags, 'port', 8790)
      if (!ctx.json && !ctx.quiet) process.stdout.write(`Iniciando o receptor de webhooks em http://127.0.0.1:${port} …\n`)
      await runForeground(script, [], { ARGOS_WEBHOOK_PORT: String(port) })
      return
    }
    if (sub === 'list' || sub === 'ls') {
      const result = await ctx.client.get('/api/webhooks')
      if (ctx.json) { ctx.emit(result, ''); return }
      if (result.webhooks.length === 0) { ctx.emit(result, 'Nenhum webhook cadastrado.'); return }
      ctx.emit(result, table(result.webhooks, [
        { key: 'name', label: 'NOME', maxWidth: 22 },
        { key: 'url', label: 'URL', maxWidth: 48 },
        { key: 'enabled', label: 'STATUS', format: (row) => row.enabled ? 'ativo' : 'pausado' },
        { key: 'events', label: 'EVENTOS', maxWidth: 30, format: (row) => row.events.join(', ') },
        { key: 'lastStatus', label: 'ÚLTIMO', format: (row) => row.lastStatus ?? '—' },
        { key: 'lastDeliveryAt', label: 'ENTREGA', format: (row) => formatDateTime(row.lastDeliveryAt) },
      ], { color: ctx.color }))
      return
    }
    if (sub === 'show') {
      const reference = requireArg(ctx.positionals, 2, 'Informe o webhook: argos webhooks show "nome"')
      const webhook = await loadWebhookByRef(ctx, reference)
      ctx.emit(webhook, [
        heading(`Webhook: ${webhook.name}`, ctx.color),
        keyValue([
          ['ID', webhook.id],
          ['URL', webhook.url],
          ['Status', webhook.enabled ? 'ativo' : 'pausado'],
          ['Eventos', webhook.events.join(', ')],
          ['Última entrega', formatDateTime(webhook.lastDeliveryAt)],
          ['Último status', webhook.lastStatus ?? '—'],
          ['Último erro', webhook.lastError ?? '—'],
        ], ctx.color),
      ].join('\n'))
      return
    }
    if (sub === 'create' || sub === 'new') {
      const input = buildWebhookInput(ctx)
      const webhook = await ctx.client.post('/api/webhooks', input)
      ctx.emit(webhook, `Webhook “${webhook.name}” criado (${webhook.id}).`)
      return
    }
    if (sub === 'edit' || sub === 'update') {
      const reference = requireArg(ctx.positionals, 2, 'Informe o webhook: argos webhooks edit "nome" --url ...')
      const current = await loadWebhookByRef(ctx, reference)
      const input = buildWebhookInput(ctx, current)
      const webhook = await ctx.client.put(`/api/webhooks/${encodeURIComponent(current.id)}`, input)
      ctx.emit(webhook, `Webhook “${webhook.name}” atualizado.`)
      return
    }
    if (sub === 'enable' || sub === 'disable') {
      const reference = requireArg(ctx.positionals, 2, `Informe o webhook: argos webhooks ${sub} "nome"`)
      const current = await loadWebhookByRef(ctx, reference)
      const webhook = await ctx.client.put(`/api/webhooks/${encodeURIComponent(current.id)}`, { ...current, enabled: sub === 'enable' })
      ctx.emit(webhook, `Webhook “${webhook.name}” ${sub === 'enable' ? 'ativado' : 'pausado'}.`)
      return
    }
    if (sub === 'delete' || sub === 'remove' || sub === 'rm') {
      const reference = requireArg(ctx.positionals, 2, 'Informe o webhook: argos webhooks delete "nome" --yes')
      const current = await loadWebhookByRef(ctx, reference)
      requireConfirmation(ctx, `Excluir o webhook “${current.name}”?`)
      const result = await ctx.client.delete(`/api/webhooks/${encodeURIComponent(current.id)}`)
      ctx.emit(result, result.removed ? `Webhook “${current.name}” excluído.` : 'Webhook não encontrado.')
      return
    }
    if (sub === 'test') {
      const reference = requireArg(ctx.positionals, 2, 'Informe o webhook: argos webhooks test "nome"')
      const current = await loadWebhookByRef(ctx, reference)
      const result = await ctx.client.post(`/api/webhooks/${encodeURIComponent(current.id)}/test`, undefined, { timeout: 30000 })
      if (!result.ok) process.exitCode = 1
      if (ctx.json) { ctx.emit({ webhook: current, ...result }, ''); return }
      ctx.emit({ webhook: current, ...result }, result.ok
        ? `${ctx.color.green('✔')} Webhook “${current.name}” respondeu HTTP ${result.status}.`
        : `${ctx.color.red('✖')} Webhook “${current.name}” respondeu HTTP ${result.status}.`)
      return
    }
    throw new CliError(`Subcomando de webhooks desconhecido: ${sub}`, { code: 'usage' })
  },
}
