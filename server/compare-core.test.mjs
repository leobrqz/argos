import { describe, expect, it } from 'vitest'
import { buildComparison } from './compare-core.mjs'

const profiles = [
  {
    handle: 'ana',
    snapshot: { capturedAt: 1, truncated: false, limitedByInstagram: false },
    lists: { followers: ['a', 'b', 'c'], following: ['b', 'd'] },
  },
  {
    handle: 'bia',
    snapshot: { capturedAt: 2, truncated: false, limitedByInstagram: false },
    lists: { followers: ['b', 'c', 'e'], following: ['b', 'c'] },
  },
]

describe('profile comparison', () => {
  it('calculates counts, overlap, shared and unique audiences', () => {
    const result = buildComparison({ handles: ['ana', 'bia'], profiles })
    expect(result.profiles).toHaveLength(2)
    expect(result.profiles[0]).toMatchObject({ handle: 'ana', followers: 3, following: 2, mutuals: 1, fans: 2, notFollowingBack: 1 })
    expect(result.profiles[1]).toMatchObject({ handle: 'bia', followers: 3, following: 2, mutuals: 2, fans: 1, notFollowingBack: 0 })

    expect(result.pairs).toEqual([
      expect.objectContaining({
        a: 'ana',
        b: 'bia',
        sharedFollowers: 2,
        sharedFollowing: 1,
        sharedMutuals: 1,
        overlapFollowers: 50,
      }),
    ])

    expect(result.shared.followers.entries).toEqual([
      { handle: 'b', profiles: ['ana', 'bia'] },
      { handle: 'c', profiles: ['ana', 'bia'] },
    ])
    expect(result.shared.following.entries).toEqual([{ handle: 'b', profiles: ['ana', 'bia'] }])
    expect(result.shared.mutuals.entries).toEqual([{ handle: 'b', profiles: ['ana', 'bia'] }])
    expect(result.unique.followers).toEqual({ ana: ['a'], bia: ['e'] })
    expect(result.sharedAll.followers).toEqual(['b', 'c'])
  })

  it('rejects comparisons with fewer than two profiles', () => {
    expect(() => buildComparison({ handles: ['ana'], profiles })).toThrow(/dois perfis/i)
  })
})
