import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { CliError, waitForScan } from '../lib/client.mjs'
import { PACKAGE_ROOT } from '../lib/package.mjs'
import { runForeground } from '../lib/process.mjs'
import { booleanFlag, listFlag, numberFlag, parseDurationDays, parseSince, requireArg, splitHandles, stringFlag } from '../lib/args.mjs'
import { formatDateTime, formatNumber, heading, keyValue, table, truncate } from '../lib/format.mjs'

function latestByAccount(archive) {
  const map = new Map()
  for (const snapshot of archive.snapshots ?? []) {
    const current = map.get(snapshot.accountHandle)
    if (!current || snapshot.capturedAt > current.capturedAt) map.set(snapshot.accountHandle, snapshot)
  }
  return map
}

function difference(left, right) {
  return [...left].filter((item) => !right.has(item)).sort((a, b) => a.localeCompare(b))
}

function countMutuals(followers, following) {
  const followingSet = new Set(following)
  return new Set(followers.filter((handle) => followingSet.has(handle)))
}

function scanChange(previousLists, followers, following) {
  const oldFollowers = new Set(previousLists?.followers ?? [])
  const oldFollowing = new Set(previousLists?.following ?? [])
  const newFollowers = new Set(followers)
  const newFollowing = new Set(following)
  const oldMutuals = countMutuals([...oldFollowers], [...oldFollowing])
  const newMutuals = countMutuals(followers, following)
  const after = { followers: newFollowers.size, following: newFollowing.size, mutuals: newMutuals.size }
  if (!previousLists) {
    return { before: null, after, newFollowers: [], lostFollowers: [], newFollowing: [], stoppedFollowing: [], newMutuals: [], lostMutuals: [] }
  }
  return {
    before: { followers: oldFollowers.size, following: oldFollowing.size, mutuals: oldMutuals.size },
    after,
    newFollowers: difference(newFollowers, oldFollowers),
    lostFollowers: difference(oldFollowers, newFollowers),
    newFollowing: difference(newFollowing, oldFollowing),
    stoppedFollowing: difference(oldFollowing, newFollowing),
    newMutuals: difference(newMutuals, oldMutuals),
    lostMutuals: difference(oldMutuals, newMutuals),
  }
}

async function fetchPreviousLists(client, handle) {
  try {
    const archive = await client.get('/api/archive')
    const previous = (archive.snapshots ?? [])
      .filter((snapshot) => snapshot.accountHandle === handle)
      .sort((a, b) => b.capturedAt - a.capturedAt)[0]
    if (!previous) return { previous: null, lists: null }
    return { previous, lists: await client.get(`/api/archive/lists/${encodeURIComponent(previous.snapshotKey)}`) }
  } catch {
    return { previous: null, lists: null }
  }
}

function printDiff(change, color) {
  const arrow = '→'
  const lines = []
  if (!change.before) lines.push('Primeira verificação: sem diff anterior.')
  else {
    lines.push(`Seguidores: ${formatNumber(change.before.followers)} ${arrow} ${formatNumber(change.after.followers)} (${formatNumber(change.after.followers - change.before.followers)})`)
    lines.push(`Seguindo:   ${formatNumber(change.before.following)} ${arrow} ${formatNumber(change.after.following)} (${formatNumber(change.after.following - change.before.following)})`)
    lines.push(`Mútuos:     ${formatNumber(change.before.mutuals)} ${arrow} ${formatNumber(change.after.mutuals)} (${formatNumber(change.after.mutuals - change.before.mutuals)})`)
  }
  const add = (label, values, tone) => {
    if (values.length === 0) return
    const text = values.slice(0, 12).map((handle) => `@${handle}`).join(', ') + (values.length > 12 ? ` +${values.length - 12}` : '')
    lines.push(`${tone === 'up' ? '+' : '−'} ${label}: ${text}`)
  }
  add('novos seguidores', change.newFollowers, 'up')
  add('saíram dos seguidores', change.lostFollowers, 'down')
  add('passou a seguir', change.newFollowing, 'up')
  add('deixou de seguir', change.stoppedFollowing, 'down')
  add('novos mútuos', change.newMutuals, 'up')
  add('mútuos perdidos', change.lostMutuals, 'down')
  return lines.join('\n')
}

async function persistScan(ctx, handle, result, previousLists) {
  const previous = previousLists === undefined ? await fetchPreviousLists(ctx.client, handle) : { lists: previousLists }
  const snapshot = await ctx.client.post('/api/archive/snapshots', {
    handle,
    followers: result.followers,
    following: result.following,
    sourceFiles: ['cli'],
    truncated: result.truncated,
    limitedByInstagram: result.limitedByInstagram,
    userId: result.profile.userId,
  }, { timeout: 120000 })
  return { snapshot, change: result.truncated || result.limitedByInstagram ? null : scanChange(previous.lists, result.followers, result.following) }
}

