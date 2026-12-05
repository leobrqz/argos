import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveDataDir } from './paths.mjs'

const original = process.env.ARGOS_DATA_DIR

afterEach(() => {
  if (original === undefined) delete process.env.ARGOS_DATA_DIR
  else process.env.ARGOS_DATA_DIR = original
})

describe('server paths', () => {
  it('resolves an explicit data directory', () => {
    expect(resolveDataDir('relative/data')).toBe(path.resolve('relative/data'))
    expect(resolveDataDir('')).toBe(path.resolve(path.join(process.cwd(), 'data')))
  })

  it('uses ARGOS_DATA_DIR when set', () => {
    process.env.ARGOS_DATA_DIR = path.join(process.cwd(), 'tmp-argos-data')
    expect(resolveDataDir()).toBe(path.resolve(process.env.ARGOS_DATA_DIR))
  })
})
