export function recommendCoverage(graph, { limit = 8, monitored = [] } = {}) {
  if (!graph?.nodes) return []
  const monitoredSet = new Set([
    ...graph.nodes.filter((node) => node.tracked || node.favorite).map((node) => node.id),
    ...monitored,
  ])
  const adjacency = new Map()
  for (const edge of graph.edges ?? []) {
    if (!adjacency.has(edge.source)) adjacency.set(edge.source, new Set())
    if (!adjacency.has(edge.target)) adjacency.set(edge.target, new Set())
    adjacency.get(edge.source).add(edge.target)
    adjacency.get(edge.target).add(edge.source)
  }

  const suggestions = []
  for (const node of graph.nodes) {
    if (node.kind !== 'connection' || monitoredSet.has(node.id)) continue
    const neighbors = adjacency.get(node.id) ?? new Set()
    const anchors = new Set()
    for (const neighbor of neighbors) if (monitoredSet.has(neighbor)) anchors.add(neighbor)
    for (const anchor of node.closeness?.anchors ?? []) if (monitoredSet.has(anchor.id)) anchors.add(anchor.id)
    if (anchors.size === 0) continue
    const closeness = node.closeness?.score ?? 0
    const critical = Boolean(node.closeness?.critical)
    const degree = node.degree ?? neighbors.size
    const reachable = [...neighbors].filter((neighbor) => !monitoredSet.has(neighbor)).length
    const score = Math.round(
      anchors.size * 30
      + (critical ? 25 : 0)
      + Math.min(25, degree * 0.8)
      + Math.min(20, reachable * 1.5)
      + closeness * 0.3,
    )
    const reasons = [`conecta ${anchors.size} ${anchors.size === 1 ? 'perfil monitorado' : 'perfis monitorados'}`]
    if (critical) reasons.push('ponte crítica')
    if (degree >= 10) reasons.push(`grau ${degree}`)
    if (closeness >= 60) reasons.push(`proximidade ${closeness}`)
    suggestions.push({
      handle: node.id,
      score,
      anchors: [...anchors].sort(),
      degree,
      reachable,
      closeness,
      critical,
      reason: reasons.join(' · '),
    })
  }

  return suggestions
    .sort((a, b) => b.score - a.score || b.anchors.length - a.anchors.length || a.handle.localeCompare(b.handle))
    .slice(0, Math.max(1, Math.min(30, Number(limit) || 8)))
}
