import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import {
  ArrowLeft,
  Briefcase,
  Check,
  ChevronRight,
  CircleAlert,
  Copy,
  ExternalLink,
  Loader2,
  Pencil,
  Plus,
  Radar,
  StickyNote,
  Trash2,
  TriangleAlert,
  UserRound,
  X,
} from 'lucide-react'
import { ApiError } from './api'
import {
  addCaseItem,
  createCase,
  deleteCase,
  loadCase,
  loadCases,
  removeCaseItem,
  updateCase,
  type CaseDetail,
  type CaseItemKind,
  type CaseStatus,
  type CaseSummary,
  type CaseTimelineEvent,
} from './cases'
import { loadAlerts, type Alert } from './alerts'
import { loadRadar, type RadarHandle } from './radar'
import { maskIfPrivate } from './privacy'

const COLORS = ['#2f6a4a', '#b04f3c', '#b58a4c', '#4f6d9a', '#7a5a8f', '#3f7f86']
const EVENT_LABELS: Record<string, string> = {
  'new-follower': 'novo seguidor',
  'lost-follower': 'seguidor perdido',
  'new-following': 'passou a seguir',
  'stopped-following': 'deixou de seguir',
  'became-mutual': 'novo mútuo',
  'lost-mutual': 'mútuo perdido',
}

