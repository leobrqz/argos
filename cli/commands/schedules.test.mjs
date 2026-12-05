import { describe, expect, it } from 'vitest'
import {
  buildSweepInput,
  buildSweepItems,
  buildWebhookInput,
  formatRunItem,
  normalizeClock,
  parseSweepItem,
  parseWeekdays,
} from './schedules.mjs'

describe('cli sweeps', () => {
  it('parses clock, items and weekdays', () => {
    expect(normalizeClock('9:05')).toBe('09:05')
    expect(() => normalizeClock('25:00')).toThrow(/Horário/)
    expect(parseSweepItem('@ana@17:00')).toEqual({ handle: 'ana', time: '17:00' })
    expect(parseSweepItem('bia 18:30')).toEqual({ handle: 'bia', time: '18:30' })
    expect(parseSweepItem('carla')).toEqual({ handle: 'carla', time: '09:00' })
    expect(parseWeekdays(['seg', '3', 'qua'])).toEqual([1, 3])
    expect(() => parseWeekdays(['feriado'])).toThrow(/Dia da semana/)
  })

  it('builds items from --item and --handle', () => {
    const fromItems = buildSweepItems({ item: ['@ana@17:00', '@bia@18:00'], limit: '100' })
    expect(fromItems).toEqual([
      { handle: 'ana', time: '17:00', limit: 100 },
      { handle: 'bia', time: '18:00', limit: 100 },
    ])
    const fromHandles = buildSweepItems({ handle: ['ana', 'bia'], time: '20:00' })
    expect(fromHandles).toEqual([
      { handle: 'ana', time: '20:00', limit: 5000 },
      { handle: 'bia', time: '20:00', limit: 5000 },
    ])
    expect(buildSweepItems({ 'clear-items': true }, [{ handle: 'ana', time: '17:00', limit: 1 }])).toEqual([])
    expect(buildSweepItems({ 'clear-items': true, item: ['@bia@10:00'] }, [{ handle: 'ana', time: '17:00', limit: 1 }])).toEqual([
      { handle: 'bia', time: '10:00', limit: 5000 },
    ])
  })

  it('builds and validates a sweep input', () => {
    const input = buildSweepInput({ flags: {
      name: 'Rotina',
      recurrence: 'weekly',
      weekday: ['seg', 'qua'],
      item: ['@ana@17:00'],
      limit: '250',
    } })
    expect(input).toMatchObject({ name: 'Rotina', enabled: true, recurrence: 'weekly', weekdays: [1, 3] })
    expect(input.items).toEqual([{ handle: 'ana', time: '17:00', limit: 250 }])
    expect(() => buildSweepInput({ flags: { name: 'X', recurrence: 'weekly' } })).toThrow(/weekday/)
    expect(() => buildSweepInput({ flags: { name: 'X', recurrence: 'daily' } })).toThrow(/perfil/)
  })

  it('builds webhook input and validates events', () => {
    const input = buildWebhookInput({ flags: {
      name: 'OpenCode',
      url: 'http://127.0.0.1:8790/opencode',
      event: ['started', 'finished'],
      disabled: true,
    } })
    expect(input).toEqual({
      name: 'OpenCode',
      url: 'http://127.0.0.1:8790/opencode',
      enabled: false,
      events: ['started', 'finished'],
    })
    expect(() => buildWebhookInput({ flags: { name: 'X', url: 'ftp://x' } })).toThrow(/http/)
    expect(() => buildWebhookInput({ flags: { name: 'X', url: 'http://x', event: ['nope'] } })).toThrow(/Evento/)
  })

  it('formats run item changes', () => {
    const lines = formatRunItem({
      handle: 'ana',
      summary: {
        firstSnapshot: false,
        before: { followers: 10, following: 5, mutuals: 4 },
        after: { followers: 12, following: 6, mutuals: 5 },
        newFollowers: ['novo'],
        lostFollowers: [],
        newFollowing: [],
        stoppedFollowing: ['antigo'],
        newMutuals: ['novo'],
        lostMutuals: [],
      },
    })
    expect(lines[0]).toContain('10 → 12 seguidores')
    expect(lines.join('\n')).toContain('+ seguidores: @novo')
    expect(lines.join('\n')).toContain('− seguindo: @antigo')
  })
})
