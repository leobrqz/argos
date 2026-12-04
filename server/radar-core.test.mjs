import { describe, expect, it } from 'vitest'
import { computeRadarPresence, diffRadarState, radarPayload, relationFor } from './radar-core.mjs'

const accounts = [
  { handle: 'ana', lists: { followers: ['alvo', 'bia'], following: ['alvo', 'caio'] } },
  { handle: 'bia', lists: { followers: ['alvo'], following: [] } },
]

describe('radar core', () => {
  it('computes presence and relations', () => {
    expect(relationFor(accounts[0].lists, 'alvo')).toBe('mutual')
    expect(relationFor(accounts[0].lists, 'bia')).toBe('follower')
    expect(relationFor(accounts[0].lists, 'caio')).toBe('following')
    expect(relationFor(accounts[0].lists, 'ninguem')).toBeNull()

    const presence = computeRadarPresence(['alvo', 'caio'], accounts)
    expect(presence.get('alvo')).toEqual([
      { account: 'ana', relation: 'mutual' },
      { account: 'bia', relation: 'follower' },
    ])
    expect(presence.get('caio')).toEqual([{ account: 'ana', relation: 'following' }])
  })

  it('diffs appearances, disappearances and relation changes', () => {
    const changes = diffRadarState(
      [{ account: 'ana', relation: 'follower' }, { account: 'bia', relation: 'follower' }],
      [{ account: 'ana', relation: 'mutual' }, { account: 'caio', relation: 'following' }],
    )
    expect(changes).toEqual(expect.arrayContaining([
      { account: 'ana', type: 'relation-changed', from: 'follower', to: 'mutual' },
      { account: 'bia', type: 'disappeared', from: 'follower', to: null },
      { account: 'caio', type: 'appeared', from: null, to: 'following' },
    ]))

    const payload = radarPayload({ changes: changes.map((change) => ({ ...change, handle: 'alvo' })) })
    expect(payload.event).toBe('radar.changed')
    expect(payload.text).toContain('@alvo')
    expect(payload.text).toContain('@ana')
  })
})
