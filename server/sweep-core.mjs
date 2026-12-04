import { normalizeLimit, normalizeUsername } from './scan-core.mjs'

export const RECURRENCES = ['once', 'daily', 'weekly']
export const WEBHOOK_EVENTS = ['started', 'error', 'finished']

export function parseClock(value) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value ?? '').trim())
  if (!match) return null
  return { hours: Number(match[1]), minutes: Number(match[2]), value: `${match[1]}:${match[2]}` }
}

export function normalizeSweepInput(input = {}) {
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 80) : ''
  if (!name) throw new Error('Dê um nome para a varredura.')

  const recurrence = RECURRENCES.includes(input.recurrence) ? input.recurrence : 'once'
  let weekdays = []
  if (recurrence === 'weekly') {
    weekdays = Array.isArray(input.weekdays)
      ? [...new Set(input.weekdays.map((day) => Number(day)).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort((a, b) => a - b)
      : []
    if (weekdays.length === 0) throw new Error('Escolha pelo menos um dia da semana.')
  }

  const rawItems = Array.isArray(input.items) ? input.items : []
  const items = []
  const byHandle = new Map()
  for (const raw of rawItems) {
    const handle = normalizeUsername(raw?.handle)
    if (!handle) throw new Error('Cada item precisa de um @ válido.')
    const clock = parseClock(raw?.time)
    if (!clock) throw new Error(`Informe um horário válido para @${handle} (HH:MM).`)
    const existing = byHandle.get(handle)
    if (existing) {
      if (clock.value < existing.time) existing.time = clock.value
      continue
    }
    const item = { handle, time: clock.value, limit: normalizeLimit(raw?.limit) }
    byHandle.set(handle, item)
    items.push(item)
  }
  if (items.length === 0) throw new Error('Adicione pelo menos um perfil à varredura.')
  items.sort((a, b) => a.time.localeCompare(b.time) || a.handle.localeCompare(b.handle))

  return {
    name,
    enabled: input.enabled !== false,
    recurrence,
    weekdays,
    items,
  }
}

export function sweepStartTime(items) {
  return Array.isArray(items) && items.length > 0 ? items.map((item) => item.time).sort()[0] : null
}

export function sweepEndTime(items) {
  return Array.isArray(items) && items.length > 0 ? items.map((item) => item.time).sort().at(-1) : null
}

function atClock(date, clock) {
  const value = new Date(date)
  value.setHours(clock.hours, clock.minutes, 0, 0)
  return value
}

export function nextOccurrence({ recurrence, weekdays = [], items }, from = Date.now()) {
  const start = sweepStartTime(items)
  const clock = parseClock(start)
  if (!clock) return null
  const base = new Date(from)

  if (recurrence === 'daily' || recurrence === 'once') {
    const today = atClock(base, clock)
    if (today.getTime() > from) return today.getTime()
    const tomorrow = new Date(base)
    tomorrow.setDate(tomorrow.getDate() + 1)
    return atClock(tomorrow, clock).getTime()
  }

  if (recurrence === 'weekly') {
    for (let offset = 0; offset <= 8; offset += 1) {
      const day = new Date(base)
      day.setDate(day.getDate() + offset)
      if (!weekdays.includes(day.getDay())) continue
      const candidate = atClock(day, clock)
      if (candidate.getTime() > from) return candidate.getTime()
    }
  }

  return null
}

export function computeRunSchedule(items, scheduledFor) {
  const date = new Date(scheduledFor)
  return [...items]
    .sort((a, b) => a.time.localeCompare(b.time) || a.handle.localeCompare(b.handle))
    .map((item) => {
      const clock = parseClock(item.time)
      const value = atClock(date, clock)
      return {
        itemId: item.id ?? null,
        handle: item.handle,
        time: item.time,
        limit: item.limit,
        scheduledAt: value.getTime(),
      }
    })
}

export function manualRunSchedule(items, from = Date.now()) {
  return [...items]
    .sort((a, b) => a.time.localeCompare(b.time) || a.handle.localeCompare(b.handle))
    .map((item, index) => ({
      itemId: item.id ?? null,
      handle: item.handle,
      time: item.time,
      limit: item.limit,
      scheduledAt: from + index * 1500,
    }))
}

function toSet(value) {
  return new Set(Array.isArray(value) ? value : [])
}

function difference(left, right) {
  return [...left].filter((item) => !right.has(item)).sort((a, b) => a.localeCompare(b))
}

export function summarizeChange({ handle, before, after, previousLists, lists, truncated = false, limitedByInstagram = false }) {
  const oldFollowers = toSet(previousLists?.followers)
  const oldFollowing = toSet(previousLists?.following)
  const newFollowers = toSet(lists?.followers)
  const newFollowing = toSet(lists?.following)
  const oldMutuals = new Set([...oldFollowers].filter((item) => oldFollowing.has(item)))
  const newMutuals = new Set([...newFollowers].filter((item) => newFollowing.has(item)))

  return {
    handle,
    snapshotKey: after.snapshotKey,
    capturedAt: after.capturedAt,
    firstSnapshot: !before,
    before: before
      ? {
        capturedAt: before.capturedAt,
        followers: before.followersCount,
        following: before.followingCount,
        mutuals: oldMutuals.size,
      }
      : null,
    after: {
      capturedAt: after.capturedAt,
      followers: after.followersCount,
      following: after.followingCount,
      mutuals: newMutuals.size,
    },
    truncated: Boolean(truncated),
    limitedByInstagram: Boolean(limitedByInstagram),
    newFollowers: before ? difference(newFollowers, oldFollowers) : [],
    lostFollowers: before ? difference(oldFollowers, newFollowers) : [],
    newFollowing: before ? difference(newFollowing, oldFollowing) : [],
    stoppedFollowing: before ? difference(oldFollowing, newFollowing) : [],
    newMutuals: before ? difference(newMutuals, oldMutuals) : [],
    lostMutuals: before ? difference(oldMutuals, newMutuals) : [],
  }
}

function plural(count, singular, pluralForm) {
  return `${count} ${count === 1 ? singular : pluralForm}`
}

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('pt-BR')
}