function scanJobText(ctx, job, { snapshot = null, change = null } = {}) {
  if (job.status === 'running') {
    const progress = job.progress ?? {}
    return [
      `${ctx.color.yellow('…')} @${job.username ?? 'perfil'} em andamento`,
      `Etapa: ${progress.stage ?? '—'} · ${formatNumber(progress.followers ?? 0)} seguidores · ${formatNumber(progress.following ?? 0)} seguindo`,
      progress.message ?? '',
      `Job: ${job.id}`,
    ].filter(Boolean).join('\n')
  }
  if (job.status === 'error' || !job.result) {
    return [
      `${ctx.color.red('✖')} @${job.username ?? 'perfil'} falhou`,
      job.error?.message ?? 'A verificação não terminou.',
      `Job: ${job.id}`,
    ].join('\n')
  }
  const result = job.result
  const handle = result.profile.username || job.username
  const lines = [
    `${ctx.color.green('✔')} @${handle} verificado${result.durationMs ? ` em ${Math.round(result.durationMs / 1000)}s` : ''}`,
    `Seguidores: ${formatNumber(result.followers.length)} · Seguindo: ${formatNumber(result.following.length)}${result.truncated ? ' · lista parcial' : ''}`,
  ]
  if (snapshot) lines.push(`Snapshot salvo: ${snapshot.snapshotKey.slice(0, 12)}…`)
  if (result.truncated || result.limitedByInstagram) lines.push('Lista parcial: o diff contra a verificação anterior foi omitido.')
  if (change) lines.push('', printDiff(change))
  return lines.join('\n')
}

async function scanExistingJob(ctx, mode, jobId) {
  let job = await ctx.client.get(`/api/scan/${encodeURIComponent(jobId)}`)
  if (mode === 'wait' && job.status === 'running') {
    job = await waitForScan(ctx.client, jobId, {
      onProgress: (current) => {
        if (!ctx.json && !ctx.quiet) process.stderr.write(`\r${current.progress?.message ?? current.status} (${current.progress?.followers ?? 0}/${current.progress?.following ?? 0})   `)
      },
    })
    if (!ctx.json && !ctx.quiet) process.stderr.write('\n')
  }
  if (mode === 'wait' && job.status === 'error') {
    throw new CliError(job.error?.message ?? 'A verificação falhou.', { code: job.error?.code ?? 'scan_failed' })
  }
  let snapshot = null
  let change = null
  if (mode === 'wait' && job.status === 'done' && job.result && !booleanFlag(ctx.flags, 'no-save')) {
    const saved = await persistScan(ctx, job.result.profile.username || job.username, job.result)
    snapshot = saved.snapshot
    change = saved.change
  }
  const data = { job, snapshot, change }
  ctx.emit(data, scanJobText(ctx, job, { snapshot, change }))
}

