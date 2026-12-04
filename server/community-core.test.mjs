import { describe, expect, it } from 'vitest'
import { detectCommunities } from './community-core.mjs'

function node(id, kind = 'connection') {
  return { id, kind, favorite: false, degree: 0 }
}

const nodes = [
  node('a', 'tracked'),
  node('b'),
  node('c'),
  node('d', 'tracked'),
  node('e'),
  node('f'),
  node('z'),
]

const edges = [
  { source: 'a', target: 'b', mutual: true },
  { source: 'b', target: 'c', mutual: true },
  { source: 'a', target: 'c', mutual: false },
  { source: 'd', target: 'e', mutual: true },
  { source: 'e', target: 'f', mutual: true },
  { source: 'd', target: 'f', mutual: false },
  { source: 'c', target: 'd', mutual: false },
]

describe('community detection', () => {
  it('finds two dense groups joined by a bridge', () => {
    const result = detectCommunities(nodes, edges)
    expect(result.communities).toHaveLength(2)
    expect(result.communities.map((community) => community.size).sort()).toEqual([3, 3])
    expect(result.communities.map((community) => community.label)).toEqual(expect.arrayContaining([
      expect.stringContaining('@a'),
      expect.stringContaining('@d'),
    ]))
    expect(result.byNode.z).toBeNull()
    expect(result.byNode.a.id).toBe(result.byNode.b.id)
    expect(result.byNode.a.id).not.toBe(result.byNode.d.id)
  })

  it('is deterministic', () => {
    const first = detectCommunities(nodes, edges)
    const second = detectCommunities(nodes, edges)
    expect(second.communities).toEqual(first.communities)
    expect(second.byNode).toEqual(first.byNode)
  })
})
