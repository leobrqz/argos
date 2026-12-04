import { describe, expect, it } from 'vitest'
import { buildActivityFeed } from './activity-core.mjs'

function snapshot(accountHandle, capturedAt, key, extra = {}) {
  return { accountHandle, capturedAt, snapshotKey: key, truncated: false, limitedByInstagram: false, ...extra }
}

describe('activity feed', () => {
  const snapshots = [
    snapshot('ana', 1000, 's1'),
    snapshot('ana', 2000, 's2'),
    snapshot('ana', 3000, 's3'),
  ]
  const lists = new Map([
    ['s1', { followers: ['a', 'b'], following: ['b', 'c'] }],
    ['s2', { followers: ['a', 'c'], following: ['b'] }],
    ['s3', { followers: ['a', 'b'], following: ['c'] }],
  ])

  it('builds non-overlapping relationship events', () => {
    const feed = buildActivityFeed({ accounts: ['ana'], snapshots, lists })
    const types = feed.events.map((event) => `${event.handle}:${event.type}`)
    expect(types).toContain('b:lost-mutual')
    expect(types).toContain('c:new-follower')
    expect(types).toContain('b:new-follower')
    expect(types).toContain('c:new-following')
    expect(feed.stats['lost-mutual']).toBe(1)
    expect(feed.stats['new-follower']).toBe(2)
    expect(feed.stats['new-following']).toBe(1)
  })

  it('skips partial snapshots and respects filters', () => {
    const withPartial = [
      ...snapshots,
      snapshot('ana', 4000, 'bad', { truncated: true }),
    ]
    const partialLists = new Map([
      ...lists,
      ['bad', { followers: ['x'], following: ['y'] }],
    ])
    const feed = buildActivityFeed({ accounts: ['ana'], snapshots: withPartial, lists: partialLists })
    expect(feed.events.some((event) => event.snapshotKey === 'bad')).toBe(false)

    const onlyMutuals = buildActivityFeed({ accounts: ['ana'], snapshots, lists, type: 'lost-mutual' })
    expect(onlyMutuals.events).toHaveLength(1)
    expect(onlyMutuals.events[0].handle).toBe('b')

    const recent = buildActivityFeed({ accounts: ['ana'], snapshots, lists, since: 3000 })
    expect(recent.events.every((event) => event.at >= 3000)).toBe(true)

    const otherAccount = buildActivityFeed({ accounts: ['bia'], snapshots, lists })
    expect(otherAccount.events).toHaveLength(0)
  })
})
