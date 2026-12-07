import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import {
  Check,
  CircleAlert,
  Loader2,
  Pause,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  TriangleAlert,
  WandSparkles,
  X,
  Zap,
} from 'lucide-react'
import { ApiError } from './api'
import { loadWebhooks, type Webhook } from './sweeps'
import {
  createRule,
  deleteRule,
  loadRules,
  previewRule,
  setRuleEnabled,
  updateRule,
  type Rule,
  type RuleAction,
  type RuleInput,
  type RulePreview,
  type RuleRun,
  type RuleTrigger,
} from './rules'

const TRIGGERS: Array<{ value: RuleTrigger; label: string; hint: string }> = [
  { value: 'radar-appeared', label: 'Handle do radar apareceu', hint: 'Quando um @ do radar entra em uma lista monitorada.' },
  { value: 'radar-disappeared', label: 'Handle do radar sumiu', hint: 'Quando um @ do radar deixa de aparecer.' },
  { value: 'radar-relation', label: 'Relação do radar mudou', hint: 'Seguidor → mútuo, mútuo → seguindo, etc.' },
  { value: 'new-follower', label: 'Novo seguidor', hint: 'Alguém começou a seguir um perfil monitorado.' },
  { value: 'lost-follower', label: 'Seguidor perdido', hint: 'Alguém deixou de seguir um perfil monitorado.' },
  { value: 'new-following', label: 'Passou a seguir', hint: 'Um perfil monitorado começou a seguir alguém.' },
  { value: 'stopped-following', label: 'Deixou de seguir', hint: 'Um perfil monitorado deixou de seguir alguém.' },
  { value: 'became-mutual', label: 'Virou mútuo', hint: 'Uma relação passou a ser mútua.' },
  { value: 'lost-mutual', label: 'Mútuo terminou', hint: 'Uma relação deixou de ser mútua.' },
  { value: 'follower-drop', label: 'Queda de seguidores', hint: 'Perda acima do limite em uma verificação.' },
  { value: 'follower-gain', label: 'Ganho de seguidores', hint: 'Ganho acima do limite em uma verificação.' },
  { value: 'identity-change', label: 'Perfil mudou de @', hint: 'O mesmo ID apareceu com outro nome de usuário.' },
]

const ACTIONS: Array<{ value: RuleAction; label: string }> = [
  { value: 'alert', label: 'Criar/atualizar alerta' },
  { value: 'webhook', label: 'Disparar webhook' },
  { value: 'note', label: 'Adicionar nota ao dossiê' },
  { value: 'radar', label: 'Adicionar ao radar' },
]

const TRIGGER_LABEL = new Map(TRIGGERS.map((trigger) => [trigger.value, trigger.label]))
const ACTION_LABEL = new Map(ACTIONS.map((action) => [action.value, action.label]))

