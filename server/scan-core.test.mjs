import { describe, expect, it } from 'vitest'
import {
  DEFAULT_LIMIT,
  MAX_LIMIT,
  collectConnections,
  extractProfileUser,
  normalizeLimit,
  normalizeUsername,
  parseConnectionsPage,
} from './scan-core.mjs'

describe('normalizeUsername', () => {
  it('accepts handles, @handles and profile URLs', () => {
    expect(normalizeUsername(' Nasa ')).toBe('nasa')
    expect(normalizeUsername('@patokb_')).toBe('patokb_')
    expect(normalizeUsername('https://www.instagram.com/patokb_/')).toBe('patokb_')
    expect(normalizeUsername('instagram.com/patokb_?hl=pt')).toBe('patokb_')
    expect(normalizeUsername('https://instagram.com/_u/patokb_/')).toBe('patokb_')
  })

  it('rejects empty, reserved and malformed values', () => {
    expect(normalizeUsername('')).toBeNull()
    expect(normalizeUsername(null)).toBeNull()
    expect(normalizeUsername('instagram.com/explore')).toBeNull()
    expect(normalizeUsername('nome com espaço')).toBeNull()
    expect(normalizeUsername('a'.repeat(31))).toBeNull()
  })
})

describe('normalizeLimit', () => {
  it('falls back to the default and clamps to the allowed range', () => {
    expect(normalizeLimit(undefined)).toBe(DEFAULT_LIMIT)
    expect(normalizeLimit('abc')).toBe(DEFAULT_LIMIT)
    expect(normalizeLimit(0)).toBe(1)
    expect(normalizeLimit(999999)).toBe(MAX_LIMIT)
    expect(normalizeLimit('120.9')).toBe(120)
  })
})

describe('extractProfileUser', () => {
  it('finds the target user inside nested GraphQL payloads', () => {
    const payload = {
      data: {
        user: { pk: '111', username: 'outra', is_private: false },
        other: { user: { id: 222, username: 'Patokb_', is_private: true, edge_followed_by: { count: 22 } } },
      },
    }

    expect(extractProfileUser(payload, 'patokb_')).toEqual({
      id: '222',
      username: 'Patokb_',
      isPrivate: true,
      followerCount: 22,
      followingCount: null,
    })
  })

  it('returns null when the target is not present', () => {
    expect(extractProfileUser({ data: { user: { id: 1, username: 'nasa' } } }, 'outra')).toBeNull()
    expect(extractProfileUser(null, 'nasa')).toBeNull()
  })
})

describe('parseConnectionsPage', () => {
  it('normalizes handles and reads pagination metadata', () => {
    const parsed = parseConnectionsPage({
      users: [{ username: 'Ana' }, { username: 'ana' }, { username: 'Bia' }, { username: 'in valido' }, {}],
      next_max_id: 123,
      has_more: true,
      should_limit_list_of_followers: true,
      status: 'ok',
    })

    expect(parsed).toEqual({
      usernames: ['ana', 'bia'],
      nextMaxId: '123',
      hasMore: true,
      limitedByInstagram: true,
      status: 'ok',
      message: '',
    })
  })
})

describe('collectConnections', () => {
  it('pages through results, deduplicates and reports progress', async () => {
    const pages = {
      null: { users: [{ username: 'bia' }, { username: 'ana' }], next_max_id: 'p2', has_more: true },
      p2: { users: [{ username: 'ana' }, { username: 'caio' }], next_max_id: 'p3', has_more: true },
      p3: { users: [{ username: 'duda' }], has_more: false },
    }
    const progress = []

    const result = await collectConnections({
      limit: 50,
      fetchPage: async (maxId) => pages[maxId ?? 'null'],
      onProgress: (item) => progress.push(item),
      sleep: async () => {},
    })

    expect(result).toEqual({
      usernames: ['ana', 'bia', 'caio', 'duda'],
      truncated: false,
      limitedByInstagram: false,
      pages: 3,
    })
    expect(progress).toEqual([
      { loaded: 2, page: 1 },
      { loaded: 3, page: 2 },
      { loaded: 4, page: 3 },
    ])
  })

  it('marks the result as truncated when the limit is reached', async () => {
    const result = await collectConnections({
      limit: 2,
      fetchPage: async () => ({ users: [{ username: 'ana' }, { username: 'bia' }, { username: 'caio' }], next_max_id: 'x', has_more: true }),
      sleep: async () => {},
    })

    expect(result.usernames).toEqual(['ana', 'bia'])
    expect(result.truncated).toBe(true)
  })

  it('stops on a repeated cursor and keeps Instagram limits', async () => {
    const result = await collectConnections({
      limit: 50,
      fetchPage: async () => ({ users: [{ username: 'ana' }], next_max_id: 'same', has_more: true, should_limit_list_of_followers: true }),
      sleep: async () => {},
      maxPages: 5,
    })

    expect(result.pages).toBe(2)
    expect(result.limitedByInstagram).toBe(true)
  })
})
