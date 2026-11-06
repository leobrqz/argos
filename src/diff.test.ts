import { describe, expect, it } from 'vitest'
import { compareSnapshots } from './diff'
import type { SnapshotLists } from './db'

function lists(snapshotKey: string, followers: string[], following: string[]): SnapshotLists {
  return { snapshotKey, followers, following }
}

describe('compareSnapshots', () => {
  it('classifica adições e remoções sem confundir seguidores com seguindo', () => {
    const previous = lists('old', ['ana', 'bia', 'caio'], ['duda', 'enzo'])
    const current = lists('new', ['ana', 'caio', 'lia'], ['enzo', 'fabi'])

    expect(compareSnapshots(current, previous)).toEqual({
      newFollowers: ['lia'],
      missingFollowers: ['bia'],
      newFollowing: ['fabi'],
      stoppedFollowing: ['duda'],
    })
  })

  it('retorna quatro listas vazias quando não houve diferença', () => {
    const previous = lists('old', ['ana', 'bia'], ['caio'])
    const current = lists('new', ['ana', 'bia'], ['caio'])

    expect(compareSnapshots(current, previous)).toEqual({
      newFollowers: [],
      missingFollowers: [],
      newFollowing: [],
      stoppedFollowing: [],
    })
  })
})