function formatDate(value: number | null): string {
  if (!value) return '—'
  return new Date(value).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function scopeSummary(rule: Rule): string {
  const parts = []
  if (rule.scope.accounts.length) parts.push(`${rule.scope.accounts.length} conta${rule.scope.accounts.length === 1 ? '' : 's'}`)
  if (rule.scope.handles.length) parts.push(`${rule.scope.handles.length} handle${rule.scope.handles.length === 1 ? '' : 's'}`)
  if (rule.trigger === 'follower-drop' || rule.trigger === 'follower-gain') parts.push(`limite ${rule.scope.threshold}`)
  if (rule.trigger === 'radar-relation' && rule.scope.relation) parts.push(rule.scope.relation)
  if (rule.scope.alertedOnly) parts.push('só sinalizados')
  return parts.length ? parts.join(' · ') : 'todos os perfis'
}

export function RulesPage({ accounts }: { accounts: string[] }) {
  const [rules, setRules] = useState<Rule[]>([])
  const [runs, setRuns] = useState<RuleRun[]>([])
  const [webhooks, setWebhooks] = useState<Webhook[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editor, setEditor] = useState<{ rule?: Rule } | null>(null)
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState('')

  const load = async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const [ruleData, hookData] = await Promise.all([loadRules(), loadWebhooks()])
      setRules(ruleData.rules)
      setRuns(ruleData.runs)
      setWebhooks(hookData)
      setError('')
    } catch (reason) {
      if (!silent) setError(reason instanceof ApiError ? reason.message : 'Não consegui carregar as regras.')
    } finally {
      if (!silent) setLoading(false)
    }
  }

  useEffect(() => { void load() }, [])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 4500)
    return () => window.clearTimeout(timer)
  }, [notice])

  const handleSave = async (input: RuleInput) => {
    setSaving(true)
    try {
      if (editor?.rule) await updateRule(editor.rule.id, input)
      else await createRule(input)
      setEditor(null)
      setNotice(editor?.rule ? 'Regra atualizada.' : 'Regra criada.')
      await load(true)
    } finally {
      setSaving(false)
    }
  }

  const toggle = async (rule: Rule) => {
    setBusy(`toggle:${rule.id}`)
    try {
      await setRuleEnabled(rule.id, !rule.enabled)
      setNotice(rule.enabled ? `“${rule.name}” pausada.` : `“${rule.name}” ativada.`)
      await load(true)
    } catch (reason) {
      setNotice(reason instanceof ApiError ? reason.message : 'Não consegui alterar a regra.')
    } finally {
      setBusy('')
    }
  }

  const remove = async (rule: Rule) => {
    if (!window.confirm(`Excluir a regra “${rule.name}”?`)) return
    setBusy(`delete:${rule.id}`)
    try {
      await deleteRule(rule.id)
      setNotice(`“${rule.name}” excluída.`)
      await load(true)
    } catch (reason) {
      setNotice(reason instanceof ApiError ? reason.message : 'Não consegui excluir a regra.')
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="rules-page">
      {notice && <div className="sweeps-notice is-success"><Check size={14} /><span>{notice}</span></div>}
      {error && <div className="sweeps-notice is-error"><CircleAlert size={14} /><span>{error}</span><button onClick={() => { void load() }}>Tentar de novo</button></div>}

      <section className="rules-hero">
        <div>
          <span className="activity-eyebrow">Automação</span>
          <h2>Regras automáticas</h2>
          <p>Quando algo acontecer nas verificações, no radar ou na identidade, o Argos executa uma ação sozinho: alerta, webhook, nota ou radar.</p>
        </div>
        <div className="rules-hero__actions">
          <button className="text-button" onClick={() => { void load() }}><RefreshCw size={13} /> Atualizar</button>
          <button className="button button--accent" onClick={() => setEditor({})}><Plus size={14} /> Nova regra</button>
        </div>
      </section>

      {loading ? (
        <div className="activity-loading"><Loader2 size={18} className="sweep-spin" /><span>Abrindo as regras…</span></div>
      ) : rules.length === 0 ? (
        <div className="activity-empty">
          <span className="activity-empty__icon"><WandSparkles size={22} /></span>
          <strong>Nenhuma regra ainda</strong>
          <p>Crie uma regra para o Argos agir sem você precisar abrir a tela.</p>
          <button className="button button--outline button--small" onClick={() => setEditor({})}><Plus size={14} /> Criar a primeira</button>
        </div>
      ) : (
        <section className="rule-grid">
          {rules.map((rule) => (
            <article className={`rule-card ${rule.enabled ? '' : 'is-paused'}`} key={rule.id}>
              <header className="rule-card__head">
                <span className="rule-card__icon"><WandSparkles size={15} /></span>
                <div><strong>{rule.name}</strong><small>{TRIGGER_LABEL.get(rule.trigger) ?? rule.trigger}</small></div>
                <span className={`rule-pill ${rule.enabled ? 'is-on' : 'is-off'}`}>{rule.enabled ? 'Ativa' : 'Pausada'}</span>
              </header>
              <div className="rule-card__flow">
                <span>{scopeSummary(rule)}</span>
                <em>→</em>
                <strong>{ACTION_LABEL.get(rule.action) ?? rule.action}</strong>
              </div>
              <div className="rule-card__meta">
                <span>Disparos: {rule.triggerCount}</span>
                <span>Último: {formatDate(rule.lastTriggeredAt)}</span>
              </div>
              <footer className="rule-card__actions">
                <button className="text-button" onClick={() => { void toggle(rule) }} disabled={busy === `toggle:${rule.id}`}>{rule.enabled ? <Pause size={13} /> : <Zap size={13} />} {rule.enabled ? 'Pausar' : 'Ativar'}</button>
                <button className="text-button" onClick={() => setEditor({ rule })}><Pencil size={13} /> Editar</button>
                <button className="text-button is-danger" onClick={() => { void remove(rule) }} disabled={busy === `delete:${rule.id}`}><Trash2 size={13} /> Excluir</button>
              </footer>
            </article>
          ))}
        </section>
      )}

      <section className="rules-section">
        <header><div><h3>Últimos disparos</h3><span>Cada evento só executa uma regra uma vez.</span></div></header>
        {runs.length === 0 ? (
          <div className="compare-empty">Nenhum disparo registrado ainda.</div>
        ) : (
          <div className="rule-runs">
            {runs.slice(0, 40).map((run) => (
              <div className={`rule-run is-${run.status}`} key={run.id}>
                <span className="rule-run__dot" />
                <div><strong>{run.ruleName}</strong><small>{run.eventType}{run.handle ? ` · @${run.handle}` : ''}{run.account ? ` · @${run.account}` : ''}</small></div>
                <span className="rule-run__message">{run.message || (run.status === 'ok' ? 'Executado' : 'Falhou')}</span>
                <time>{formatDate(run.at)}</time>
              </div>
            ))}
          </div>
        )}
      </section>

      {editor && <RuleEditor rule={editor.rule} accounts={accounts} webhooks={webhooks} saving={saving} onClose={() => setEditor(null)} onSave={handleSave} />}
    </div>
  )
}