function formatDate(value: number | null): string {
  if (!value) return '—'
  return new Date(value).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function formatDay(value: number): string {
  return new Date(value).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long' })
}

function report(detail: CaseDetail): string {
  const lines = [`# Caso: ${detail.case.name}`, '']
  if (detail.case.description) lines.push(detail.case.description, '')
  const profiles = detail.items.filter((item) => item.kind === 'profile')
  const radar = detail.items.filter((item) => item.kind === 'radar')
  const alerts = detail.items.filter((item) => item.kind === 'alert')
  const notes = detail.items.filter((item) => item.kind === 'note')
  if (profiles.length) {
    lines.push('## Perfis')
    for (const item of profiles) lines.push(`- @${item.handle}: ${item.followersCount ?? '—'} seguidores · ${item.followingCount ?? '—'} seguindo${item.alertLevel ? ` · alerta de ${item.alertLevel === 'danger' ? 'perigo' : 'atenção'}` : ''}`)
    lines.push('')
  }
  if (radar.length) {
    lines.push('## Radar')
    for (const item of radar) lines.push(`- @${item.handle}`)
    lines.push('')
  }
  if (alerts.length) {
    lines.push('## Alertas')
    for (const item of alerts) lines.push(`- @${item.handle}: ${item.level === 'danger' ? 'perigo' : 'atenção'}${item.reason ? ` · ${item.reason}` : ''}`)
    lines.push('')
  }
  if (notes.length) {
    lines.push('## Notas')
    for (const item of notes) lines.push(`- ${formatDate(item.at ?? item.createdAt)} · ${item.title ? `**${item.title}** · ` : ''}${item.body}`)
    lines.push('')
  }
  if (detail.timeline.length) {
    lines.push('## Linha do tempo')
    for (const event of detail.timeline.slice(0, 60)) {
      if (event.kind === 'note') lines.push(`- ${formatDate(event.at)} · nota · ${event.title || event.body}`)
      else lines.push(`- ${formatDate(event.at)} · ${EVENT_LABELS[event.type] ?? event.type} · @${event.handle} ↔ @${event.account}`)
    }
  }
  return lines.join('\n')
}

export function CasesPage({ accounts, onOpenProfile }: { accounts: string[]; onOpenProfile?: (handle: string) => void }) {
  const [cases, setCases] = useState<CaseSummary[]>([])
  const [detail, setDetail] = useState<CaseDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [detailLoading, setDetailLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editor, setEditor] = useState<{ case?: CaseSummary } | null>(null)
  const [itemOpen, setItemOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState('')

  const load = async () => {
    setLoading(true)
    try {
      setCases(await loadCases())
      setError('')
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : 'Não consegui carregar os casos.')
    } finally {
      setLoading(false)
    }
  }

  const open = async (id: string) => {
    setDetailLoading(true)
    try {
      setDetail(await loadCase(id))
      setError('')
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : 'Não consegui abrir este caso.')
    } finally {
      setDetailLoading(false)
    }
  }

  useEffect(() => { void load() }, [])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 4500)
    return () => window.clearTimeout(timer)
  }, [notice])

  const handleSaveCase = async (input: { name: string; description: string; status: CaseStatus; color: string }) => {
    setSaving(true)
    try {
      const saved = editor?.case ? await updateCase(editor.case.id, input) : await createCase(input)
      setEditor(null)
      setNotice(editor?.case ? 'Caso atualizado.' : 'Caso criado.')
      await load()
      await open(saved.id)
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!detail) return
    if (!window.confirm(`Excluir o caso “${detail.case.name}” e todos os itens dele?`)) return
    setBusy('delete')
    try {
      await deleteCase(detail.case.id)
      setDetail(null)
      setNotice('Caso excluído.')
      await load()
    } catch (reason) {
      setNotice(reason instanceof ApiError ? reason.message : 'Não consegui excluir o caso.')
    } finally {
      setBusy('')
    }
  }

  const handleAddItem = async (input: { kind: CaseItemKind; handle?: string; title?: string; body?: string }) => {
    if (!detail) return
    setSaving(true)
    try {
      const next = await addCaseItem(detail.case.id, input)
      setDetail(next)
      setItemOpen(false)
      setNotice('Item adicionado ao caso.')
    } finally {
      setSaving(false)
    }
  }

  const handleRemoveItem = async (itemId: string) => {
    if (!detail) return
    setBusy(itemId)
    try {
      await removeCaseItem(detail.case.id, itemId)
      setDetail(await loadCase(detail.case.id))
    } catch (reason) {
      setNotice(reason instanceof ApiError ? reason.message : 'Não consegui remover o item.')
    } finally {
      setBusy('')
    }
  }

  const copy = async () => {
    if (!detail) return
    try {
      await navigator.clipboard.writeText(maskIfPrivate(report(detail)))
      setNotice('Relatório do caso copiado.')
    } catch {
      setNotice('Não consegui copiar o relatório.')
    }
  }

  const timelineGroups = useMemo(() => {
    if (!detail) return []
    const map = new Map<string, CaseTimelineEvent[]>()
    for (const event of detail.timeline) {
      const key = new Date(event.at).toDateString()
      if (!map.has(key)) map.set(key, [])
      map.get(key)!.push(event)
    }
    return [...map.entries()]
  }, [detail])

  if (detail) {
    const profiles = detail.items.filter((item) => item.kind === 'profile')
    const radar = detail.items.filter((item) => item.kind === 'radar')
    const alerts = detail.items.filter((item) => item.kind === 'alert')
    const notes = detail.items.filter((item) => item.kind === 'note')
    return (
      <div className="cases-page">
        {notice && <div className="sweeps-notice is-success"><Check size={14} /><span>{notice}</span></div>}
        <section className="case-detail__hero">
          <div>
            <button className="text-button" onClick={() => { setDetail(null) }}><ArrowLeft size={14} /> Todos os casos</button>
            <div className="case-detail__title"><span className="case-color" style={{ background: detail.case.color || COLORS[0] }} /><h2>{detail.case.name}</h2><span className={`case-status is-${detail.case.status}`}>{detail.case.status === 'open' ? 'Aberto' : 'Arquivado'}</span></div>
            <p>{detail.case.description || 'Sem descrição.'}</p>
          </div>
          <div className="case-detail__actions">
            <button className="text-button" onClick={copy}><Copy size={13} /> Copiar relatório</button>
            <button className="text-button" onClick={() => setEditor({ case: detail.case })}><Pencil size={13} /> Editar</button>
            <button className="text-button is-danger" onClick={() => { void handleDelete() }} disabled={busy === 'delete'}><Trash2 size={13} /> Excluir</button>
            <button className="button button--accent" onClick={() => setItemOpen(true)}><Plus size={14} /> Adicionar item</button>
          </div>
        </section>

        <div className="case-detail__stats">
          <span><UserRound size={14} /><strong>{profiles.length}</strong> perfis</span>
          <span><Radar size={14} /><strong>{radar.length}</strong> radar</span>
          <span><TriangleAlert size={14} /><strong>{alerts.length}</strong> alertas</span>
          <span><StickyNote size={14} /><strong>{notes.length}</strong> notas</span>
        </div>

        {detailLoading ? <div className="activity-loading"><Loader2 size={18} className="sweep-spin" /><span>Abrindo o caso…</span></div> : (
          <div className="case-detail__grid">
            <section className="case-block">
              <header><h3>Perfis</h3></header>
              {profiles.length === 0 ? <p className="case-empty">Nenhum perfil anexado.</p> : profiles.map((item) => (
                <div className="case-profile" key={item.id}>
                  <span className="case-profile__avatar">{item.handle?.slice(0, 1).toUpperCase()}</span>
                  <div><strong>@{item.handle}</strong><small>{item.followersCount ?? '—'} seguidores · {item.followingCount ?? '—'} seguindo{item.alertLevel ? ` · alerta de ${item.alertLevel === 'danger' ? 'perigo' : 'atenção'}` : ''}</small></div>
                  {onOpenProfile && item.handle && accounts.includes(item.handle) && <button className="text-button" onClick={() => onOpenProfile(item.handle!)}>Abrir painel</button>}
                  <a href={`https://www.instagram.com/${encodeURIComponent(item.handle ?? '')}/`} target="_blank" rel="noreferrer" className="icon-button" aria-label="Instagram"><ExternalLink size={13} /></a>
                  <button className="icon-button is-danger" onClick={() => { void handleRemoveItem(item.id) }} disabled={busy === item.id} aria-label="Remover"><X size={13} /></button>
                </div>
              ))}
            </section>

            <section className="case-block">
              <header><h3>Radar</h3></header>
              {radar.length === 0 ? <p className="case-empty">Nenhum handle do radar anexado.</p> : radar.map((item) => (
                <div className="case-chip" key={item.id}><Radar size={13} /><strong>@{item.handle}</strong><button className="icon-button is-danger" onClick={() => { void handleRemoveItem(item.id) }} aria-label="Remover"><X size={12} /></button></div>
              ))}
            </section>

            <section className="case-block">
              <header><h3>Alertas</h3></header>
              {alerts.length === 0 ? <p className="case-empty">Nenhum alerta anexado.</p> : alerts.map((item) => (
                <div className={`case-alert is-${item.level}`} key={item.id}>
                  <TriangleAlert size={13} />
                  <div><strong>@{item.handle}</strong><small>{item.level === 'danger' ? 'Perigo' : 'Atenção'}{item.reason ? ` · ${item.reason}` : ''}</small></div>
                  <button className="icon-button is-danger" onClick={() => { void handleRemoveItem(item.id) }} aria-label="Remover"><X size={12} /></button>
                </div>
              ))}
            </section>

            <section className="case-block">
              <header><h3>Notas e evidências</h3></header>
              {notes.length === 0 ? <p className="case-empty">Nenhuma nota anexada.</p> : notes.map((item) => (
                <div className="case-note" key={item.id}>
                  <div><strong>{item.title || 'Nota'}</strong><time>{formatDate(item.at ?? item.createdAt)}</time></div>
                  <p>{item.body}</p>
                  <button className="icon-button is-danger" onClick={() => { void handleRemoveItem(item.id) }} aria-label="Remover"><X size={12} /></button>
                </div>
              ))}
            </section>
          </div>
        )}

        <section className="case-timeline">
          <header><div><h3>Linha do tempo</h3><span>Mudanças dos perfis anexados e notas do caso.</span></div></header>
          {timelineGroups.length === 0 ? <div className="compare-empty">Ainda sem eventos.</div> : timelineGroups.map(([key, events]) => (
            <div className="case-day" key={key}>
              <h4>{formatDay(events[0].at)}</h4>
              {events.map((event) => (
                <div className={`case-event is-${event.kind}`} key={`${event.kind}-${event.id}`}>
                  <span className="case-event__dot" />
                  {event.kind === 'note' ? (
                    <p><strong>{event.title || 'Nota'}</strong> · {event.body}</p>
                  ) : (
                    <p><strong>@{event.handle}</strong> · {EVENT_LABELS[event.type] ?? event.type} · <em>@{event.account}</em></p>
                  )}
                  <time>{new Date(event.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</time>
                </div>
              ))}
            </div>
          ))}
        </section>

        {editor && <CaseEditor item={editor.case} saving={saving} onClose={() => setEditor(null)} onSave={handleSaveCase} />}
        {itemOpen && <CaseItemEditor accounts={accounts} existing={detail.items} saving={saving} onClose={() => setItemOpen(false)} onSave={handleAddItem} />}
      </div>
    )
  }

  return (
    <div className="cases-page">
      {notice && <div className="sweeps-notice is-success"><Check size={14} /><span>{notice}</span></div>}
      {error && <div className="sweeps-notice is-error"><CircleAlert size={14} /><span>{error}</span><button onClick={() => { void load() }}>Tentar de novo</button></div>}
      <section className="cases-hero">
        <div><span className="activity-eyebrow">Casos</span><h2>Investigações organizadas</h2><p>Junte perfis, handles do radar, alertas e evidências em um caso com linha do tempo e relatório.</p></div>
        <button className="button button--accent" onClick={() => setEditor({})}><Plus size={14} /> Novo caso</button>
      </section>

      {loading ? (
        <div className="activity-loading"><Loader2 size={18} className="sweep-spin" /><span>Abrindo os casos…</span></div>
      ) : cases.length === 0 ? (
        <div className="activity-empty">
          <span className="activity-empty__icon"><Briefcase size={22} /></span>
          <strong>Nenhum caso ainda</strong>
          <p>Crie um caso para organizar uma investigação e exportar o dossiê completo.</p>
          <button className="button button--outline button--small" onClick={() => setEditor({})}><Plus size={14} /> Criar o primeiro</button>
        </div>
      ) : (
        <div className="case-grid">
          {cases.map((item) => (
            <button type="button" className="case-card" key={item.id} onClick={() => { void open(item.id) }}>
              <span className="case-color" style={{ background: item.color || COLORS[0] }} />
              <span className="case-card__main"><strong>{item.name}</strong><small>{item.description || 'Sem descrição.'}</small></span>
              <span className={`case-status is-${item.status}`}>{item.status === 'open' ? 'Aberto' : 'Arquivado'}</span>
              <span className="case-card__meta">{item.itemCount} itens · {formatDate(item.updatedAt)}</span>
              <ChevronRight size={15} className="case-card__chevron" />
            </button>
          ))}
        </div>
      )}
      {editor && <CaseEditor item={editor.case} saving={saving} onClose={() => setEditor(null)} onSave={handleSaveCase} />}
    </div>
  )
}

function CaseEditor({ item, saving, onClose, onSave }: {
  item?: CaseSummary
  saving: boolean
  onClose: () => void
  onSave: (input: { name: string; description: string; status: CaseStatus; color: string }) => Promise<void>
}) {
  const [name, setName] = useState(item?.name ?? '')
  const [description, setDescription] = useState(item?.description ?? '')
  const [status, setStatus] = useState<CaseStatus>(item?.status ?? 'open')
  const [color, setColor] = useState(item?.color || COLORS[0])
  const [formError, setFormError] = useState('')

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return setFormError('Dê um nome para o caso.')
    void onSave({ name: name.trim(), description, status, color }).catch((reason) => setFormError(reason instanceof ApiError ? reason.message : 'Não consegui salvar o caso.'))
  }

  return (
    <div className="sweep-modal" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="sweep-dialog sweep-dialog--small" role="dialog" aria-modal="true" aria-labelledby="case-editor-title">
        <header className="sweep-dialog__head"><div><span className="sweep-eyebrow">{item ? 'Editar caso' : 'Novo caso'}</span><h2 id="case-editor-title">{item ? item.name : 'Abrir uma investigação'}</h2></div><button className="icon-button" onClick={onClose} aria-label="Fechar"><X size={16} /></button></header>
        <form onSubmit={submit}>
          <div className="sweep-dialog__body">
            <label className="sweep-field"><span>Nome</span><input value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex.: Círculo da Vitória" autoFocus /></label>
            <label className="sweep-field"><span>Descrição</span><textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={3} placeholder="Contexto, hipótese, o que investigar…" /></label>
            <div className="case-color-picker">{COLORS.map((value) => <button type="button" key={value} className={color === value ? 'is-active' : ''} style={{ background: value }} onClick={() => setColor(value)} aria-label={`Cor ${value}`} />)}</div>
            <label className="sweep-field"><span>Status</span><select value={status} onChange={(event) => setStatus(event.target.value as CaseStatus)}><option value="open">Aberto</option><option value="archived">Arquivado</option></select></label>
            {formError && <div className="sweep-form-error"><TriangleAlert size={13} /> {formError}</div>}
          </div>
          <footer className="sweep-dialog__footer"><span>O caso fica salvo no arquivo local.</span><div><button type="button" className="button button--outline" onClick={onClose}>Cancelar</button><button type="submit" className="button button--accent" disabled={saving}>{saving ? <Loader2 size={14} className="sweep-spin" /> : <Check size={14} />} Salvar caso</button></div></footer>
        </form>
      </div>
    </div>
  )
}

