const TIMEOUT_MS = 10000

export async function postWebhook(webhook, payload, { timeoutMs = TIMEOUT_MS } = {}) {
  const response = await fetch(webhook.url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'user-agent': 'Argos/1.0 (+local)',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  })
  return response
}

export async function deliverToWebhooks({ archive, event, payload, logger = console, timeoutMs = TIMEOUT_MS }) {
  const hooks = archive.loadWebhooks().filter((webhook) => webhook.enabled && webhook.events.includes(event))
  const results = []
  for (const hook of hooks) {
    try {
      const response = await postWebhook(hook, payload, { timeoutMs })
      const error = response.ok ? null : `HTTP ${response.status}`
      archive.recordWebhookDelivery(hook.id, response.status, error)
      results.push({ id: hook.id, name: hook.name, ok: response.ok, status: response.status, error })
      if (!response.ok) logger.warn?.(`[argos] webhook ${hook.name}: HTTP ${response.status}`)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Falha de rede'
      archive.recordWebhookDelivery(hook.id, null, message)
      results.push({ id: hook.id, name: hook.name, ok: false, error: message })
      logger.warn?.(`[argos] webhook ${hook.name}: ${message}`)
    }
  }
  return results
}

export function testPayload(webhook) {
  return {
    event: 'sweep.test',
    sentAt: new Date().toISOString(),
    sweep: { id: 'teste', name: 'Teste do Argos', recurrence: 'once' },
    run: { id: 'teste', status: 'done', trigger: 'manual', startedAt: Date.now(), finishedAt: Date.now() },
    item: null,
    error: null,
    summary: { total: 1, done: 1, failed: 0, skipped: 0, status: 'done' },
    text: [
      `## Teste do webhook “${webhook.name}”`,
      '- O Argos conseguiu entregar este payload.',
      '- Quando uma varredura rodar, você recebe started, error e finished com o resumo.',
    ].join('\n'),
  }
}
