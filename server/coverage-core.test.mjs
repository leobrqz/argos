import { describe, expect, it } from 'vitest'
import { recommendCoverage } from './coverage-core.mjs'

const graph = {
  nodes: [
    { id: 'ana', kind: 'tracked', tracked: true, favorite: false },
    { id: 'bia', kind: 'tracked', tracked: true, favorite: false },
    { id: 'bridge', kind: 'connection', tracked: false, favorite: false, degree: 4, closeness: { score: 70, critical: true, anchors: [{ id: 'ana' }, { id: 'bia' }] } },
    { id: 'single', kind: 'connection', tracked: false, favorite: false, degree: 1, closeness: { score: 30, critical: false, anchors: [{ id: 'ana' }] } },
  ],
  edges: [
    { source: 'ana', target: 'bridge', mutual: false },
    { source: 'bia', target: 'bridge', mutual: true },
    { source: 'ana', target: 'single', mutual: false },
  ],
}

describe('coverage recommendation', () => {
  it('prioriza quem conecta mais perfis monitorados e é ponte', () => {
    const suggestions = recommendCoverage(graph, { limit: 5 })
    expect(suggestions).toHaveLength(2)
    expect(suggestions[0]).toMatchObject({ handle: 'bridge', critical: true })
    expect(suggestions[0].anchors).toEqual(['ana', 'bia'])
    expect(suggestions[0].score).toBeGreaterThan(suggestions[1].score)
    expect(suggestions[0].reason).toContain('ponte crítica')
  })
})