function RuleEditor({ rule, accounts, webhooks, saving, onClose, onSave }: {
  rule?: Rule
  accounts: string[]
  webhooks: Webhook[]
  saving: boolean
  onClose: () => void
  onSave: (input: RuleInput) => Promise<void>
}) {
  const [name, setName] = useState(rule?.name ?? '')
  const [enabled, setEnabled] = useState(rule?.enabled ?? true)
  const [trigger, setTrigger] = useState<RuleTrigger>(rule?.trigger ?? 'radar-appeared')
  const [scopeAccounts, setScopeAccounts] = useState<string[]>(rule?.scope.accounts ?? [])
  const [handles, setHandles] = useState((rule?.scope.handles ?? []).join(', '))
  const [threshold, setThreshold] = useState(rule?.scope.threshold ?? 5)
  const [relation, setRelation] = useState(rule?.scope.relation ?? '')
  const [alertedOnly, setAlertedOnly] = useState(rule?.scope.alertedOnly ?? false)
  const [action, setAction] = useState<RuleAction>(rule?.action ?? 'alert')
  const [level, setLevel] = useState(rule?.actionConfig.level ?? 'attention')
  const [reason, setReason] = useState(rule?.actionConfig.reason ?? '')
  const [webhookId, setWebhookId] = useState(rule?.actionConfig.webhookId ?? webhooks[0]?.id ?? '')
  const [noteText, setNoteText] = useState(rule?.actionConfig.text ?? '')
  const [noteTags, setNoteTags] = useState((rule?.actionConfig.tags ?? []).join(', '))
  const [radarNote, setRadarNote] = useState(rule?.actionConfig.note ?? '')
  const [formError, setFormError] = useState('')
  const [preview, setPreview] = useState<RulePreview | null>(null)
  const [previewing, setPreviewing] = useState(false)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const triggerHint = TRIGGERS.find((item) => item.value === trigger)?.hint ?? ''
  const needsThreshold = trigger === 'follower-drop' || trigger === 'follower-gain'

  const buildInput = (): RuleInput => {
    const actionConfig: RuleInput['actionConfig'] = action === 'alert'
      ? { level, reason }
      : action === 'webhook'
        ? { webhookId }
        : action === 'note'
          ? { text: noteText, tags: noteTags.split(',').map((tag) => tag.trim()).filter(Boolean) }
          : { note: radarNote }
    return {
      name: name.trim(),
      enabled,
      trigger,
      scope: {
        accounts: scopeAccounts,
        handles: handles.split(',').map((handle) => handle.trim().replace(/^@+/, '').toLowerCase()).filter(Boolean),
        threshold,
        relation: relation as RuleInput['scope']['relation'],
        alertedOnly,
      },
      action,
      actionConfig,
    }
  }

  const testRule = async () => {
    setFormError('')
    setPreviewing(true)
    try {
      setPreview(await previewRule(buildInput()))
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : 'Não consegui simular a regra.')
    } finally {
      setPreviewing(false)
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setFormError('')
    if (!name.trim()) return setFormError('Dê um nome para a regra.')
    if (action === 'webhook' && !webhookId) return setFormError('Escolha um webhook.')
    if (action === 'note' && !noteText.trim()) return setFormError('Escreva o texto da nota.')
    void onSave(buildInput()).catch((error) => setFormError(error instanceof ApiError ? error.message : 'Não consegui salvar a regra.'))
  }

  return (
    <div className="sweep-modal" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="sweep-dialog" role="dialog" aria-modal="true" aria-labelledby="rule-editor-title">
        <header className="sweep-dialog__head">
          <div><span className="sweep-eyebrow">{rule ? 'Editar regra' : 'Nova regra'}</span><h2 id="rule-editor-title">{rule ? rule.name : 'Quando isto acontecer, faça aquilo'}</h2></div>
          <button className="icon-button" onClick={onClose} aria-label="Fechar"><X size={16} /></button>
        </header>
        <form onSubmit={submit}>
          <div className="sweep-dialog__body">
            <label className="sweep-field"><span>Nome da regra</span><input value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex.: Avisar quando o radar virar mútuo" autoFocus /></label>

            <label className="sweep-field"><span>Gatilho</span>
              <select value={trigger} onChange={(event) => setTrigger(event.target.value as RuleTrigger)} className="rule-select">
                {TRIGGERS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
              <small className="rule-hint">{triggerHint}</small>
            </label>

            <div className="sweep-field">
              <span>Contas monitoradas <small>(vazio = todas)</small></span>
              <div className="rule-accounts">
                {accounts.map((account) => (
                  <button type="button" key={account} className={scopeAccounts.includes(account) ? 'is-active' : ''} onClick={() => setScopeAccounts((current) => current.includes(account) ? current.filter((item) => item !== account) : [...current, account])}>@{account}</button>
                ))}
              </div>
            </div>

            <div className="rule-row">
              <label className="sweep-field"><span>Handles específicos <small>(opcional)</small></span><input value={handles} data-privacy-handle onChange={(event) => setHandles(event.target.value)} placeholder="alvo1, alvo2" /></label>
              {needsThreshold && <label className="sweep-field rule-threshold"><span>Limite</span><input type="number" min={1} value={threshold} onChange={(event) => setThreshold(Number(event.target.value) || 1)} /></label>}
              {trigger === 'radar-relation' && <label className="sweep-field rule-threshold"><span>Relação</span><select value={relation} onChange={(event) => setRelation(event.target.value as RuleInput['scope']['relation'])}><option value="">qualquer</option><option value="mutual">mútuo</option><option value="follower">seguidor</option><option value="following">seguindo</option></select></label>}
            </div>

            {['new-follower', 'lost-follower', 'new-following', 'stopped-following', 'became-mutual', 'lost-mutual', 'follower-drop', 'follower-gain'].includes(trigger) && (
              <label className="sweep-check"><input type="checkbox" checked={alertedOnly} onChange={(event) => setAlertedOnly(event.target.checked)} /><span><strong>Só perfis sinalizados</strong><small>A regra ignora contas sem alerta.</small></span></label>
            )}

            <label className="sweep-field"><span>Ação</span>
              <select value={action} onChange={(event) => setAction(event.target.value as RuleAction)} className="rule-select">
                {ACTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </label>

            {action === 'alert' && (
              <div className="rule-action-box">
                <div className="alert-level-picker">
                  <button type="button" className={level === 'attention' ? 'is-active is-attention' : ''} onClick={() => setLevel('attention')}><TriangleAlert size={14} /><span><strong>Atenção</strong><small>Vale acompanhar.</small></span></button>
                  <button type="button" className={level === 'danger' ? 'is-active is-danger' : ''} onClick={() => setLevel('danger')}><TriangleAlert size={14} /><span><strong>Perigo</strong><small>Situação grave.</small></span></button>
                </div>
                <label className="sweep-field"><span>Motivo <small>use {`{handle}`}, {`{account}`}, {`{type}`}</small></span><input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Ex.: {handle} apareceu em {account}" /></label>
              </div>
            )}
            {action === 'webhook' && (
              <label className="sweep-field"><span>Webhook</span><select value={webhookId} onChange={(event) => setWebhookId(event.target.value)} className="rule-select">{webhooks.map((webhook) => <option key={webhook.id} value={webhook.id}>{webhook.name}</option>)}</select></label>
            )}
            {action === 'note' && (
              <div className="rule-action-box">
                <label className="sweep-field"><span>Texto da nota</span><textarea value={noteText} onChange={(event) => setNoteText(event.target.value)} rows={3} placeholder="Ex.: {handle} apareceu em {account}" /></label>
                <label className="sweep-field"><span>Tags <small>(separadas por vírgula)</small></span><input value={noteTags} onChange={(event) => setNoteTags(event.target.value)} placeholder="radar, atenção" /></label>
              </div>
            )}
            {action === 'radar' && <label className="sweep-field"><span>Nota do radar <small>(opcional)</small></span><input value={radarNote} onChange={(event) => setRadarNote(event.target.value)} placeholder="Adicionado por regra" /></label>}

            <label className="sweep-check"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /><span><strong>Regra ativa</strong><small>Pausada, fica salva mas não executa.</small></span></label>
            <div className="rule-preview">
              <button type="button" className="button button--outline button--small" onClick={() => { void testRule() }} disabled={previewing}>{previewing ? <Loader2 size={13} className="sweep-spin" /> : <RefreshCw size={13} />} Testar com eventos recentes</button>
              {preview && (
                <div className="rule-preview__result">
                  <strong>{preview.total === 0 ? 'Nenhum evento recente corresponde.' : `${preview.total} evento${preview.total === 1 ? '' : 's'} recente${preview.total === 1 ? '' : 's'} corresponde${preview.total === 1 ? '' : 'm'}.`}</strong>
                  {preview.matches.slice(0, 5).map((match, index) => (
                    <span key={`${match.type}-${match.handle}-${index}`}>{match.type}{match.handle ? ` · @${match.handle}` : ''}{match.account ? ` · @${match.account}` : ''}</span>
                  ))}
                  <small>Simulação sem executar a ação.</small>
                </div>
              )}
            </div>
            {formError && <div className="sweep-form-error"><TriangleAlert size={13} /> {formError}</div>}
          </div>
          <footer className="sweep-dialog__footer">
            <span>Regras rodam depois de snapshots e do radar.</span>
            <div><button type="button" className="button button--outline" onClick={onClose}>Cancelar</button><button type="submit" className="button button--accent" disabled={saving}>{saving ? <Loader2 size={14} className="sweep-spin" /> : <Check size={14} />} Salvar regra</button></div>
          </footer>
        </form>
      </div>
    </div>
  )
}