function delta(before, after) {
  const change = Number(after ?? 0) - Number(before ?? 0)
  if (change === 0) return 'sem mudança'
  return `${change > 0 ? '+' : '−'}${formatNumber(Math.abs(change))}`
}

function listHandles(handles) {
  return handles.length === 0 ? '—' : handles.map((handle) => `@${handle}`).join(', ')
}

function formatItemMarkdown(item) {
  const summary = item.summary
  if (!summary || !summary.after) {
    return [`### @${item.handle}`, item.error ? `- Erro: ${item.error}` : '- Sem resumo.'].join('\n')
  }
  const before = summary.before
  const after = summary.after
  const newFollowers = Array.isArray(summary.newFollowers) ? summary.newFollowers : []
  const lostFollowers = Array.isArray(summary.lostFollowers) ? summary.lostFollowers : []
  const newFollowing = Array.isArray(summary.newFollowing) ? summary.newFollowing : []
  const stoppedFollowing = Array.isArray(summary.stoppedFollowing) ? summary.stoppedFollowing : []
  const newMutuals = Array.isArray(summary.newMutuals) ? summary.newMutuals : []
  const lostMutuals = Array.isArray(summary.lostMutuals) ? summary.lostMutuals : []
  const lines = [`### @${item.handle}`]
  if (summary.firstSnapshot || !before) {
    lines.push(`- Primeira verificação: ${formatNumber(after.followers)} seguidores · ${formatNumber(after.following)} seguindo · ${formatNumber(after.mutuals)} mútuos`)
  } else {
    lines.push(`- Seguidores: ${formatNumber(before.followers)} → ${formatNumber(after.followers)} (${delta(before.followers, after.followers)})`)
    lines.push(`- Seguindo: ${formatNumber(before.following)} → ${formatNumber(after.following)} (${delta(before.following, after.following)})`)
    lines.push(`- Mútuos: ${formatNumber(before.mutuals)} → ${formatNumber(after.mutuals)} (${delta(before.mutuals, after.mutuals)})`)
  }
  if (newFollowers.length) lines.push(`- Novos seguidores: ${listHandles(newFollowers)}`)
  if (lostFollowers.length) lines.push(`- Saíram dos seguidores: ${listHandles(lostFollowers)}`)
  if (newFollowing.length) lines.push(`- Passou a seguir: ${listHandles(newFollowing)}`)
  if (stoppedFollowing.length) lines.push(`- Deixou de seguir: ${listHandles(stoppedFollowing)}`)
  if (newMutuals.length) lines.push(`- Novos mútuos: ${listHandles(newMutuals)}`)
  if (lostMutuals.length) lines.push(`- Mútuos perdidos: ${listHandles(lostMutuals)}`)
  if (summary.truncated || summary.limitedByInstagram) lines.push('- ⚠️ Lista parcial nesta verificação.')
  return lines.join('\n')
}

