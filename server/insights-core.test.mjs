import { describe, expect, it } from 'vitest'
import { buildInsights } from './insights-core.mjs'

const now = new Date(2026, 11, 5, 12, 0, 0).getTime()
const day = 86400000

describe('insights core', () => {
  it('detects follower anomalies', () => {
    const series = [100, 101, 99, 100, 101, 100, 101, 100, 101, 80].map((followers, index) => ({
      capturedAt: now - (10 - index) * day,
      followers,
      partial: false,
    }))
    const insights = buildInsights({ seriesByAccount: [{ handle: 'ana', series }], now, days: 30 })
    expect(insights.some((insight) => insight.type === 'follower-anomaly' && insight.handles[0] === 'ana')).toBe(true)
  })

  it('detects coordinated entries and unfollow waves', () => {
    const events = [
      { type: 'new-follower', handle: 'alvo', account: 'ana', at: now - day },
      { type: 'became-mutual', handle: 'alvo', account: 'bia', at: now - day + 1000 },
      { type: 'lost-follower', handle: 'x', account: 'ana', at: now - day },
      { type: 'lost-follower', handle: 'y', account: 'ana', at: now - day },
      { type: 'lost-follower', handle: 'z', account: 'bia', at: now - day },
      { type: 'lost-mutual', handle: 'w', account: 'bia', at: now - day },
      { type: 'lost-follower', handle: 'v', account: 'ana', at: now - day },
    ]
    const insights = buildInsights({ events, now, days: 30 })
    expect(insights.find((insight) => insight.type === 'coordinated-entries')?.handles).toContain('alvo')
    expect(insights.find((insight) => insight.type === 'unfollow-wave')?.accounts).toEqual(expect.arrayContaining(['ana', 'bia']))
  })

  it('detects new critical bridges and alerted movement', () => {
    const graph = {
      nodes: [{
        id: 'bridge',
        kind: 'connection',
        closeness: { critical: true, firstSeen: now - 2 * day, ageDays: 2, anchorCount: 2, score: 70, anchors: [{ id: 'ana' }, { id: 'bia' }] },
      }],
    }
    const events = [
      { type: 'new-follower', handle: 'alvo', account: 'ana', at: now - day },
      { type: 'lost-follower', handle: 'alvo', account: 'bia', at: now - day },
    ]
    const insights = buildInsights({ graph, events, alerts: [{ handle: 'alvo' }], now, days: 30 })
    expect(insights.some((insight) => insight.type === 'new-bridge')).toBe(true)
    expect(insights.some((insight) => insight.type === 'alerted-movement')).toBe(true)
  })
})
