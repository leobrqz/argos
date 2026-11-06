import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBackup, db, loadAccountData, loadSnapshotLists, removeAccount, restoreBackup, saveSnapshot } from './db'

describe('local snapshot archive', () => {
  beforeEach(async () => {
    await db.delete()
    await db.open()
  })

  afterEach(async () => {
    await db.delete()
  })

  it('stores each capture, restores complete lists idempotently, and removes an account history', async () => {
    const first = await saveSnapshot('My_Profile', {
      followers: ['ana', 'bia'],
      following: ['caio'],
      sourceFiles: ['followers_1.json', 'following.json'],
    })
    const second = await saveSnapshot('@my_profile', {
      followers: ['ana', 'duda'],
      following: ['caio', 'enzo'],
      sourceFiles: ['followers_1.json', 'following.json'],
    })

    expect(second.capturedAt).toBeGreaterThan(first.capturedAt)
    expect(second.followersCount).toBe(2)
    expect(second.followingCount).toBe(2)
    await expect(loadSnapshotLists(first.snapshotKey)).resolves.toMatchObject({ followers: ['ana', 'bia'], following: ['caio'] })

    const backup = await createBackup()
    expect(backup.snapshots).toHaveLength(2)
    expect(backup.lists).toHaveLength(2)

    await removeAccount('my_profile')
    await expect(loadAccountData()).resolves.toEqual({ accounts: [], snapshots: [] })
    expect(await restoreBackup(backup)).toBe(2)
    expect(await restoreBackup(backup)).toBe(2)
    const restored = await loadAccountData()
    expect(restored.accounts.map((account) => account.handle)).toEqual(['my_profile'])
    expect(restored.snapshots).toHaveLength(2)
    await expect(loadSnapshotLists(second.snapshotKey)).resolves.toMatchObject({ followers: ['ana', 'duda'], following: ['caio', 'enzo'] })

    await removeAccount('my_profile')
    await expect(loadSnapshotLists(second.snapshotKey)).resolves.toBeUndefined()
  })

  it('preserva os avisos de lista parcial no snapshot e no backup', async () => {
    const snapshot = await saveSnapshot('@perfil', {
      followers: ['ana'],
      following: ['bia'],
      sourceFiles: ['varredura ao vivo'],
      truncated: true,
      limitedByInstagram: true,
    })

    expect(snapshot).toMatchObject({ truncated: true, limitedByInstagram: true, sourceFiles: ['varredura ao vivo'] })

    const backup = await createBackup()
    await removeAccount('perfil')
    expect(await restoreBackup(backup)).toBe(1)
    const restored = await loadAccountData()
    expect(restored.snapshots[0]).toMatchObject({ truncated: true, limitedByInstagram: true })
  })
})
