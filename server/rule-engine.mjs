import { eventKey, matchesRule, renderTemplate } from './rules-core.mjs'
import { postWebhook } from './webhooks.mjs'

function mergeTags(current, extra) {
  return [...new Set([...(Array.isArray(current) ? current : []), ...(Array.isArray(extra) ? extra : [])])].slice(0, 12)
}

export function createRuleEngine({ archive, logger = console }) {
  async function applyAction(rule, event) {
    const handle = event.handle || event.account
    const account = event.account
    if (rule.action === 'alert') {
      const target = handle || account
      archive.saveAlert(target, {
        level: rule.actionConfig.level,
        reason: renderTemplate(rule.actionConfig.reason, event),
      })
      return `alerta em @${target}`
    }
    if (rule.action === 'note') {
      const target = handle || account
      if (!target) throw new Error('Evento sem handle para anotar.')
      const current = archive.getDossier(target)?.notes ?? { note: '', tags: [] }
      const line = renderTemplate(rule.actionConfig.text, event)
      archive.saveNotes(target, {
        note: [current.note, line].filter(Boolean).join('\n'),
        tags: mergeTags(current.tags, rule.actionConfig.tags),
      })
      return `nota em @${target}`
    }
    if (rule.action === 'radar') {
      const target = handle || account
      if (!target) throw new Error('Evento sem handle para o radar.')
      archive.addRadarHandle(target, renderTemplate(rule.actionConfig.note, event))
      return `@${target} no radar`
    }
    if (rule.action === 'webhook') {
      const webhook = archive.loadWebhooks().find((item) => item.id === rule.actionConfig.webhookId)
      if (!webhook) throw new Error('Webhook da regra não existe mais.')
      const payload = {
        event: 'rule.triggered',
        sentAt: new Date().toISOString(),
        rule: { id: rule.id, name: rule.name, trigger: rule.trigger, action: rule.action },
        event,
        text: [
          `## Regra “${rule.name}” disparou`,
          `- Evento: ${event.type}`,
          event.handle ? `- Handle: @${event.handle}` : '',
          event.account ? `- Perfil: @${event.account}` : '',
          event.count !== undefined ? `- Contagem: ${event.count}` : '',
          `- Quando: ${new Date(Number(event.at) || Date.now()).toLocaleString('pt-BR')}`,
        ].filter(Boolean).join('\n'),
      }
      const response = await postWebhook(webhook, payload)
      archive.recordWebhookDelivery(webhook.id, response.status, response.ok ? null : `HTTP ${response.status}`)
      if (!response.ok) throw new Error(`Webhook respondeu HTTP ${response.status}.`)
      return `webhook ${webhook.name}`
    }
    throw new Error('Ação desconhecida.')
  }

  async function evaluate(events = []) {
    const rules = archive.loadRules().filter((rule) => rule.enabled)
    if (rules.length === 0 || events.length === 0) return []
    const alerts = new Set(archive.loadAlerts().map((alert) => alert.handle))
    const results = []
    for (const raw of events) {
      const event = {
        ...raw,
        alerted: Boolean(raw.alerted || alerts.has(raw.account) || alerts.has(raw.handle)),
      }
      for (const rule of rules) {
        if (!matchesRule(rule, event)) continue
        if (archive.hasRuleRun(rule.id, eventKey(event))) continue
        try {
          const message = await applyAction(rule, event)
          archive.recordRuleRun({ rule, event, status: 'ok', message })
          results.push({ ruleId: rule.id, ruleName: rule.name, event, status: 'ok', message })
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Falha ao executar a regra.'
          archive.recordRuleRun({ rule, event, status: 'error', message })
          results.push({ ruleId: rule.id, ruleName: rule.name, event, status: 'error', message })
          logger.warn?.(`[argos] regra "${rule.name}": ${message}`)
        }
      }
    }
    return results
  }

  return { evaluate }
}
