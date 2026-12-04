import { describe, expect, it } from 'vitest'
import {
  buildRunSummary,
  computeRunSchedule,
  formatRunMarkdown,
  manualRunSchedule,
  nextOccurrence,
  normalizeSweepInput,
  parseClock,
  summarizeChange,
  webhookPayload,
} from './sweep-core.mjs'

describe('sweep core', () => {
  it('parses and validates clock values', () => {
    expect(parseClock('09:30')).toEqual({ hours: 9, minutes: 30, value: '09:30' })
    expect(parseClock('23:59')).toMatchObject({ hours: 23, minutes: 59 })
    expect(parseClock('24:00')).toBeNull()
    expect(parseClock('9:30')).toBeNull()
    expect(parseClock('')).toBeNull()
  })

  it('normalizes a sweep and sorts its items by time', () => {
    const sweep = normalizeSweepInput({
      name: '  Rotina  ',
      recurrence: 'weekly',
      weekdays: [5, 1, 1, 9],
      items: [
        { handle: '@Bia', time: '11:00', limit: 2000 },
        { handle: 'ana', time: '09:00' },
        { handle: 'bia', time: '10:00' },
      ],
    })
    expect(sweep).toMatchObject({ name: 'Rotina', recurrence: 'weekly', weekdays: [1, 5], enabled: true })
    expect(sweep.items).toEqual([
      { handle: 'ana', time: '09:00', limit: 5000 },
      { handle: 'bia', time: '10:00', limit: 2000 },
    ])
  })

  it('rejects incomplete sweeps', () => {
    expect(() => normalizeSweepInput({ name: '', items: [{ handle: 'ana', time: '09:00' }] })).toThrow(/nome/i)
    expect(() => normalizeSweepInput({ name: 'x', items: [] })).toThrow(/perfil/i)
    expect(() => normalizeSweepInput({ name: 'x', items: [{ handle: 'ana', time: '99:99' }] })).toThrow(/horário/i)
    expect(() => normalizeSweepInput({ name: 'x', recurrence: 'weekly', weekdays: [], items: [{ handle: 'ana', time: '09:00' }] })).toThrow(/dia/i)
  })

  it('computes the next occurrence for daily, weekly and once', () => {
    const items = [{ handle: 'ana', time: '09:30', limit: 5000 }]
    const before = new Date(2026, 10, 26, 8, 0, 0).getTime()
    const after = new Date(2026, 10, 26, 10, 0, 0).getTime()

    expect(nextOccurrence({ recurrence: 'daily', items }, before)).toBe(new Date(2026, 10, 26, 9, 30).getTime())
    expect(nextOccurrence({ recurrence: 'daily', items }, after)).toBe(new Date(2026, 10, 27, 9, 30).getTime())
    expect(nextOccurrence({ recurrence: 'once', items }, after)).toBe(new Date(2026, 10, 27, 9, 30).getTime())

    const wednesday = new Date(2026, 10, 25, 12, 0, 0)
    expect(nextOccurrence({ recurrence: 'weekly', weekdays: [1, 3], items }, wednesday.getTime())).toBe(new Date(2026, 10, 30, 9, 30).getTime())
  })

  it('builds absolute item schedules for a run', () => {
    const base = new Date(2026, 10, 26, 9, 0, 0).getTime()
    const schedule = computeRunSchedule([
      { id: 'b', handle: 'bia', time: '10:00', limit: 5000 },
      { id: 'a', handle: 'ana', time: '09:00', limit: 5000 },
    ], base)
    expect(schedule.map((item) => item.handle)).toEqual(['ana', 'bia'])
    expect(schedule[0].scheduledAt).toBe(new Date(2026, 10, 26, 9, 0, 0).getTime())
    expect(schedule[1].scheduledAt).toBe(new Date(2026, 10, 26, 10, 0, 0).getTime())
  })

  it('spaces manual items a little apart', () => {
    const from = 1000000
    const schedule = manualRunSchedule([
      { handle: 'ana', time: '09:00', limit: 5000 },
      { handle: 'bia', time: '10:00', limit: 5000 },
    ], from)
    expect(schedule[0].scheduledAt).toBe(from)
    expect(schedule[1].scheduledAt).toBe(from + 1500)
  })

  it('summarizes changes between two snapshots', () => {
    const summary = summarizeChange({
      handle: 'ana',
      before: { capturedAt: 1, followersCount: 3, followingCount: 2 },
      after: { snapshotKey: 'k', capturedAt: 2, followersCount: 4, followingCount: 2 },
      previousLists: { followers: ['a', 'b', 'c'], following: ['b', 'd'] },
      lists: { followers: ['a', 'b', 'd', 'e'], following: ['b', 'd'] },
    })
    expect(summary.before).toMatchObject({ followers: 3, following: 2, mutuals: 1 })
    expect(summary.after).toMatchObject({ followers: 4, following: 2, mutuals: 2 })
    expect(summary.newFollowers).toEqual(['d', 'e'])
    expect(summary.lostFollowers).toEqual(['c'])
    expect(summary.newMutuals).toEqual(['d'])
    expect(summary.lostMutuals).toEqual([])
  })

  it('formats a run summary for webhooks', () => {
    const items = [{
      id: 'i',
      handle: 'ana',
      time: '09:00',
      status: 'done',
      error: null,
      summary: {
        handle: 'ana',
        firstSnapshot: false,
        before: { capturedAt: 1, followers: 10, following: 5, mutuals: 3 },
        after: { capturedAt: 2, followers: 12, following: 5, mutuals: 4 },
        newFollowers: ['bia'],
        lostFollowers: [],
        newFollowing: [],
        stoppedFollowing: [],
        newMutuals: ['bia'],
        lostMutuals: [],
      },
    }]
    const run = { id: 'r', status: 'done', trigger: 'scheduled', startedAt: 1, finishedAt: 61000, summary: { total: 1, done: 1, failed: 0, skipped: 0 } }
    const sweep = { id: 's', name: 'Rotina', recurrence: 'daily' }
    const text = formatRunMarkdown({ sweep, run, items })
    expect(text).toContain('Varredura “Rotina”')
    expect(text).toContain('@ana')
    expect(text).toContain('Novos seguidores: @bia')
    expect(buildRunSummary(items)).toMatchObject({ total: 1, done: 1, failed: 0, status: 'done' })

    const payload = webhookPayload({ event: 'finished', sweep, run, items })
    expect(payload.event).toBe('sweep.finished')
    expect(payload.text).toContain('@ana')
    expect(payload.run.status).toBe('done')

    const failedText = formatRunMarkdown({
      sweep,
      run: { ...run, status: 'error' },
      event: 'error',
      error: 'Perfil não encontrado.',
      items: [{ id: 'x', handle: 'fantasma', status: 'error', error: 'Perfil não encontrado.', summary: {} }],
    })
    expect(failedText).toContain('@fantasma')
    expect(failedText).toContain('Perfil não encontrado.')
  })
})
