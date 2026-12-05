const DAY = 24 * 60 * 60 * 1000

function average(values) {
  return values.length === 0 ? 0 : values.reduce((total, value) => total + value, 0) / values.length
}

function deviation(values) {
  if (values.length < 2) return 0
  const mean = average(values)
  return Math.sqrt(average(values.map((value) => (value - mean) ** 2)))
}

function followerAnomalies(seriesByAccount, days, now) {
  const insights = []
  for (const entry of seriesByAccount) {
    const points = entry.series.filter((point) => !point.partial)
    if (points.length < 4) continue
    const recent = points.slice(-10)
    const diffs = []
    for (let index = 1; index < recent.length; index += 1) diffs.push(recent[index].followers - recent[index - 1].followers)
    if (diffs.length < 3) continue
    const lastPoint = recent[recent.length - 1]
    if (now - lastPoint.capturedAt > days * DAY) continue
    const latest = diffs[diffs.length - 1]
    const baseline = diffs.slice(0, -1)
    const mean = average(baseline.map((value) => Math.abs(value)))
    const sigma = deviation(baseline)
    const threshold = Math.max(3, mean + Math.max(2, sigma * 2))
    if (Math.abs(latest) < threshold) continue
    const direction = latest > 0 ? 'ganhou' : 'perdeu'
    insights.push({
      id: `follower-anomaly:${entry.handle}:${lastPoint.capturedAt}`,
      type: 'follower-anomaly',
      severity: Math.abs(latest) >= threshold * 2 ? 'high' : 'medium',
      title: `@${entry.handle} ${direction} ${Math.abs(latest)} seguidores`,
      description: `Variação fora do padrão: a média recente era ${mean.toFixed(1)} por verificação (desvio ${sigma.toFixed(1)}).`,
      handles: [entry.handle],
      accounts: [entry.handle],
      at: lastPoint.capturedAt,
      data: { delta: latest, average: Math.round(mean * 10) / 10, deviation: Math.round(sigma * 10) / 10 },
    })
  }
  return insights
}

function coordinatedEntries(events, days, now) {
  const grouped = new Map()
  for (const event of events) {
    if (event.type !== 'new-follower' && event.type !== 'became-mutual') continue
    if (now - event.at > days * DAY) continue
    if (!grouped.has(event.handle)) grouped.set(event.handle, new Map())
    grouped.get(event.handle).set(event.account, event.at)
  }
  const insights = []
  for (const [handle, accounts] of grouped) {
    if (accounts.size < 2) continue
    const times = [...accounts.values()]
    const span = Math.max(...times) - Math.min(...times)
    if (span > 7 * DAY) continue
    insights.push({
      id: `coordinated:${handle}:${Math.max(...times)}`,
      type: 'coordinated-entries',
      severity: accounts.size >= 3 ? 'high' : 'medium',
      title: `@${handle} entrou em ${accounts.size} perfis`,
      description: `Começou a seguir ${[...accounts.keys()].map((account) => `@${account}`).join(', ')} em uma janela de ${Math.max(1, Math.round(span / DAY))} dia(s).`,
      handles: [handle, ...accounts.keys()],
      accounts: [...accounts.keys()],
      at: Math.max(...times),
      data: { accounts: [...accounts.keys()], spanDays: Math.round(span / DAY) },
    })
  }
  return insights.sort((a, b) => b.at - a.at).slice(0, 8)
}

function unfollowWaves(events, days, now) {
  const grouped = new Map()
  for (const event of events) {
    if (event.type !== 'lost-follower' && event.type !== 'lost-mutual') continue
    if (now - event.at > days * DAY) continue
    const key = new Date(event.at).toDateString()
    if (!grouped.has(key)) grouped.set(key, { at: event.at, total: 0, accounts: new Set(), handles: new Set() })
    const bucket = grouped.get(key)
    bucket.total += 1
    bucket.accounts.add(event.account)
    bucket.handles.add(event.handle)
  }
  const insights = []
  for (const [day, bucket] of grouped) {
    if (bucket.total < 5 || bucket.accounts.size < 2) continue
    insights.push({
      id: `unfollow-wave:${day}`,
      type: 'unfollow-wave',
      severity: bucket.total >= 10 ? 'high' : 'medium',
      title: `${bucket.total} saídas em ${new Date(bucket.at).toLocaleDateString('pt-BR')}`,
      description: `${bucket.accounts.size} perfis perderam seguidores no mesmo dia: ${[...bucket.accounts].map((account) => `@${account}`).join(', ')}.`,
      handles: [...bucket.handles].slice(0, 12),
      accounts: [...bucket.accounts],
      at: bucket.at,
      data: { total: bucket.total, accounts: [...bucket.accounts] },
    })
  }
  return insights
}

function newCriticalBridges(graph, days, now) {
  if (!graph?.nodes) return []
  return graph.nodes
    .filter((node) => node.kind === 'connection' && node.closeness?.critical && node.closeness.firstSeen && now - node.closeness.firstSeen <= days * DAY)
    .slice(0, 6)
    .map((node) => ({
      id: `new-bridge:${node.id}`,
      type: 'new-bridge',
      severity: 'medium',
      title: `@${node.id} virou ponte crítica`,
      description: `Conecta ${node.closeness.anchorCount} perfis monitorados e apareceu há ${node.closeness.ageDays} dias.`,
      handles: [node.id],
      accounts: node.closeness.anchors.map((anchor) => anchor.id),
      at: node.closeness.firstSeen,
      data: { score: node.closeness.score, anchorCount: node.closeness.anchorCount },
    }))
}

function alertedMovement(events, alerts, days, now) {
  const alertHandles = new Set(alerts.map((alert) => alert.handle))
  const grouped = new Map()
  for (const event of events) {
    if (now - event.at > days * DAY) continue
    const target = alertHandles.has(event.handle) ? event.handle : alertHandles.has(event.account) ? event.account : null
    if (!target) continue
    if (!grouped.has(target)) grouped.set(target, [])
    grouped.get(target).push(event)
  }
  return [...grouped.entries()]
    .filter(([, list]) => list.length >= 2)
    .slice(0, 6)
    .map(([handle, list]) => ({
      id: `alerted:${handle}:${list[0].at}`,
      type: 'alerted-movement',
      severity: 'high',
      title: `@${handle} está sinalizado e se movimentou`,
      description: `${list.length} mudanças recentes envolvendo o perfil sinalizado.`,
      handles: [handle],
      accounts: [...new Set(list.map((event) => event.account))],
      at: list[0].at,
      data: { changes: list.length },
    }))
}

export function buildInsights({ seriesByAccount = [], events = [], graph = null, alerts = [], days = 30, now = Date.now() }) {
  const insights = [
    ...followerAnomalies(seriesByAccount, days, now),
    ...coordinatedEntries(events, days, now),
    ...unfollowWaves(events, days, now),
    ...newCriticalBridges(graph, days, now),
    ...alertedMovement(events, alerts, days, now),
  ]
  const rank = { high: 0, medium: 1, low: 2 }
  return insights
    .sort((a, b) => (rank[a.severity] ?? 3) - (rank[b.severity] ?? 3) || b.at - a.at)
    .slice(0, 20)
}
