import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import {
  Check,
  CircleAlert,
  Copy,
  ExternalLink,
  Loader2,
  Pencil,
  Plus,
  ShieldAlert,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react'
import { ApiError } from './api'
import { loadAlerts, removeAlert, saveAlert, type Alert } from './alerts'
import type { AlertLevel } from './db'
import { maskIfPrivate } from './privacy'

const LEVEL_LABELS: Record<AlertLevel, string> = {
  attention: 'Atenção',
  danger: 'Perigo',
}

function formatDate(value: number | null): string {
  if (!value) return '—'
  return new Date(value).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function AlertCard({ alert, busy, onEdit, onRemove }: {
  alert: Alert
  busy: boolean
  onEdit: () => void
  onRemove: () => void
}) {
  return (
    <article className={`alert-card is-${alert.level}`}>
      <header className="alert-card__head">
        <span className="alert-card__avatar">{alert.handle.slice(0, 1).toUpperCase()}<TriangleAlert size={12} /></span>
        <div>
          <strong>@{alert.handle}</strong>
          <small><span className={`alert-level is-${alert.level}`}>{LEVEL_LABELS[alert.level]}</span> · atualizado em {formatDate(alert.updatedAt)}</small>
        </div>
        <a href={`https://www.instagram.com/${encodeURIComponent(alert.handle)}/`} target="_blank" rel="noreferrer" className="icon-button" aria-label={`Abrir @${alert.handle} no Instagram`}><ExternalLink size={14} /></a>
      </header>

      {alert.reason && <p className="alert-card__reason">{alert.reason}</p>}
      {!alert.reason && <p className="alert-card__reason is-empty">Sem motivo registrado. Edite para explicar por que este perfil está sinalizado.</p>}

      {alert.notes?.note && <blockquote className="alert-card__note"><strong>Nota do dossiê:</strong> {alert.notes.note}</blockquote>}
      {alert.notes?.tags?.length > 0 && (
        <div className="alert-card__tags">{alert.notes.tags.map((tag) => <span key={tag}>{tag}</span>)}</div>
      )}

      <footer className="alert-card__footer">
        <span className="alert-card__counts">
          {alert.followersCount === null
            ? 'Sem verificação própria'
            : `${alert.followersCount.toLocaleString('pt-BR')} seguidores · ${(alert.followingCount ?? 0).toLocaleString('pt-BR')} seguindo`}
          {alert.capturedAt ? ` · ${formatDate(alert.capturedAt)}` : ''}
        </span>
        <div className="alert-card__actions">
          <button type="button" className="text-button" onClick={onEdit}><Pencil size={13} /> Editar</button>
          <button type="button" className="text-button is-danger" onClick={onRemove} disabled={busy}><Trash2 size={13} /> Remover</button>
        </div>
      </footer>
    </article>
  )
}

export function AlertsPage({ accounts, onFlagsChanged }: { accounts: string[]; onFlagsChanged?: () => void | Promise<void> }) {
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editor, setEditor] = useState<{ alert?: Alert } | null>(null)
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState('')

  const load = async () => {
    setLoading(true)
    try {
      setAlerts(await loadAlerts())
      setError('')
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : 'Não consegui carregar os alertas.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void load() }, [])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 4500)
    return () => window.clearTimeout(timer)
  }, [notice])

  const groups = useMemo(() => ({
    danger: alerts.filter((alert) => alert.level === 'danger'),
    attention: alerts.filter((alert) => alert.level === 'attention'),
  }), [alerts])

  const handleSave = async (handle: string, level: AlertLevel, reason: string) => {
    setSaving(true)
    try {
      await saveAlert(handle, { level, reason })
      await onFlagsChanged?.()
      await load()
      setEditor(null)
      setNotice(`Alerta de @${handle.replace(/^@+/, '')} salvo.`)
    } finally {
      setSaving(false)
    }
  }

  const handleRemove = async (alert: Alert) => {
    if (!window.confirm(maskIfPrivate(`Remover o alerta de @${alert.handle}?`))) return
    setBusy(alert.handle)
    try {
      await removeAlert(alert.handle)
      await onFlagsChanged?.()
      await load()
      setNotice(`Alerta de @${alert.handle} removido.`)
    } catch (reason) {
      setNotice(reason instanceof ApiError ? reason.message : 'Não consegui remover o alerta.')
    } finally {
      setBusy('')
    }
  }

  const copy = async () => {
    const lines = [
      '## Central de alertas',
      '',
      ...alerts.map((alert) => `- [${LEVEL_LABELS[alert.level]}] @${alert.handle}${alert.reason ? ` — ${alert.reason}` : ''}`),
    ]
    try {
      await navigator.clipboard.writeText(maskIfPrivate(lines.join('\n')))
      setNotice('Lista copiada.')
    } catch {
      setNotice('Não consegui copiar a lista.')
    }
  }

  return (
    <div className="alerts-page">
      {notice && <div className="sweeps-notice is-success"><Check size={14} /><span>{notice}</span></div>}
      {error && <div className="sweeps-notice is-error"><CircleAlert size={14} /><span>{error}</span><button onClick={() => { void load() }}>Tentar de novo</button></div>}

      <section className="alerts-hero">
        <div>
          <span className="activity-eyebrow">Central de alertas</span>
          <h2>Perfis que precisam de atenção</h2>
          <p>Separe atenção de perigo, registre o motivo e mantenha as notas do dossiê no mesmo lugar.</p>
        </div>
        <div className="alerts-hero__actions">
          <button className="text-button" onClick={copy} disabled={alerts.length === 0}><Copy size={13} /> Copiar lista</button>
          <button className="button button--accent" onClick={() => setEditor({})}><Plus size={14} /> Adicionar alerta</button>
        </div>
      </section>

      <section className="alert-stats">
        <div className="alert-stat is-danger"><ShieldAlert size={16} /><strong>{groups.danger.length}</strong><span>em perigo</span></div>
        <div className="alert-stat is-attention"><TriangleAlert size={16} /><strong>{groups.attention.length}</strong><span>em atenção</span></div>
        <div className="alert-stat"><TriangleAlert size={16} /><strong>{alerts.length}</strong><span>sinalizados no total</span></div>
      </section>

      {loading ? (
        <div className="activity-loading"><Loader2 size={18} className="sweep-spin" /><span>Abrindo os alertas…</span></div>
      ) : alerts.length === 0 ? (
        <div className="activity-empty">
          <span className="activity-empty__icon"><ShieldAlert size={22} /></span>
          <strong>Nenhum perfil sinalizado</strong>
          <p>Use o triângulo nos perfis, listas ou grafo, ou adicione um alerta aqui com motivo e nível.</p>
          <button className="button button--outline button--small" onClick={() => setEditor({})}><Plus size={14} /> Criar o primeiro</button>
        </div>
      ) : (
        <div className="alert-groups">
          {(['danger', 'attention'] as AlertLevel[]).map((level) => {
            const items = groups[level]
            if (items.length === 0) return null
            return (
              <section className={`alert-group is-${level}`} key={level}>
                <header>
                  <div><span className={`alert-level is-${level}`}>{LEVEL_LABELS[level]}</span><h3>{level === 'danger' ? 'Perigo' : 'Atenção'}</h3></div>
                  <span className="alert-group__count">{items.length}</span>
                </header>
                <div className="alert-grid">
                  {items.map((alert) => (
                    <AlertCard
                      key={alert.handle}
                      alert={alert}
                      busy={busy === alert.handle}
                      onEdit={() => setEditor({ alert })}
                      onRemove={() => { void handleRemove(alert) }}
                    />
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      )}

      {editor && (
        <AlertEditor
          alert={editor.alert}
          accounts={accounts}
          saving={saving}
          onClose={() => setEditor(null)}
          onSave={handleSave}
        />
      )}
    </div>
  )
}

function AlertEditor({ alert, accounts, saving, onClose, onSave }: {
  alert?: Alert
  accounts: string[]
  saving: boolean
  onClose: () => void
  onSave: (handle: string, level: AlertLevel, reason: string) => Promise<void>
}) {
  const [handle, setHandle] = useState(alert?.handle ?? '')
  const [level, setLevel] = useState<AlertLevel>(alert?.level ?? 'attention')
  const [reason, setReason] = useState(alert?.reason ?? '')
  const [formError, setFormError] = useState('')

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setFormError('')
    const clean = handle.trim().replace(/^@+/, '').toLowerCase()
    if (!clean) return setFormError('Informe o @ do perfil.')
    void onSave(clean, level, reason).catch((error) => {
      setFormError(error instanceof ApiError ? error.message : 'Não consegui salvar este alerta.')
    })
  }

  return (
    <div className="sweep-modal" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="sweep-dialog sweep-dialog--small" role="dialog" aria-modal="true" aria-labelledby="alert-editor-title">
        <header className="sweep-dialog__head">
          <div>
            <span className="sweep-eyebrow">{alert ? 'Editar alerta' : 'Novo alerta'}</span>
            <h2 id="alert-editor-title">{alert ? `@${alert.handle}` : 'Sinalizar um perfil'}</h2>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Fechar"><X size={16} /></button>
        </header>
        <form onSubmit={submit}>
          <div className="sweep-dialog__body">
            <label className="sweep-field">
              <span>Perfil</span>
              <input value={handle} data-privacy-handle onChange={(event) => setHandle(event.target.value)} list="alert-profiles" placeholder="perfil ou @perfil" autoFocus disabled={Boolean(alert)} />
              <datalist id="alert-profiles">{accounts.map((item) => <option key={item} value={item} />)}</datalist>
            </label>

            <div className="sweep-field">
              <span>Nível</span>
              <div className="alert-level-picker">
                <button type="button" className={level === 'attention' ? 'is-active is-attention' : ''} onClick={() => setLevel('attention')}><TriangleAlert size={14} /><span><strong>Atenção</strong><small>Vale acompanhar de perto.</small></span></button>
                <button type="button" className={level === 'danger' ? 'is-active is-danger' : ''} onClick={() => setLevel('danger')}><ShieldAlert size={14} /><span><strong>Perigo</strong><small>Risco ou situação grave.</small></span></button>
              </div>
            </div>

            <label className="sweep-field">
              <span>Motivo <small>(opcional)</small></span>
              <textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={4} placeholder="Ex.: ex da Vitória, assédio no trabalho, conta suspeita…" />
            </label>

            <p className="alert-editor-hint">Notas e tags continuam no dossiê do perfil; o alerta guarda nível, motivo e a data da última alteração.</p>
            {formError && <div className="sweep-form-error"><TriangleAlert size={13} /> {formError}</div>}
          </div>
          <footer className="sweep-dialog__footer">
            <span>O triângulo aparece no perfil e no grafo.</span>
            <div>
              <button type="button" className="button button--outline" onClick={onClose}>Cancelar</button>
              <button type="submit" className="button button--accent" disabled={saving}>{saving ? <Loader2 size={14} className="sweep-spin" /> : <Check size={14} />} Salvar alerta</button>
            </div>
          </footer>
        </form>
      </div>
    </div>
  )
}