function CaseItemEditor({ accounts, existing, saving, onClose, onSave }: {
  accounts: string[]
  existing: CaseDetail['items']
  saving: boolean
  onClose: () => void
  onSave: (input: { kind: CaseItemKind; handle?: string; title?: string; body?: string }) => Promise<void>
}) {
  const [kind, setKind] = useState<CaseItemKind>('profile')
  const [handle, setHandle] = useState('')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [radar, setRadar] = useState<RadarHandle[]>([])
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [formError, setFormError] = useState('')

  useEffect(() => {
    void loadRadar().then((data) => setRadar(data.handles)).catch(() => { /* opcional */ })
    void loadAlerts().then(setAlerts).catch(() => { /* opcional */ })
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const used = new Set(existing.filter((item) => item.kind === kind && item.handle).map((item) => item.handle))
  const options = kind === 'profile'
    ? accounts.filter((account) => !used.has(account)).map((account) => ({ value: account, label: `@${account}` }))
    : kind === 'radar'
      ? radar.filter((item) => !used.has(item.handle)).map((item) => ({ value: item.handle, label: `@${item.handle}` }))
      : kind === 'alert'
        ? alerts.filter((item) => !used.has(item.handle)).map((item) => ({ value: item.handle, label: `@${item.handle}` }))
        : []

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setFormError('')
    if (kind === 'note') {
      if (!body.trim()) return setFormError('Escreva a nota.')
      void onSave({ kind, title: title.trim(), body: body.trim() }).catch((reason) => setFormError(reason instanceof ApiError ? reason.message : 'Não consegui salvar.'))
      return
    }
    if (!handle) return setFormError('Escolha um handle.')
    void onSave({ kind, handle, title: title.trim(), body: body.trim() }).catch((reason) => setFormError(reason instanceof ApiError ? reason.message : 'Não consegui salvar.'))
  }

  return (
    <div className="sweep-modal" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="sweep-dialog sweep-dialog--small" role="dialog" aria-modal="true" aria-labelledby="case-item-title">
        <header className="sweep-dialog__head"><div><span className="sweep-eyebrow">Adicionar ao caso</span><h2 id="case-item-title">Novo item</h2></div><button className="icon-button" onClick={onClose} aria-label="Fechar"><X size={16} /></button></header>
        <form onSubmit={submit}>
          <div className="sweep-dialog__body">
            <label className="sweep-field"><span>Tipo</span><select value={kind} onChange={(event) => { setKind(event.target.value as CaseItemKind); setHandle('') }}><option value="profile">Perfil monitorado</option><option value="radar">Handle do radar</option><option value="alert">Alerta</option><option value="note">Nota/evidência</option></select></label>
            {kind !== 'note' && (
              <label className="sweep-field"><span>Handle</span>
                <select value={handle} onChange={(event) => setHandle(event.target.value)}><option value="">Escolha…</option>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
              </label>
            )}
            <label className="sweep-field"><span>{kind === 'note' ? 'Título' : 'Título (opcional)'}</span><input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Ex.: print do story" /></label>
            <label className="sweep-field"><span>{kind === 'note' ? 'Evidência' : 'Observação (opcional)'}</span><textarea value={body} onChange={(event) => setBody(event.target.value)} rows={4} placeholder={kind === 'note' ? 'Descreva a evidência, com data e contexto.' : 'Contexto deste item no caso.'} /></label>
            {formError && <div className="sweep-form-error"><TriangleAlert size={13} /> {formError}</div>}
          </div>
          <footer className="sweep-dialog__footer"><span>Itens podem ser removidos depois.</span><div><button type="button" className="button button--outline" onClick={onClose}>Cancelar</button><button type="submit" className="button button--accent" disabled={saving}>{saving ? <Loader2 size={14} className="sweep-spin" /> : <Plus size={14} />} Adicionar</button></div></footer>
        </form>
      </div>
    </div>
  )
}
