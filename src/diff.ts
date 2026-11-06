import type { SnapshotLists } from './db'

export type ChangeSet = {
  newFollowers: string[]
  missingFollowers: string[]
  newFollowing: string[]
  stoppedFollowing: string[]
}

export function compareSnapshots(current: SnapshotLists, previous: SnapshotLists): ChangeSet {
  const currentFollowers = new Set(current.followers)
  const previousFollowers = new Set(previous.followers)
  const currentFollowing = new Set(current.following)
  const previousFollowing = new Set(previous.following)

  return {
    newFollowers: [...currentFollowers].filter((handle) => !previousFollowers.has(handle)).sort((a, b) => a.localeCompare(b)),
    missingFollowers: [...previousFollowers].filter((handle) => !currentFollowers.has(handle)).sort((a, b) => a.localeCompare(b)),
    newFollowing: [...currentFollowing].filter((handle) => !previousFollowing.has(handle)).sort((a, b) => a.localeCompare(b)),
    stoppedFollowing: [...previousFollowing].filter((handle) => !currentFollowing.has(handle)).sort((a, b) => a.localeCompare(b)),
  }
}
