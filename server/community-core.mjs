export const COMMUNITY_COLORS = [
  '#2f6a4a',
  '#b04f3c',
  '#b58a4c',
  '#4f6d9a',
  '#7a5a8f',
  '#3f7f86',
  '#9a5c3f',
  '#5f7a3f',
  '#8f5a6d',
  '#5b5f8a',
  '#8a703f',
  '#3f6a5f',
]

function buildAdjacency(nodes, edges) {
  const adjacency = new Map()
  for (const node of nodes) adjacency.set(node.id, new Map())
  for (const edge of edges) {
    if (!adjacency.has(edge.source) || !adjacency.has(edge.target)) continue
    if (edge.source === edge.target) continue
    const weight = edge.mutual ? 2 : 1
    adjacency.get(edge.source).set(edge.target, weight)
    adjacency.get(edge.target).set(edge.source, weight)
  }
  return adjacency
}

export function detectCommunities(nodes, edges, { maxPasses = 30 } = {}) {
  const adjacency = buildAdjacency(nodes, edges)
  const degree = new Map()
  for (const node of nodes) {
    let total = 0
    for (const weight of adjacency.get(node.id).values()) total += weight
    degree.set(node.id, total)
  }
  const m2 = [...degree.values()].reduce((total, value) => total + value, 0)
  if (m2 === 0) return { communities: [], byNode: {} }

  const community = new Map()
  const totals = new Map()
  for (const node of nodes) {
    community.set(node.id, node.id)
    totals.set(node.id, degree.get(node.id) ?? 0)
  }

  const order = [...nodes].sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0) || a.id.localeCompare(b.id))

  for (let pass = 0; pass < maxPasses; pass += 1) {
    let moved = false
    for (const node of order) {
      const id = node.id
      const ki = degree.get(id) ?? 0
      if (ki === 0) continue
      const current = community.get(id)
      totals.set(current, (totals.get(current) ?? 0) - ki)

      const neighborWeights = new Map()
      for (const [neighbor, weight] of adjacency.get(id)) {
        const neighborCommunity = community.get(neighbor)
        if (!neighborCommunity) continue
        neighborWeights.set(neighborCommunity, (neighborWeights.get(neighborCommunity) ?? 0) + weight)
      }

      let best = current
      let bestGain = (neighborWeights.get(current) ?? 0) - ((totals.get(current) ?? 0) * ki) / m2
      for (const [candidate, weight] of neighborWeights) {
        if (candidate === current) continue
        const gain = weight - ((totals.get(candidate) ?? 0) * ki) / m2
        if (gain > bestGain + 1e-9 || (Math.abs(gain - bestGain) < 1e-9 && candidate < best)) {
          best = candidate
          bestGain = gain
        }
      }

      community.set(id, best)
      totals.set(best, (totals.get(best) ?? 0) + ki)
      if (best !== current) moved = true
    }
    if (!moved) break
  }

  const groups = new Map()
  for (const node of nodes) {
    const value = community.get(node.id)
    if (!groups.has(value)) groups.set(value, [])
    groups.get(value).push(node)
  }

  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  const sortedGroups = [...groups.values()]
    .filter((group) => group.length > 1)
    .sort((a, b) => b.length - a.length || a.map((node) => node.id).sort()[0].localeCompare(b.map((node) => node.id).sort()[0]))

  const communities = sortedGroups.map((group, index) => {
    const members = [...group].sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0) || a.id.localeCompare(b.id))
    const anchors = members.filter((node) => node.kind !== 'connection' || node.favorite).slice(0, 3)
    const labelSource = anchors.length > 0 ? anchors : members.slice(0, 2)
    const label = labelSource.slice(0, 2).map((node) => `@${node.id}`).join(' + ') + (labelSource.length > 2 ? ` +${labelSource.length - 2}` : '')
    return {
      id: `c${index + 1}`,
      color: COMMUNITY_COLORS[index % COMMUNITY_COLORS.length],
      size: group.length,
      label,
      anchors: anchors.map((node) => node.id),
      trackedCount: group.filter((node) => node.kind !== 'connection').length,
      connectionCount: group.filter((node) => node.kind === 'connection').length,
      members: members.slice(0, 12).map((node) => ({ id: node.id, kind: node.kind, degree: node.degree ?? 0 })),
    }
  })

  const byNode = {}
  for (const communityInfo of communities) {
    for (const member of communityInfo.members) {
      byNode[member.id] = { id: communityInfo.id, color: communityInfo.color }
    }
  }
  for (const node of nodes) {
    if (!byNode[node.id] && nodeById.has(node.id)) byNode[node.id] = null
  }

  return { communities, byNode }
}
