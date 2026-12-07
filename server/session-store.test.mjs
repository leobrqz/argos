import { describe, expect, it } from 'vitest'
import { manualSessionToCookies, parseManualInput } from './session-store.mjs'

const sessionId = 'a'.repeat(24)

describe('manual Instagram session', () => {
  it('defaults to Firefox and keeps the selected browser', () => {
    const firefox = parseManualInput(`sessionid=${sessionId}`)
    expect(firefox).toMatchObject({ browser: 'firefox', source: 'manual' })
    expect(manualSessionToCookies(firefox)).toMatchObject({ browser: 'firefox', browserName: 'Firefox' })

    const chrome = parseManualInput(`sessionid=${sessionId}`, '', 'chrome')
    expect(chrome).toMatchObject({ browser: 'chrome', source: 'manual' })
    expect(manualSessionToCookies(chrome)).toMatchObject({ browser: 'chrome', browserName: 'Chrome/Chromium' })
  })

  it('rejects empty or short session ids', () => {
    expect(parseManualInput('')).toBeNull()
    expect(parseManualInput('curto')).toBeNull()
  })
})