export const dataCommands = {
  async status(ctx) {
    const [health, connection, archive, favorites, archived, alerts, radar, rules, cases, sweeps, webhooks] = await Promise.all([
      ctx.client.get('/api/health'),
      ctx.client.get('/api/connection'),
      ctx.client.get('/api/archive'),
      ctx.client.get('/api/favorites'),
      ctx.client.get('/api/archived'),
      ctx.client.get('/api/alerts'),
      ctx.client.get('/api/radar'),
      ctx.client.get('/api/rules'),
      ctx.client.get('/api/cases'),
      ctx.client.get('/api/sweeps'),
      ctx.client.get('/api/webhooks'),
    ])
    const activeSweeps = sweeps.sweeps.filter((sweep) => sweep.enabled)
    const alertList = alerts.alerts ?? []
    const data = {
      api: ctx.client.baseUrl,
      health,
      connection,
      accounts: archive.accounts.length,
      snapshots: archive.snapshots.length,
      favorites: favorites.favorites.length,
      archived: archived.archived.length,
      alerts: { total: alertList.length, danger: alertList.filter((alert) => alert.level === 'danger').length, attention: alertList.filter((alert) => alert.level === 'attention').length },
      radar: radar.handles.length,
      rules: rules.rules.length,
      cases: cases.cases.length,
      sweeps: { total: sweeps.sweeps.length, active: activeSweeps.length },
      webhooks: { total: webhooks.webhooks.length, active: webhooks.webhooks.filter((webhook) => webhook.enabled).length },
    }
    ctx.emit(data, [
      heading('Argos', ctx.color),
      keyValue([
        ['API', ctx.client.baseUrl],
        ['Sessão', connection.connected ? `${connection.source ?? 'ativa'} · ${connection.cookieCount} cookies` : 'desconectada'],
        ['Arquivo', `${formatNumber(data.accounts)} perfis · ${formatNumber(data.snapshots)} verificações`],
        ['Favoritos', formatNumber(data.favorites)],
        ['Arquivados', formatNumber(data.archived)],
        ['Alertas', `${alertList.length} (${data.alerts.danger} perigo · ${data.alerts.attention} atenção)`],
        ['Radar', formatNumber(data.radar)],
        ['Regras', formatNumber(data.rules)],
        ['Casos', formatNumber(data.cases)],
        ['Varreduras', `${sweeps.sweeps.length} (${activeSweeps.length} ativas)`],
        ['Webhooks', `${data.webhooks.total} (${data.webhooks.active} ativos)`],
      ], ctx.color),
    ].join('\n'))
  },

  async doctor(ctx) {
    const checks = []
    try {
      await ctx.client.get('/api/health')
      checks.push({ name: 'API', ok: true, required: true, detail: ctx.client.baseUrl })
    } catch (error) {
      checks.push({ name: 'API', ok: false, required: true, detail: error.message })
    }
    try {
      const connection = await ctx.client.get('/api/connection')
      checks.push({ name: 'Instagram', ok: Boolean(connection.connected), required: true, detail: connection.connected ? `${connection.source} · ${connection.cookieCount} cookies` : connection.message })
    } catch (error) {
      checks.push({ name: 'Instagram', ok: false, required: true, detail: error.message })
    }
    try {
      const archive = await ctx.client.get('/api/archive')
      checks.push({ name: 'Arquivo', ok: archive.accounts.length > 0, required: true, detail: `${archive.accounts.length} perfis · ${archive.snapshots.length} verificações` })
    } catch (error) {
      checks.push({ name: 'Arquivo', ok: false, required: true, detail: error.message })
    }
    try {
      const response = await fetch('http://127.0.0.1:8790/health', { signal: AbortSignal.timeout(1500) })
      checks.push({ name: 'Receptor de webhooks', ok: response.ok, required: false, detail: response.ok ? 'online em 127.0.0.1:8790' : `HTTP ${response.status}` })
    } catch {
      checks.push({ name: 'Receptor de webhooks', ok: false, required: false, detail: 'offline (rode npm run webhooks)' })
    }
    try {
      const webhooks = await ctx.client.get('/api/webhooks')
      const active = webhooks.webhooks.filter((webhook) => webhook.enabled)
      checks.push({ name: 'Webhooks', ok: active.length > 0, required: false, detail: `${active.length} ativos de ${webhooks.webhooks.length}` })
    } catch (error) {
      checks.push({ name: 'Webhooks', ok: false, required: false, detail: error.message })
    }
    const ok = checks.filter((check) => check.required).every((check) => check.ok)
    const healthy = checks.every((check) => check.ok)
    ctx.emit({ ok, healthy, checks }, checks.map((check) => {
      const symbol = check.ok ? ctx.color.green('✔') : check.required ? ctx.color.red('✖') : ctx.color.yellow('!')
      const suffix = !check.ok && !check.required ? ' (opcional)' : ''
      return `${symbol} ${check.name}: ${check.detail}${suffix}`
    }).join('\n'))
    if (!ok) process.exitCode = 1
  },

  async connection(ctx) {
    const sub = ctx.positionals[1] ?? 'status'
    if (sub === 'status') {
      const connection = await ctx.client.get('/api/connection')
      ctx.emit(connection, [
        `Sessão: ${connection.connected ? ctx.color.green('conectada') : ctx.color.red('desconectada')}`,
        `Origem: ${connection.source ?? '—'}`,
        `Cookies: ${connection.cookieCount}`,
        `Mensagem: ${connection.message}`,
      ].join('\n'))
      return
    }
    if (sub === 'detect') {
      const connection = await ctx.client.post('/api/connection/detect')
      ctx.emit(connection, `Sessão: ${connection.connected ? 'conectada' : 'desconectada'} · ${connection.message}`)
      return
    }
    if (sub === 'manual') {
      const cookie = stringFlag(ctx.flags, 'cookie') || stringFlag(ctx.flags, 'sessionid')
      const csrf = stringFlag(ctx.flags, 'csrf') || stringFlag(ctx.flags, 'csrf-token')
      if (!cookie) throw new CliError('Informe --cookie <sessionid> ou --sessionid <sessionid>.')
      const connection = await ctx.client.post('/api/connection/manual', { cookie, csrfToken: csrf, browser: stringFlag(ctx.flags, 'browser', 'firefox') })
      ctx.emit(connection, `Sessão manual salva. ${connection.message}`)
      return
    }
    if (sub === 'clear') {
      const connection = await ctx.client.delete('/api/connection/manual')
      ctx.emit(connection, `Sessão manual removida. ${connection.message}`)
      return
    }
    throw new CliError(`Subcomando de conexão desconhecido: ${sub}`)
  },

  async scan(ctx) {
    const target = ctx.positionals[1]
    if (target === 'status' || target === 'wait' || target === 'result') {
      const jobId = ctx.positionals[2]
      if (!jobId) throw new CliError(`Informe o jobId: argos scan ${target} <jobId>`, { code: 'usage' })
      return scanExistingJob(ctx, target, jobId)
    }
    const handle = String(requireArg(ctx.positionals, 1, 'Informe o @ do perfil: argos scan @perfil')).replace(/^@+/, '').toLowerCase()
    const limit = numberFlag(ctx.flags, 'limit', 5000)
    const noSave = booleanFlag(ctx.flags, 'no-save')
    const noWait = booleanFlag(ctx.flags, 'no-wait')
    const previous = noSave ? { previous: null, lists: null } : await fetchPreviousLists(ctx.client, handle)
    const started = await ctx.client.post('/api/scan', { username: handle, limit }, { timeout: 20000 })
    if (noWait) {
      ctx.emit(started, `Verificação iniciada: ${started.jobId}\nAcompanhe com: argos scan wait ${started.jobId}`)
      return
    }
    const job = await waitForScan(ctx.client, started.jobId, {
      onProgress: (current) => {
        if (!ctx.json && !ctx.quiet) process.stderr.write(`\r${current.progress?.message ?? current.status} (${current.progress?.followers ?? 0}/${current.progress?.following ?? 0})   `)
      },
    })
    if (!ctx.json && !ctx.quiet) process.stderr.write('\n')
    if (job.status !== 'done' || !job.result) throw new CliError(job.error?.message ?? 'A verificação falhou.', { code: job.error?.code ?? 'scan_failed' })
    const result = job.result
    const resolvedHandle = result.profile.username || handle
    let snapshot = null
    let change = null
    if (!noSave) {
      const saved = await persistScan(ctx, resolvedHandle, result, previous.lists)
      snapshot = saved.snapshot
      change = saved.change
    }
    const data = { job, snapshot, change, profile: result.profile }
    ctx.emit(data, scanJobText(ctx, job, { snapshot, change }))
  },

  async profiles(ctx) {
    const sub = ctx.positionals[1] ?? 'list'
    const known = ['list', 'add', 'remove', 'archive', 'unarchive', 'favorite', 'unfavorite', 'flag', 'unflag', 'show', 'history']
    if (!known.includes(sub)) {
      throw new CliError(`Subcomando de perfis desconhecido: ${sub}. Use list, add, remove, archive, favorite, flag, show ou history.`, { code: 'usage' })
    }
    if (sub === 'list') {
      const [archive, favorites, archived, alerts] = await Promise.all([
        ctx.client.get('/api/archive'),
        ctx.client.get('/api/favorites'),
        ctx.client.get('/api/archived'),
        ctx.client.get('/api/alerts'),
      ])
      const latest = latestByAccount(archive)
      const favoriteSet = new Set(favorites.favorites)
      const archivedSet = new Set(archived.archived)
      const alertMap = new Map(alerts.alerts.map((alert) => [alert.handle, alert]))
      const rows = archive.accounts
        .filter((account) => booleanFlag(ctx.flags, 'all') || !archivedSet.has(account.handle))
        .map((account) => {
          const snapshot = latest.get(account.handle)
          const alert = alertMap.get(account.handle)
          return {
            handle: account.handle,
            followers: snapshot?.followersCount ?? null,
            following: snapshot?.followingCount ?? null,
            favorite: favoriteSet.has(account.handle),
            alert: alert?.level === 'danger' ? 'perigo' : alert ? 'atenção' : '',
            status: archivedSet.has(account.handle) ? 'arquivado' : account.private ? 'privado' : 'ativo',
            capturedAt: snapshot?.capturedAt ?? null,
          }
        })
        .sort((a, b) => (b.capturedAt ?? 0) - (a.capturedAt ?? 0) || a.handle.localeCompare(b.handle))
      const data = { accounts: rows }
      if (ctx.json) { ctx.emit(data, ''); return }
      if (rows.length === 0) { ctx.emit(data, 'Nenhum perfil encontrado.'); return }
      ctx.emit(data, table(rows, [
        { key: 'handle', label: 'HANDLE', format: (row) => `@${row.handle}` },
        { key: 'followers', label: 'SEGUIDORES', align: 'right', format: (row) => formatNumber(row.followers) },
        { key: 'following', label: 'SEGUINDO', align: 'right', format: (row) => formatNumber(row.following) },
        { key: 'favorite', label: 'FAV', format: (row) => row.favorite ? '★' : '' },
        { key: 'alert', label: 'ALERTA', format: (row) => row.alert ? row.alert : '' },
        { key: 'status', label: 'STATUS', format: (row) => row.status },
        { key: 'capturedAt', label: 'ÚLTIMA', format: (row) => formatDateTime(row.capturedAt) },
      ], { color: ctx.color }))
      return
    }
    if (sub === 'add') {
      const handle = requireArg(ctx.positionals, 2, 'Informe o @: argos profiles add @perfil')
      const profile = await ctx.client.post('/api/archive/manual-profiles', { handle, private: !booleanFlag(ctx.flags, 'public') })
      ctx.emit(profile, `@${profile.handle} adicionado${profile.private ? ' como privado' : ''}.`)
      return
    }
    if (sub === 'remove') {
      const handle = requireArg(ctx.positionals, 2, 'Informe o @: argos profiles remove @perfil --yes').replace(/^@+/, '').toLowerCase()
      if (!booleanFlag(ctx.flags, 'yes')) throw new CliError('Use --yes para confirmar a exclusão do perfil e de todo o histórico.', { code: 'confirmation_required' })
      const result = await ctx.client.delete(`/api/archive/accounts/${encodeURIComponent(handle)}`)
      ctx.emit(result, result.removed ? `@${handle} removido do arquivo.` : `@${handle} não encontrado.`)
      return
    }
    const handle = requireArg(ctx.positionals, 2, `Informe o @ para ${sub}.`).replace(/^@+/, '').toLowerCase()
    if (sub === 'archive') {
      const result = await ctx.client.put(`/api/archived/${encodeURIComponent(handle)}`)
      ctx.emit(result, `@${handle} arquivado.`)
      return
    }
    if (sub === 'unarchive') {
      const result = await ctx.client.delete(`/api/archived/${encodeURIComponent(handle)}`)
      ctx.emit(result, `@${handle} desarquivado.`)
      return
    }
    if (sub === 'favorite') {
      const result = await ctx.client.put(`/api/favorites/${encodeURIComponent(handle)}`)
      ctx.emit(result, `@${handle} favoritado.`)
      return
    }
    if (sub === 'unfavorite') {
      const result = await ctx.client.delete(`/api/favorites/${encodeURIComponent(handle)}`)
      ctx.emit(result, `@${handle} removido dos favoritos.`)
      return
    }
    if (sub === 'flag') {
      const rawLevel = stringFlag(ctx.flags, 'level', 'attention')
      if (rawLevel !== 'attention' && rawLevel !== 'danger') throw new CliError('Nível inválido. Use attention ou danger.', { code: 'usage' })
      const level = rawLevel
      const reason = stringFlag(ctx.flags, 'reason')
      const result = await ctx.client.put(`/api/alerts/${encodeURIComponent(handle)}`, { level, reason })
      ctx.emit(result, `@${handle} sinalizado como ${level === 'danger' ? 'perigo' : 'atenção'}.`)
      return
    }
    if (sub === 'unflag') {
      const result = await ctx.client.delete(`/api/alerts/${encodeURIComponent(handle)}`)
      ctx.emit(result, `Alerta de @${handle} removido.`)
      return
    }
    if (sub === 'show') {
      return dataCommands.dossier({ ...ctx, positionals: ['dossier', handle] })
    }
    if (sub === 'history') {
      return dataCommands.history({ ...ctx, positionals: ['history', handle] })
    }
    throw new CliError(`Subcomando de perfis desconhecido: ${sub}`)
  },

  async history(ctx) {
    const handle = requireArg(ctx.positionals, 1, 'Informe o @: argos history @perfil')
    const history = await ctx.client.get(`/api/history/${encodeURIComponent(handle)}`)
    if (ctx.json) { ctx.emit(history, ''); return }
    const rows = history.series.map((point) => ({ ...point }))
    const text = [
      heading(`@${history.handle}`, ctx.color),
      history.identity?.formerHandles?.length ? `Já usou: ${history.identity.formerHandles.map((handle) => `@${handle}`).join(', ')}` : '',
      table(rows, [
        { key: 'capturedAt', label: 'DATA', format: (row) => formatDateTime(row.capturedAt) },
        { key: 'followers', label: 'SEGUIDORES', align: 'right', format: (row) => formatNumber(row.followers) },
        { key: 'following', label: 'SEGUINDO', align: 'right', format: (row) => formatNumber(row.following) },
        { key: 'mutuals', label: 'MÚTUOS', align: 'right', format: (row) => formatNumber(row.mutuals) },
        { key: 'newFollowers', label: '+SEG', align: 'right', format: (row) => row.newFollowers ? `+${row.newFollowers}` : '' },
        { key: 'lostFollowers', label: '−SEG', align: 'right', format: (row) => row.lostFollowers ? `−${row.lostFollowers}` : '' },
        { key: 'partial', label: '', format: (row) => row.partial ? 'parcial' : '' },
      ], { color: ctx.color }),
    ].filter(Boolean).join('\n')
    ctx.emit(history, text)
  },

  async activity(ctx) {
    const days = parseDurationDays(ctx.flags.days, 30)
    const since = parseSince(ctx.flags.since) || Date.now() - days * 86400000
    const params = new URLSearchParams({ limit: String(numberFlag(ctx.flags, 'limit', 100)), since: String(since) })
    if (ctx.flags.account) params.set('account', String(ctx.flags.account))
    if (ctx.flags.type) params.set('type', String(ctx.flags.type))
    const feed = await ctx.client.get(`/api/activity?${params.toString()}`)
    if (ctx.json) { ctx.emit(feed, ''); return }
    const stats = feed.stats
    const lines = [
      heading(`Atividade · ${days} dias`, ctx.color),
      `Novos seguidores: ${stats['new-follower']} · Saíram: ${stats['lost-follower']} · Novos mútuos: ${stats['became-mutual']} · Mútuos perdidos: ${stats['lost-mutual']}`,
      '',
      table(feed.events, [
        { key: 'at', label: 'QUANDO', format: (row) => formatDateTime(row.at) },
        { key: 'type', label: 'TIPO' },
        { key: 'handle', label: 'HANDLE', format: (row) => `@${row.handle}` },
        { key: 'account', label: 'PERFIL', format: (row) => `@${row.account}` },
      ], { color: ctx.color }),
      feed.total > feed.events.length ? `Mostrando ${feed.events.length} de ${feed.total}.` : '',
    ].filter(Boolean).join('\n')
    ctx.emit(feed, lines || 'Nenhuma mudança no período.')
  },

  async compare(ctx) {
    const handles = splitHandles([...ctx.positionals.slice(1), ...listFlag(ctx.flags, 'handles')].join(','))
    if (handles.length < 2) throw new CliError('Informe pelo menos dois perfis: argos compare @a @b')
    const result = await ctx.client.get(`/api/compare?handles=${encodeURIComponent(handles.join(','))}`)
    if (ctx.json) { ctx.emit(result, ''); return }
    const lines = [
      heading('Comparação', ctx.color),
      table(result.profiles, [
        { key: 'handle', label: 'PERFIL', format: (row) => `@${row.handle}` },
        { key: 'followers', label: 'SEGUIDORES', align: 'right', format: (row) => formatNumber(row.followers) },
        { key: 'following', label: 'SEGUINDO', align: 'right', format: (row) => formatNumber(row.following) },
        { key: 'mutuals', label: 'MÚTUOS', align: 'right', format: (row) => formatNumber(row.mutuals) },
        { key: 'fans', label: 'FÃS', align: 'right', format: (row) => formatNumber(row.fans) },
      ], { color: ctx.color }),
      '',
      heading('Pares', ctx.color),
      table(result.pairs, [
        { key: 'a', label: 'A', format: (row) => `@${row.a}` },
        { key: 'b', label: 'B', format: (row) => `@${row.b}` },
        { key: 'sharedFollowers', label: 'SEG. COMUM', align: 'right' },
        { key: 'sharedFollowing', label: 'SEGUI. COMUM', align: 'right' },
        { key: 'sharedMutuals', label: 'MÚTUOS', align: 'right' },
        { key: 'overlapFollowers', label: 'SOBREP.', align: 'right', format: (row) => `${row.overlapFollowers}%` },
      ], { color: ctx.color }),
      '',
      `Audiência em comum: ${result.shared.followers.total} seguidores · ${result.shared.following.total} seguindo · ${result.shared.mutuals.total} mútuos.`,
    ].join('\n')
    ctx.emit(result, lines)
  },

  async insights(ctx) {
    const days = parseDurationDays(ctx.flags.days, 30)
    const result = await ctx.client.get(`/api/insights?days=${days}`)
    if (ctx.json) { ctx.emit(result, ''); return }
    if (result.insights.length === 0) { ctx.emit(result, `Nenhum insight nos últimos ${days} dias.`); return }
    const lines = result.insights.map((insight) => [
      `${insight.severity === 'high' ? ctx.color.red('!') : insight.severity === 'medium' ? ctx.color.yellow('!') : ctx.color.gray('·')} ${ctx.color.bold(insight.title)}`,
      `  ${insight.description}`,
      insight.handles.length ? `  ${insight.handles.slice(0, 8).map((handle) => `@${handle}`).join(', ')}` : '',
    ].filter(Boolean).join('\n'))
    ctx.emit(result, [heading(`Insights · ${days} dias`, ctx.color), '', ...lines].join('\n'))
  },

  async coverage(ctx) {
    const limit = numberFlag(ctx.flags, 'limit', 10)
    const result = await ctx.client.get(`/api/coverage?limit=${limit}`)
    if (ctx.json) { ctx.emit(result, ''); return }
    if (result.suggestions.length === 0) { ctx.emit(result, 'Nenhuma sugestão de cobertura.'); return }
    ctx.emit(result, table(result.suggestions, [
      { key: 'handle', label: 'HANDLE', format: (row) => `@${row.handle}` },
      { key: 'score', label: 'SCORE', align: 'right' },
      { key: 'reason', label: 'MOTIVO', maxWidth: 64 },
      { key: 'anchors', label: 'MONITORADOS', format: (row) => row.anchors.map((anchor) => `@${anchor}`).join(', ') },
    ], { color: ctx.color }))
  },

  async graph(ctx) {
    const graph = await ctx.client.get('/api/graph', { timeout: 30000 })
    if (ctx.json) { ctx.emit(graph, ''); return }
    const lines = [
      heading('Grafo', ctx.color),
      `${graph.stats.tracked} monitorados · ${graph.stats.favorites} favoritos · ${graph.stats.connections} conexões visíveis · ${graph.stats.edges} relações`,
      graph.truncated ? `Mostrando ${graph.stats.connections} de ${graph.stats.totalConnections} conexões.` : '',
    ].filter(Boolean)
    if (graph.communities?.length) {
      lines.push('', heading('Comunidades', ctx.color), table(graph.communities, [
        { key: 'label', label: 'COMUNIDADE' },
        { key: 'size', label: 'TAMANHO', align: 'right' },
        { key: 'trackedCount', label: 'MONITORADOS', align: 'right' },
        { key: 'connectionCount', label: 'CONEXÕES', align: 'right' },
      ], { color: ctx.color }))
    }
    const top = numberFlag(ctx.flags, 'top', 0)
    if (top > 0) {
      const nodes = [...graph.nodes].sort((a, b) => b.degree - a.degree).slice(0, top)
      lines.push('', heading('Nós por grau', ctx.color), table(nodes, [
        { key: 'id', label: 'HANDLE', format: (row) => `@${row.id}` },
        { key: 'kind', label: 'TIPO' },
        { key: 'degree', label: 'GRAU', align: 'right' },
        { key: 'communityId', label: 'COMUNIDADE', format: (row) => row.communityId ?? '—' },
      ], { color: ctx.color }))
    }
    ctx.emit(graph, lines.join('\n'))
  },

  async dossier(ctx) {
    const handle = requireArg(ctx.positionals, 1, 'Informe o @: argos dossier @perfil')
    const dossier = await ctx.client.get(`/api/dossier/${encodeURIComponent(handle)}`)
    if (ctx.json) { ctx.emit(dossier, ''); return }
    const lines = [
      heading(`@${dossier.handle}`, ctx.color),
      keyValue([
        ['Tipo', dossier.kind],
        ['Seguidores', formatNumber(dossier.followersCount)],
        ['Seguindo', formatNumber(dossier.followingCount)],
        ['Proximidade', dossier.closeness ? `${dossier.closeness.score}/100 · ${dossier.closeness.tier}` : '—'],
        ['Primeira vez', formatDateTime(dossier.summary.firstSeen)],
        ['Última vez', formatDateTime(dossier.summary.lastSeen)],
        ['Alertas', dossier.alert ? `${dossier.alert.level}${dossier.alert.reason ? ` · ${dossier.alert.reason}` : ''}` : '—'],
        ['Já usou', dossier.identity?.formerHandles?.length ? dossier.identity.formerHandles.map((item) => `@${item}`).join(', ') : '—'],
      ], ctx.color),
    ]
    if (dossier.notes?.note) lines.push('', heading('Notas', ctx.color), dossier.notes.note, dossier.notes.tags?.length ? `tags: ${dossier.notes.tags.join(', ')}` : '')
    if (dossier.relationships?.length) {
      lines.push('', heading('Relações com monitorados', ctx.color), table(dossier.relationships.slice(0, 12), [
        { key: 'id', label: 'PERFIL', format: (row) => `@${row.id}` },
        { key: 'score', label: 'NOTA', align: 'right' },
        { key: 'mutual', label: 'RELAÇÃO', format: (row) => row.mutual ? 'mútuo' : row.follows ? 'segue' : row.followedBy ? 'seguidor' : '—' },
      ], { color: ctx.color }))
    }
    if (dossier.events?.length) {
      lines.push('', heading('Linha do tempo', ctx.color), table(dossier.events.slice(0, 15), [
        { key: 'at', label: 'QUANDO', format: (row) => formatDateTime(row.at) },
        { key: 'account', label: 'PERFIL', format: (row) => `@${row.account}` },
        { key: 'type', label: 'EVENTO' },
      ], { color: ctx.color }))
    }
    ctx.emit(dossier, lines.join('\n'))
  },

  async notes(ctx) {
    const sub = ctx.positionals[1] ?? 'get'
    const handle = requireArg(ctx.positionals, 2, `Informe o @: argos notes ${sub} @perfil`)
    const dossier = await ctx.client.get(`/api/dossier/${encodeURIComponent(handle)}`)
    if (sub === 'get') {
      ctx.emit(dossier.notes, dossier.notes.note || 'Sem nota.')
      return
    }
    if (sub !== 'set' && sub !== 'append') throw new CliError(`Subcomando de notas desconhecido: ${sub}`, { code: 'usage' })
    const text = stringFlag(ctx.flags, 'text') || stringFlag(ctx.flags, 'body')
    if (!text) throw new CliError('Informe --text "..." para salvar a nota.')
    const tags = listFlag(ctx.flags, 'tags')
    const note = sub === 'append' && dossier.notes?.note ? `${dossier.notes.note}\n${text}` : text
    const saved = await ctx.client.put(`/api/dossier/${encodeURIComponent(handle)}/notes`, { note, tags: tags.length ? tags : dossier.notes?.tags ?? [] })
    ctx.emit(saved, `Nota de @${handle} salva.`)
  },

  async search(ctx) {
    const query = requireArg(ctx.positionals, 1, 'Informe a busca: argos search vitória')
    const result = await ctx.client.get(`/api/search?q=${encodeURIComponent(query)}`)
    if (ctx.json) { ctx.emit(result, ''); return }
    const lines = []
    if (result.profiles.length) lines.push(heading('Perfis', ctx.color), ...result.profiles.map((profile) => `@${profile.handle}${profile.favorite ? ' ★' : ''}${profile.alertLevel ? ` · ${profile.alertLevel}` : ''}${profile.followersCount !== null ? ` · ${formatNumber(profile.followersCount)} seguidores` : ''}`))
    if (result.notes.length) lines.push('', heading('Notas', ctx.color), ...result.notes.map((note) => `@${note.handle}: ${truncate(note.note, 100)}${note.tags.length ? ` [${note.tags.join(', ')}]` : ''}`))
    if (result.alerts.length) lines.push('', heading('Alertas', ctx.color), ...result.alerts.map((alert) => `@${alert.handle}: ${alert.level}${alert.reason ? ` · ${alert.reason}` : ''}`))
    if (result.radar.length) lines.push('', heading('Radar', ctx.color), ...result.radar.map((item) => `@${item.handle}${item.enabled ? '' : ' (pausado)'}${item.note ? ` · ${item.note}` : ''}`))
    ctx.emit(result, lines.join('\n') || 'Nada encontrado.')
  },

  async identities(ctx) {
    const limit = numberFlag(ctx.flags, 'limit', 50)
    const since = parseSince(ctx.flags.since)
    const result = await ctx.client.get(`/api/identity-changes?limit=${limit}${since ? `&since=${since}` : ''}`)
    if (ctx.json) { ctx.emit(result, ''); return }
    if (result.changes.length === 0) { ctx.emit(result, 'Nenhuma troca de @ registrada.'); return }
    ctx.emit(result, table(result.changes, [
      { key: 'detectedAt', label: 'QUANDO', format: (row) => formatDateTime(row.detectedAt) },
      { key: 'from', label: 'DE', format: (row) => `@${row.from}` },
      { key: 'to', label: 'PARA', format: (row) => `@${row.to}` },
    ], { color: ctx.color }))
  },

  async digest(ctx) {
    const days = parseDurationDays(ctx.flags.days, 7)
    const since = Date.now() - days * 86400000
    const [activity, insights, alerts, coverage] = await Promise.all([
      ctx.client.get(`/api/activity?limit=100&since=${since}`),
      ctx.client.get(`/api/insights?days=${days}`),
      ctx.client.get('/api/alerts'),
      ctx.client.get('/api/coverage?limit=5'),
    ])
    const data = { days, activity, insights, alerts, coverage }
    if (ctx.json) { ctx.emit(data, ''); return }
    const stats = activity.stats
    const lines = [
      heading(`Resumo dos últimos ${days} dias`, ctx.color),
      `Seguidores: +${stats['new-follower']} / −${stats['lost-follower']} · Mútuos: +${stats['became-mutual']} / −${stats['lost-mutual']}`,
      `Alertas: ${alerts.alerts.length} sinalizados`,
      '',
      heading('Insights', ctx.color),
      ...(insights.insights.length ? insights.insights.slice(0, 6).map((insight) => `• ${insight.title}`) : ['• Nenhum']),
      '',
      heading('Cobertura', ctx.color),
      ...(coverage.suggestions.length ? coverage.suggestions.map((item) => `• @${item.handle} · ${item.reason}`) : ['• Sem sugestões']),
    ]
    ctx.emit(data, lines.join('\n'))
  },

  async backup(ctx) {
    const sub = ctx.positionals[1] ?? 'export'
    if (sub === 'export') {
      const backup = await ctx.client.get('/api/archive/backup', { timeout: 120000 })
      const out = stringFlag(ctx.flags, 'out') || `argos-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
      fs.writeFileSync(out, JSON.stringify(backup, null, 2))
      ctx.emit({ file: path.resolve(out), backup }, `Backup salvo em ${path.resolve(out)}.`)
      return
    }
    if (sub === 'restore') {
      const file = ctx.positionals[2] || stringFlag(ctx.flags, 'file')
      if (!file) throw new CliError('Informe o arquivo: argos backup restore arquivo.json --yes')
      if (!booleanFlag(ctx.flags, 'yes')) throw new CliError('Use --yes para confirmar a restauração aditiva.', { code: 'confirmation_required' })
      const backup = JSON.parse(fs.readFileSync(file, 'utf8'))
      const result = await ctx.client.post('/api/archive/restore', backup, { timeout: 120000 })
      ctx.emit(result, `${result.restored} verificações restauradas.`)
      return
    }
    throw new CliError(`Subcomando de backup desconhecido: ${sub}`)
  },

  async api(ctx) {
    const method = String(requireArg(ctx.positionals, 1, 'Informe o método: argos api GET /api/graph')).toUpperCase()
    const rawPath = requireArg(ctx.positionals, 2, 'Informe o caminho: argos api GET /api/graph')
    const msysPath = /^[A-Za-z]:[\\/].*?[\\/](api[\\/].*)$/i.exec(rawPath)
    const apiPath = msysPath ? `/${msysPath[1].replaceAll('\\', '/')}` : rawPath.startsWith('//') ? rawPath.slice(1) : rawPath
    let body
    if (ctx.flags.file) body = JSON.parse(fs.readFileSync(String(ctx.flags.file), 'utf8'))
    else if (ctx.flags.body) body = JSON.parse(String(ctx.flags.body))
    const result = await ctx.client.request(method, apiPath, body, { timeout: numberFlag(ctx.flags, 'timeout', 60000) })
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  },

  async serve(ctx) {
    const entry = path.join(PACKAGE_ROOT, 'server', 'index.mjs')
    const port = numberFlag(ctx.flags, 'port', 0)
    if (!ctx.json && !ctx.quiet) process.stdout.write(`Iniciando o Argos em http://127.0.0.1:${port || process.env.PORT || 8787} …\n`)
    await runForeground(entry, [], port ? { PORT: String(port) } : {})
  },

  async setup(ctx) {
    const cli = path.join(PACKAGE_ROOT, 'node_modules', 'playwright', 'cli.js')
    if (!fs.existsSync(cli)) {
      throw new CliError('Playwright não encontrado no pacote. Rode npm install neste checkout.', { code: 'missing_package_file' })
    }
    const withDeps = booleanFlag(ctx.flags, 'with-deps') && process.platform === 'linux'
    if (!ctx.json && !ctx.quiet) process.stdout.write(withDeps ? 'Instalando Firefox, Chromium e as dependências do Playwright…\n' : 'Instalando Firefox e Chromium usados pelo Playwright…\n')
    await runForeground(cli, withDeps ? ['install', '--with-deps', 'firefox', 'chromium'] : ['install', 'firefox', 'chromium'])
  },

  async open(ctx) {
    const url = stringFlag(ctx.flags, 'url') || ctx.client.baseUrl
    const command = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open'
    const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url]
    const child = spawn(command, args, { detached: true, stdio: 'ignore' })
    child.unref()
    ctx.emit({ url }, `Abrindo ${url}`)
  },
}