export function formatRunMarkdown({ sweep, run, items, event = 'finished', error = '' }) {
  const started = run.startedAt ? new Date(run.startedAt) : null
  const finished = run.finishedAt ? new Date(run.finishedAt) : null
  const duration = started && finished ? Math.max(0, Math.round((finished.getTime() - started.getTime()) / 1000)) : null
  const title = event === 'started'
    ? `Varredura “${sweep.name}” começou`
    : event === 'error'
      ? `Erro na varredura “${sweep.name}”`
      : `Varredura “${sweep.name}” — ${run.status === 'done' ? 'concluída' : run.status === 'partial' ? 'concluída com erros' : run.status === 'cancelled' ? 'cancelada' : 'falhou'}`

  const lines = [`## ${title}`]
  lines.push(`- Início: ${started ? started.toLocaleString('pt-BR') : '—'}`)
  if (finished) lines.push(`- Fim: ${finished.toLocaleString('pt-BR')}${duration === null ? '' : ` · ${plural(duration, 'segundo', 'segundos')}`}`)
  lines.push(`- Disparo: ${run.trigger === 'manual' ? 'manual' : 'agendado'}`)
  const done = items.filter((item) => item.status === 'done').length
  const failed = items.filter((item) => item.status === 'error').length
  const skipped = items.filter((item) => item.status === 'skipped').length
  lines.push(`- Perfis: ${items.length} · ${done} ok · ${failed} erro${failed === 1 ? '' : 's'}${skipped ? ` · ${skipped} ignorado${skipped === 1 ? '' : 's'}` : ''}`)
  if (error) lines.push(`- Erro: ${error}`)
  lines.push('')
  if (event !== 'started') {
    for (const item of items) {
      lines.push(formatItemMarkdown(item))
      lines.push('')
    }
  } else {
    lines.push('### Programação')
    for (const item of items) {
      const at = item.scheduledAt ? new Date(item.scheduledAt) : null
      lines.push(`- ${at ? at.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : item.time} · @${item.handle}`)
    }
  }
  return lines.join('\n').trim()
}

export function buildRunSummary(items) {
  const total = items.length
  const done = items.filter((item) => item.status === 'done').length
  const failed = items.filter((item) => item.status === 'error').length
  const skipped = items.filter((item) => item.status === 'skipped').length
  return {
    total,
    done,
    failed,
    skipped,
    status: failed === 0 ? 'done' : done === 0 ? 'error' : 'partial',
  }
}

export function webhookPayload({ event, sweep, run, items = [], item = null, error = '' }) {
  const text = formatRunMarkdown({ sweep, run, items, event, error })
  return {
    event: `sweep.${event}`,
    sentAt: new Date().toISOString(),
    sweep: { id: sweep.id, name: sweep.name, recurrence: sweep.recurrence },
    run: {
      id: run.id,
      status: run.status,
      trigger: run.trigger,
      scheduledFor: run.scheduledFor ?? null,
      startedAt: run.startedAt ?? null,
      finishedAt: run.finishedAt ?? null,
    },
    item: item
      ? { handle: item.handle, status: item.status, error: item.error ?? null }
      : null,
    error: error || null,
    summary: run.summary ?? null,
    text,
  }
}
