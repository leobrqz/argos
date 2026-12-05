import { describe, expect, it } from 'vitest'
import { booleanFlag, listFlag, numberFlag, parseArgv, parseDurationDays, parseSince, requireArg, splitHandles, stringFlag } from './args.mjs'

describe('cli args', () => {
  it('parses positionals, boolean flags and values', () => {
    const { positionals, flags } = parseArgv(['scan', '@perfil', '--limit', '100', '--no-save', '--json'])
    expect(positionals).toEqual(['scan', '@perfil'])
    expect(flags).toMatchObject({ limit: '100', 'no-save': true, json: true })
    expect(booleanFlag(flags, 'no-save')).toBe(true)
    expect(numberFlag(flags, 'limit', 5000)).toBe(100)
  })

  it('parses --key=value and repeatable flags', () => {
    const { flags } = parseArgv(['sweeps', 'create', '--name=Rotina', '--item', '@a@17:00', '--item', '@b@18:00', '--weekday', 'seg', '--weekday', 'qua'])
    expect(stringFlag(flags, 'name')).toBe('Rotina')
    expect(listFlag(flags, 'item')).toEqual(['@a@17:00', '@b@18:00'])
    expect(listFlag(flags, 'weekday')).toEqual(['seg', 'qua'])
    expect(listFlag(flags, 'tags')).toEqual([])
  })

  it('stops parsing flags after --', () => {
    const { positionals, flags } = parseArgv(['search', '--', '--json', '@perfil'])
    expect(positionals).toEqual(['search', '--json', '@perfil'])
    expect(flags.json).toBeUndefined()
  })

  it('parses durations, dates and handles', () => {
    expect(parseDurationDays('7', 30)).toBe(7)
    expect(parseDurationDays('2w', 30)).toBe(14)
    expect(parseDurationDays('3dias', 30)).toBe(3)
    expect(parseDurationDays('', 30)).toBe(30)
    expect(parseSince('0')).toBe(0)
    expect(parseSince('2')).toBeGreaterThan(0)
    expect(parseSince('2026-12-01')).toBeGreaterThan(0)
    expect(splitHandles('@A, b,@c')).toEqual(['a', 'b', 'c'])
    expect(() => requireArg([], 0, 'faltou')).toThrow(/faltou/)
  })
})
