import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import {
  Check,
  CircleAlert,
  ExternalLink,
  Loader2,
  Pause,
  Pencil,
  Plus,
  Radar,
  RefreshCw,
  Trash2,
  TriangleAlert,
  X,
  Zap,
} from 'lucide-react'
import { ApiError } from './api'
import {
  addRadarHandle,
  deleteRadarHandle,
  loadRadar,
  refreshRadar,
  updateRadarHandle,
  type RadarEvent,
  type RadarHandle,
  type RadarRelation,
} from './radar'
import { maskIfPrivate } from './privacy'

const RELATION_LABELS: Record<RadarRelation, string> = {
  mutual: 'mútuo',
  follower: 'seguidor',
  following: 'seguindo',
}

function formatDate(value: number | null): string {
  if (!value) return '—'
  return new Date(value).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function eventText(event: RadarEvent): string {
  if (event.type === 'appeared') return `apareceu em @${event.account} como ${RELATION_LABELS[event.to as RadarRelation]}`
  if (event.type === 'disappeared') return `sumiu de @${event.account} (era ${RELATION_LABELS[event.from as RadarRelation]})`
  return `em @${event.account}: ${RELATION_LABELS[event.from as RadarRelation]} → ${RELATION_LABELS[event.to as RadarRelation]}`
}

export function RadarPage({ accounts, onOpenProfile }: { accounts: string[]; onOpenProfile?: (handle: string) => void }) {
  const [handles, setHandles] = useState<RadarHandle[]>([])
  const [events, setEvents] = useState<RadarEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editor, setEditor] = useState<{ handle?: RadarHandle } | null>(null)
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState('')

  const load = async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const data = await loadRadar()
      setHandles(data.handles)
      setEvents(data.events)
      setError('')
    } catch (reason) {
      if (!silent) setError(reason instanceof ApiError ? reason.message : 'Não consegui carregar o radar.')
    } finally {
      if (!silent) setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => { void load(true) }, 30000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 4500)
    return () => window.clearTimeout(timer)
  }, [notice])

  const active = useMemo(() => handles.filter((item) => item.enabled), [handles])
  const paused = useMemo(() => handles.filter((item) => !item.enabled), [handles])

  const handleSave = async (handle: string, note: string, enabled: boolean) => {
    setSaving(true)
    try {
      if (editor?.handle) {
        await updateRadarHandle(editor.handle.handle, { note, enabled })
        setNotice(`@${handle} atualizado no radar.`)
      } else {
        await addRadarHandle(handle, note)
        if (!enabled) await updateRadarHandle(handle, { note, enabled: false })
        setNotice(`@${handle} entrou no radar.`)
      }
      setEditor(null)
      await load(true)
    } finally {
      setSaving(false)
    }
  }

  const handleToggle = async (item: RadarHandle) => {
    setBusy(`toggle:${item.handle}`)
    try {
      await updateRadarHandle(item.handle, { note: item.note, enabled: !item.enabled })
      setNotice(item.enabled ? `@${item.handle} pausado.` : `@${item.handle} ativado.`)
      await load(true)
    } catch (reason) {
      setNotice(reason instanceof ApiError ? reason.message : 'Não consegui alterar este handle.')
    } finally {
      setBusy('')
    }
  }

  const handleDelete = async (item: RadarHandle) => {
    if (!window.confirm(maskIfPrivate(`Remover @${item.handle} do radar?`))) return
    setBusy(`delete:${item.handle}`)
    try {
      await deleteRadarHandle(item.handle)
      setNotice(`@${item.handle} saiu do radar.`)
      await load(true)
    } catch (reason) {
      setNotice(reason instanceof ApiError ? reason.message : 'Não consegui remover este handle.')
    } finally {
      setBusy('')
    }
  }

  const handleRefresh = async () => {
    setBusy('refresh')
    try {
      const result = await refreshRadar()
      setHandles(result.handles)
      setEvents(result.events)
      setNotice(result.changes.length === 0 ? 'Nada novo no radar.' : `${result.changes.length} mudança${result.changes.length === 1 ? '' : 's'} detectada${result.changes.length === 1 ? '' : 's'}.`)
    } catch (reason) {
      setNotice(reason instanceof ApiError ? reason.message : 'Não consegui atualizar o radar.')
    } finally {
      setBusy('')
    }
  }

  const groups = useMemo(() => {
    const map = new Map<string, RadarEvent[]>()
    for (const event of events) {
      const key = new Date(event.at).toDateString()
      if (!map.has(key)) map.set(key, [])
      map.get(key)!.push(event)
    }
    return [...map.entries()]
  }, [events])

  return (
    <div className="radar-page">
      {notice && <div className="sweeps-notice is-success"><Check size={14} /><span>{notice}</span></div>}
      {error && <div className="sweeps-notice is-error"><CircleAlert size={14} /><span>{error}</span><button onClick={() => { void load() }}>Tentar de novo</button></div>}

      <section className="radar-hero">
        <div>
          <span className="activity-eyebrow">Radar</span>
          <h2>Handles sob observação</h2>
          <p>Acompanhe qualquer @ mesmo sem monitorar o perfil. O Argos avisa quando ele aparece, some ou muda de relação nas listas dos perfis acompanhados.</p>
        </div>
        <div className="radar-hero__actions">
          <button className="button button--outline button--small" onClick={() => { void handleRefresh() }} disabled={busy === 'refresh'}>{busy === 'refresh' ? <Loader2 size={14} className="sweep-spin" /> : <RefreshCw size={14} />} Atualizar agora</button>
          <button className="button button--accent" onClick={() => setEditor({})}><Plus size={14} /> Adicionar handle</button>
        </div>
      </section>

      <div className="radar-hint">
        <TriangleAlert size={14} />
        <span>Para receber fora do app, ative o evento <strong>Radar</strong> nos webhooks. O histórico fica nesta página.</span>
      </div>

      {loading ? (
        <div className="activity-loading"><Loader2 size={18} className="sweep-spin" /><span>Lendo o radar…</span></div>
      ) : handles.length === 0 ? (
        <div className="activity-empty">
          <span className="activity-empty__icon"><Radar size={22} /></span>
          <strong>Nenhum handle no radar</strong>
          <p>Adicione um @ para saber quando ele encostar no seu círculo, mesmo que você não monitore o perfil dele.</p>
          <button className="button button--outline button--small" onClick={() => setEditor({})}><Plus size={14} /> Adicionar o primeiro</button>
        </div>
      ) : (
        <>
          <section className="radar-grid">
            {[...active, ...paused].map((item) => (
              <article className={`radar-card ${item.enabled ? '' : 'is-paused'}`} key={item.handle}>
                <header className="radar-card__head">
                  <span className="radar-card__icon"><Radar size={15} /></span>
                  <div><strong>@{item.handle}</strong><small>{item.enabled ? 'Ativo' : 'Pausado'}{item.lastChangeAt ? ` · última mudança ${formatDate(item.lastChangeAt)}` : ' · sem mudanças ainda'}</small></div>
                  <div className="radar-card__top-actions">
                    <button className="icon-button" onClick={() => { void handleToggle(item) }} disabled={busy === `toggle:${item.handle}`} aria-label={item.enabled ? `Pausar @${item.handle}` : `Ativar @${item.handle}`} title={item.enabled ? 'Pausar' : 'Ativar'}>{item.enabled ? <Pause size={14} /> : <Zap size={14} />}</button>
                    <button className="icon-button" onClick={() => setEditor({ handle: item })} aria-label={`Editar @${item.handle}`}><Pencil size={14} /></button>
                    <button className="icon-button is-danger" onClick={() => { void handleDelete(item) }} aria-label={`Remover @${item.handle} do radar`}><Trash2 size={14} /></button>
                  </div>
                </header>
                {item.note && <p className="radar-card__note">{item.note}</p>}
                <div className="radar-card__presence">
                  {item.current.length === 0 ? (
                    <span className="radar-card__empty">Não aparece nas listas atuais.</span>
                  ) : item.current.map((presence) => (
                    <span className={`radar-presence is-${presence.relation}`} key={presence.account}>
                      <strong>@{presence.account}</strong>
                      <em>{RELATION_LABELS[presence.relation]}</em>
                      {onOpenProfile && accounts.includes(presence.account) && <button type="button" onClick={() => onOpenProfile(presence.account)} aria-label={`Abrir @${presence.account}`}><ExternalLink size={10} /></button>}
                    </span>
                  ))}
                </div>
              </article>
            ))}
          </section>

          <section className="radar-section">
            <header><div><h3>Histórico do radar</h3><span>Mudanças detectadas nas últimas verificações.</span></div></header>
            {groups.length === 0 ? (
              <div className="compare-empty">Nenhuma mudança registrada ainda.</div>
            ) : (
              <div className="radar-events">
                {groups.map(([key, dayEvents]) => (
                  <div className="radar-event-day" key={key}>
                    <h4>{new Date(dayEvents[0].at).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long' })}</h4>
                    {dayEvents.map((event) => (
                      <div className="radar-event" key={event.id}>
                        <span className={`radar-event__dot is-${event.type}`} />
                        <p><strong>@{event.handle}</strong> {eventText(event)}</p>
                        <time>{new Date(event.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</time>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {editor && <RadarEditor item={editor.handle} saving={saving} onClose={() => setEditor(null)} onSave={handleSave} />}
    </div>
  )
}

function RadarEditor({ item, saving, onClose, onSave }: {
  item?: RadarHandle
  saving: boolean
  onClose: () => void
  onSave: (handle: string, note: string, enabled: boolean) => Promise<void>
}) {
  const [handle, setHandle] = useState(item?.handle ?? '')
  const [note, setNote] = useState(item?.note ?? '')
  const [enabled, setEnabled] = useState(item?.enabled ?? true)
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
    if (!clean) return setFormError('Informe o @ do handle.')
    void onSave(clean, note, enabled).catch((reason) => {
      setFormError(reason instanceof ApiError ? reason.message : 'Não consegui salvar este handle.')
    })
  }

  return (
    <div className="sweep-modal" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="sweep-dialog sweep-dialog--small" role="dialog" aria-modal="true" aria-labelledby="radar-editor-title">
        <header className="sweep-dialog__head">
          <div>
            <span className="sweep-eyebrow">{item ? 'Editar handle' : 'Novo handle'}</span>
            <h2 id="radar-editor-title">{item ? `@${item.handle}` : 'Colocar um @ no radar'}</h2>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Fechar"><X size={16} /></button>
        </header>
        <form onSubmit={submit}>
          <div className="sweep-dialog__body">
            <label className="sweep-field"><span>Handle</span><input value={handle} data-privacy-handle onChange={(event) => setHandle(event.target.value)} placeholder="perfil ou @perfil" autoFocus disabled={Boolean(item)} /></label>
            <label className="sweep-field"><span>Nota <small>(opcional)</small></span><textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} rows={3} placeholder="Por que este @ está no radar?" /></label>
            <label className="sweep-check">
              <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
              <span><strong>Radar ativo</strong><small>Quando desligado, o handle fica salvo mas não monitora mudanças.</small></span>
            </label>
            {formError && <div className="sweep-form-error"><TriangleAlert size={13} /> {formError}</div>}
          </div>
          <footer className="sweep-dialog__footer">
            <span>O histórico de mudanças fica nesta página.</span>
            <div>
              <button type="button" className="button button--outline" onClick={onClose}>Cancelar</button>
              <button type="submit" className="button button--accent" disabled={saving}>{saving ? <Loader2 size={14} className="sweep-spin" /> : <Check size={14} />} Salvar</button>
            </div>
          </footer>
        </form>
      </div>
    </div>
  )
}
