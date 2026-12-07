import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent } from 'react'
import {
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleSlash,
  Clock3,
  Copy,
  Loader2,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Send,
  Star,
  Trash2,
  TriangleAlert,
  Webhook as WebhookIcon,
  X,
  Zap,
} from 'lucide-react'
import { ApiError } from './api'
import {
  cancelSweepRun,
  createSweep,
  createWebhook,
  deleteSweep,
  deleteWebhook,
  loadSweepRuns,
  loadSweeps,
  loadWebhooks,
  runSweep,
  setSweepEnabled,
  sweepEndTime,
  sweepStartTime,
  testWebhook,
  updateSweep,
  updateWebhook,
  type Sweep,
  type SweepInput,
  type SweepItemSummary,
  type SweepRecurrence,
  type SweepRun,
  type SweepRunItem,
  type Webhook,
  type WebhookInput,
} from './sweeps'
import { maskIfPrivate } from './privacy'

const WEEKDAYS = [
  { value: 0, label: 'Dom' },
  { value: 1, label: 'Seg' },
  { value: 2, label: 'Ter' },
  { value: 3, label: 'Qua' },
  { value: 4, label: 'Qui' },
  { value: 5, label: 'Sex' },
  { value: 6, label: 'Sáb' },
]

const EVENT_LABELS: Record<string, string> = {
  started: 'Começou',
  error: 'Erro',
  finished: 'Terminou',
  radar: 'Radar',
}

const RECURRENCE_LABELS: Record<SweepRecurrence, string> = {
  once: 'Uma vez',
  daily: 'Todos os dias',
  weekly: 'Toda semana',
}

type Notice = { kind: 'success' | 'error'; message: string }
type DraftItem = { key: string; handle: string; time: string; limit: number }

function formatDateTime(value: number | null): string {
  if (!value) return '—'
  return new Date(value).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function formatNext(value: number | null): string {
  if (!value) return 'Sem próxima execução'
  const target = new Date(value)
  const now = new Date()
  const sameDay = target.toDateString() === now.toDateString()
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)
  const isTomorrow = target.toDateString() === tomorrow.toDateString()
  const time = target.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  if (sameDay) return `hoje às ${time}`
  if (isTomorrow) return `amanhã às ${time}`
  return target.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ` às ${time}`
}

function formatDuration(start: number | null, end: number | null): string {
  if (!start) return '—'
  const seconds = Math.max(0, Math.round(((end ?? Date.now()) - start) / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}min ${seconds % 60}s`
}

function recurrenceText(sweep: Pick<Sweep, 'recurrence' | 'weekdays'>): string {
  if (sweep.recurrence === 'once') return RECURRENCE_LABELS.once
  if (sweep.recurrence === 'daily') return RECURRENCE_LABELS.daily
  const days = sweep.weekdays.map((day) => WEEKDAYS.find((item) => item.value === day)?.label).filter(Boolean)
  return days.length ? `Toda semana · ${days.join(', ')}` : RECURRENCE_LABELS.weekly
}

function runStatusLabel(status: string): string {
  return status === 'running' ? 'Em execução' : status === 'done' ? 'Concluída' : status === 'partial' ? 'Com erros' : status === 'cancelled' ? 'Cancelada' : 'Falhou'
}

function itemStatusLabel(status: string): string {
  return status === 'running' ? 'Executando' : status === 'queued' ? 'Na fila' : status === 'done' ? 'Ok' : status === 'error' ? 'Erro' : status === 'skipped' ? 'Ignorado' : 'Pendente'
}

function statusIcon(status: string) {
  if (status === 'running') return <Loader2 size={14} className="sweep-spin" />
  if (status === 'done') return <CircleCheck size={14} />
  if (status === 'partial') return <TriangleAlert size={14} />
  if (status === 'cancelled') return <CircleSlash size={14} />
  return <CircleAlert size={14} />
}

function bumpTime(time: string, minutes = 15): string {
  const [hours, mins] = time.split(':').map(Number)
  const total = Number.isFinite(hours) && Number.isFinite(mins) ? hours * 60 + mins + minutes : 9 * 60
  const capped = Math.min(23 * 60 + 59, Math.max(0, total))
  return `${String(Math.floor(capped / 60)).padStart(2, '0')}:${String(capped % 60).padStart(2, '0')}`
}

function newItem(items: DraftItem[]): DraftItem {
  const last = [...items].map((item) => item.time).sort().at(-1) ?? '09:00'
  return { key: crypto.randomUUID(), handle: '', time: bumpTime(last), limit: 5000 }
}

function formatDelta(before: number, after: number): { text: string; tone: 'up' | 'down' | 'flat' } {
  const delta = after - before
  if (delta === 0) return { text: 'sem mudança', tone: 'flat' }
  return { text: `${delta > 0 ? '+' : '−'}${Math.abs(delta).toLocaleString('pt-BR')}`, tone: delta > 0 ? 'up' : 'down' }
}

function handleList(handles: string[]): string {
  return handles.length === 0 ? '—' : handles.map((handle) => `@${handle}`).join(', ')
}

function runToText(run: SweepRun): string {
  const lines = [
    `## Varredura “${run.sweepName}” — ${runStatusLabel(run.status)}`,
    `- Início: ${formatDateTime(run.startedAt)}`,
    `- Fim: ${formatDateTime(run.finishedAt)}`,
    `- Duração: ${formatDuration(run.startedAt, run.finishedAt)}`,
    `- Perfis: ${run.items.length} · ${run.items.filter((item) => item.status === 'done').length} ok · ${run.items.filter((item) => item.status === 'error').length} erro(s)`,
    '',
  ]
  for (const item of run.items) {
    lines.push(`### @${item.handle}`)
    if (item.error) lines.push(`- Erro: ${item.error}`)
    if (item.summary) lines.push(itemSummaryText(item.summary))
    lines.push('')
  }
  return lines.join('\n').trim()
}

function itemSummaryText(summary: SweepItemSummary): string {
  const lines: string[] = []
  if (summary.firstSnapshot) {
    lines.push(`- Primeira verificação: ${summary.after.followers} seguidores · ${summary.after.following} seguindo · ${summary.after.mutuals} mútuos`)
    return lines.join('\n')
  }
  if (!summary.before) return '- Sem dados anteriores.'
  lines.push(`- Seguidores: ${summary.before.followers} → ${summary.after.followers}`)
  lines.push(`- Seguindo: ${summary.before.following} → ${summary.after.following}`)
  lines.push(`- Mútuos: ${summary.before.mutuals} → ${summary.after.mutuals}`)
  if (summary.newFollowers.length) lines.push(`- Novos seguidores: ${handleList(summary.newFollowers)}`)
  if (summary.lostFollowers.length) lines.push(`- Saíram: ${handleList(summary.lostFollowers)}`)
  if (summary.newFollowing.length) lines.push(`- Passou a seguir: ${handleList(summary.newFollowing)}`)
  if (summary.stoppedFollowing.length) lines.push(`- Deixou de seguir: ${handleList(summary.stoppedFollowing)}`)
  if (summary.newMutuals.length) lines.push(`- Novos mútuos: ${handleList(summary.newMutuals)}`)
  if (summary.lostMutuals.length) lines.push(`- Mútuos perdidos: ${handleList(summary.lostMutuals)}`)
  return lines.join('\n')
}

export function SweepsPage({ profiles = [], favorites = [] }: { profiles?: string[]; favorites?: string[] }) {
  const [sweeps, setSweeps] = useState<Sweep[]>([])
  const [runs, setRuns] = useState<SweepRun[]>([])
  const [webhooks, setWebhooks] = useState<Webhook[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState<Notice | null>(null)
  const [editor, setEditor] = useState<{ sweep?: Sweep } | null>(null)
  const [hookEditor, setHookEditor] = useState<{ webhook?: Webhook } | null>(null)
  const [detail, setDetail] = useState<SweepRun | null>(null)
  const [busy, setBusy] = useState('')
  const [saving, setSaving] = useState(false)

  const refresh = async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const [nextSweeps, nextRuns, nextWebhooks] = await Promise.all([loadSweeps(), loadSweepRuns(30), loadWebhooks()])
      setSweeps(nextSweeps)
      setRuns(nextRuns)
      setWebhooks(nextWebhooks)
      setDetail((current) => current ? nextRuns.find((run) => run.id === current.id) ?? current : null)
      setError('')
    } catch (reason) {
      if (!silent) setError(reason instanceof ApiError ? reason.message : 'Não consegui carregar as varreduras.')
    } finally {
      if (!silent) setLoading(false)
    }
  }

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => { void refresh(true) }, 15000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 5000)
    return () => window.clearTimeout(timer)
  }, [notice])

  const activeSweepIds = useMemo(() => new Set(runs.filter((run) => run.status === 'running').map((run) => run.sweepId)), [runs])

  const handleRun = async (sweep: Sweep) => {
    setBusy(`run:${sweep.id}`)
    try {
      await runSweep(sweep.id)
      setNotice({ kind: 'success', message: `“${sweep.name}” começou a rodar.` })
      await refresh(true)
    } catch (reason) {
      setNotice({ kind: 'error', message: reason instanceof ApiError ? reason.message : 'Não consegui iniciar a varredura.' })
    } finally {
      setBusy('')
    }
  }

  const handleToggle = async (sweep: Sweep) => {
    setBusy(`toggle:${sweep.id}`)
    try {
      const updated = await setSweepEnabled(sweep.id, !sweep.enabled)
      setSweeps((current) => current.map((item) => item.id === updated.id ? updated : item))
      setNotice({ kind: 'success', message: updated.enabled ? `“${sweep.name}” ativada.` : `“${sweep.name}” pausada.` })
    } catch (reason) {
      setNotice({ kind: 'error', message: reason instanceof ApiError ? reason.message : 'Não consegui alterar a varredura.' })
    } finally {
      setBusy('')
    }
  }

  const handleDelete = async (sweep: Sweep) => {
    if (!window.confirm(`Excluir a varredura “${sweep.name}” e todo o histórico dela?`)) return
    setBusy(`delete:${sweep.id}`)
    try {
      await deleteSweep(sweep.id)
      setNotice({ kind: 'success', message: `“${sweep.name}” excluída.` })
      await refresh(true)
    } catch (reason) {
      setNotice({ kind: 'error', message: reason instanceof ApiError ? reason.message : 'Não consegui excluir a varredura.' })
    } finally {
      setBusy('')
    }
  }

  const handleSaveSweep = async (input: SweepInput) => {
    setSaving(true)
    try {
      if (editor?.sweep) {
        await updateSweep(editor.sweep.id, input)
        setNotice({ kind: 'success', message: `“${input.name}” atualizada.` })
      } else {
        await createSweep(input)
        setNotice({ kind: 'success', message: `“${input.name}” criada.` })
      }
      setEditor(null)
      await refresh(true)
    } finally {
      setSaving(false)
    }
  }

  const handleSaveHook = async (input: WebhookInput) => {
    setSaving(true)
    try {
      if (hookEditor?.webhook) {
        await updateWebhook(hookEditor.webhook.id, input)
        setNotice({ kind: 'success', message: 'Webhook atualizado.' })
      } else {
        await createWebhook(input)
        setNotice({ kind: 'success', message: 'Webhook criado.' })
      }
      setHookEditor(null)
      await refresh(true)
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteHook = async (webhook: Webhook) => {
    if (!window.confirm(`Excluir o webhook “${webhook.name}”?`)) return
    setBusy(`hook-delete:${webhook.id}`)
    try {
      await deleteWebhook(webhook.id)
      setNotice({ kind: 'success', message: `Webhook “${webhook.name}” excluído.` })
      await refresh(true)
    } catch (reason) {
      setNotice({ kind: 'error', message: reason instanceof ApiError ? reason.message : 'Não consegui excluir o webhook.' })
    } finally {
      setBusy('')
    }
  }

  const handleToggleHook = async (webhook: Webhook) => {
    setBusy(`hook:${webhook.id}`)
    try {
      await updateWebhook(webhook.id, {
        name: webhook.name,
        url: webhook.url,
        enabled: !webhook.enabled,
        events: webhook.events,
      })
      setNotice({ kind: 'success', message: webhook.enabled ? `Webhook “${webhook.name}” pausado.` : `Webhook “${webhook.name}” ativado.` })
      await refresh(true)
    } catch (reason) {
      setNotice({ kind: 'error', message: reason instanceof ApiError ? reason.message : 'Não consegui alterar o webhook.' })
    } finally {
      setBusy('')
    }
  }

  const handleTestHook = async (webhook: Webhook) => {
    setBusy(`hook-test:${webhook.id}`)
    try {
      const result = await testWebhook(webhook.id)
      setNotice({ kind: result.ok ? 'success' : 'error', message: result.ok ? 'Teste entregue no receptor.' : `O receptor respondeu HTTP ${result.status}.` })
      await refresh(true)
    } catch (reason) {
      setNotice({ kind: 'error', message: reason instanceof ApiError ? reason.message : 'Não consegui entregar o teste.' })
      await refresh(true)
    } finally {
      setBusy('')
    }
  }

  const handleCancelRun = async (run: SweepRun) => {
    setBusy(`cancel:${run.id}`)
    try {
      const updated = await cancelSweepRun(run.id)
      setDetail(updated)
      setNotice({ kind: 'success', message: 'Cancelamento solicitado. A verificação em andamento termina antes de parar.' })
      await refresh(true)
    } catch (reason) {
      setNotice({ kind: 'error', message: reason instanceof ApiError ? reason.message : 'Não consegui cancelar a execução.' })
    } finally {
      setBusy('')
    }
  }

  const handleCopyRun = async (run: SweepRun) => {
    try {
      await navigator.clipboard.writeText(maskIfPrivate(runToText(run)))
      setNotice({ kind: 'success', message: 'Resumo copiado.' })
    } catch {
      setNotice({ kind: 'error', message: 'Não consegui copiar o resumo.' })
    }
  }

  if (loading) {
    return <div className="sweeps-page"><div className="sweeps-loading"><span className="spinner spinner--large" /><p>Abrindo as varreduras…</p></div></div>
  }

  return (
    <div className="sweeps-page">
      {notice && <div className={`sweeps-notice is-${notice.kind}`}>{notice.kind === 'success' ? <Check size={14} /> : <TriangleAlert size={14} />}<span>{notice.message}</span><button onClick={() => setNotice(null)} aria-label="Dispensar aviso"><X size={13} /></button></div>}
      {error && <div className="sweeps-notice is-error"><CircleAlert size={14} /><span>{error}</span><button onClick={() => { void refresh() }}>Tentar de novo</button></div>}

      <section className="sweeps-section">
        <div className="sweeps-section__head">
          <div>
            <h2>Varreduras agendadas</h2>
            <p>Um roteiro com vários perfis e horários. A varredura começa no primeiro item e termina quando o último termina.</p>
          </div>
          <button className="button button--accent" onClick={() => setEditor({})}><Plus size={15} /> Nova varredura</button>
        </div>

        {sweeps.length === 0 ? (
          <div className="sweeps-empty">
            <span className="sweeps-empty__icon"><CalendarClock size={22} /></span>
            <strong>Nenhuma varredura ainda</strong>
            <p>Monte um roteiro, escolha os horários e deixe o Argos verificar sozinho.</p>
            <button className="button button--outline button--small" onClick={() => setEditor({})}><Plus size={14} /> Criar a primeira</button>
          </div>
        ) : (
          <div className="sweep-grid">
            {sweeps.map((sweep) => {
              const running = activeSweepIds.has(sweep.id)
              const start = sweepStartTime(sweep.items)
              const end = sweepEndTime(sweep.items)
              return (
                <article className={`sweep-card ${running ? 'is-running' : ''} ${!sweep.enabled ? 'is-paused' : ''}`} key={sweep.id}>
                  <div className="sweep-card__head">
                    <span className="sweep-card__icon"><CalendarClock size={17} /></span>
                    <div className="sweep-card__title">
                      <strong>{sweep.name}</strong>
                      <small>{recurrenceText(sweep)} · {sweep.items.length} {sweep.items.length === 1 ? 'perfil' : 'perfis'}</small>
                    </div>
                    <span className={`sweep-pill ${running ? 'is-running' : sweep.enabled ? 'is-on' : 'is-off'}`}>
                      {running ? <><Loader2 size={11} className="sweep-spin" /> Rodando</> : sweep.enabled ? 'Ativa' : 'Pausada'}
                    </span>
                  </div>

                  <div className="sweep-card__schedule">
                    <span><Clock3 size={13} /> {start ?? '—'} → {end ?? '—'}</span>
                    <span>{running ? 'Em execução agora' : sweep.nextRunAt ? `Próxima: ${formatNext(sweep.nextRunAt)}` : 'Sem próxima execução'}</span>
                  </div>

                  <ul className="sweep-card__items">
                    {sweep.items.slice(0, 4).map((item) => (
                      <li key={item.id ?? `${item.handle}-${item.time}`}><time>{item.time}</time><span>@{item.handle}</span></li>
                    ))}
                    {sweep.items.length > 4 && <li className="sweep-card__more">+{sweep.items.length - 4} perfis</li>}
                  </ul>

                  <div className="sweep-card__footer">
                    <span className={`sweep-last ${sweep.lastRun ? `is-${sweep.lastRun.status}` : ''}`}>
                      {sweep.lastRun
                        ? <>Última: {runStatusLabel(sweep.lastRun.status)} · {formatDateTime(sweep.lastRun.startedAt)}</>
                        : 'Ainda não rodou'}
                    </span>
                    <div className="sweep-card__actions">
                      <button className="button button--outline button--small" onClick={() => { void handleRun(sweep) }} disabled={running || busy === `run:${sweep.id}`}>
                        {busy === `run:${sweep.id}` ? <Loader2 size={13} className="sweep-spin" /> : <Play size={13} />} Executar
                      </button>
                      <button className="icon-button" onClick={() => setEditor({ sweep })} aria-label={`Editar ${sweep.name}`} title="Editar"><Pencil size={14} /></button>
                      <button className="icon-button" onClick={() => { void handleToggle(sweep) }} aria-label={sweep.enabled ? `Pausar ${sweep.name}` : `Ativar ${sweep.name}`} title={sweep.enabled ? 'Pausar' : 'Ativar'} disabled={busy === `toggle:${sweep.id}`}>
                        {sweep.enabled ? <Pause size={14} /> : <Zap size={14} />}
                      </button>
                      <button className="icon-button is-danger" onClick={() => { void handleDelete(sweep) }} aria-label={`Excluir ${sweep.name}`} title={running ? 'Pare a execução antes de excluir' : 'Excluir'} disabled={running || busy === `delete:${sweep.id}`}><Trash2 size={14} /></button>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>

      <section className="sweeps-section">
        <div className="sweeps-section__head">
          <div>
            <h2>Execuções recentes</h2>
            <p>Cada execução guarda o resumo de mudanças de cada perfil, inclusive erros.</p>
          </div>
          <button className="text-button" onClick={() => { void refresh() }}><RefreshCw size={13} /> Atualizar</button>
        </div>

        {runs.length === 0 ? (
          <div className="sweeps-empty sweeps-empty--compact"><strong>Nenhuma execução ainda</strong><p>Rode uma varredura ou espere o horário agendado.</p></div>
        ) : (
          <div className="sweep-runs">
            {runs.map((run) => (
              <button type="button" className={`sweep-run ${run.status === 'running' ? 'is-running' : ''}`} key={run.id} onClick={() => setDetail(run)}>
                <span className={`sweep-run__status is-${run.status}`}>{statusIcon(run.status)}</span>
                <span className="sweep-run__main">
                  <strong>{run.sweepName}</strong>
                  <small>{run.trigger === 'manual' ? 'Manual' : 'Agendada'} · {formatDateTime(run.startedAt)} · {formatDuration(run.startedAt, run.finishedAt)}</small>
                </span>
                <span className="sweep-run__meta">
                  <span>{run.items.filter((item) => item.status === 'done').length}/{run.items.length} ok</span>
                  {run.items.some((item) => item.status === 'error') && <span className="is-error">{run.items.filter((item) => item.status === 'error').length} erro(s)</span>}
                </span>
                <span className={`sweep-run__badge is-${run.status}`}>{runStatusLabel(run.status)}</span>
                <ChevronRight size={15} className="sweep-run__chevron" />
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="sweeps-section">
        <div className="sweeps-section__head">
          <div>
            <h2>Webhooks dos agentes</h2>
            <p>O Argos envia JSON + resumo em markdown quando a varredura começa, falha ou termina. Serve para OpenCode, Codex ou qualquer receptor HTTP.</p>
          </div>
          <button className="button button--outline button--small" onClick={() => setHookEditor({})}><Plus size={14} /> Adicionar webhook</button>
        </div>

        <div className="sweeps-hint">
          <WebhookIcon size={14} />
          <span>O <code>npm run dev</code> já sobe o receptor local em <code>127.0.0.1:8790</code>; ative os webhooks abaixo. No <code>npm start</code>, rode <code>npm run webhooks</code>. Os resumos ficam em <code>data/agent-inbox</code>. O evento <strong>Radar</strong> também precisa estar marcado.</span>
        </div>

        <div className="webhook-grid">
          {webhooks.length === 0 && (
            <div className="sweeps-empty sweeps-empty--compact">
              <strong>Nenhum webhook configurado</strong>
              <p>Adicione um receptor para receber os resumos das varreduras.</p>
            </div>
          )}
          {webhooks.map((webhook) => (
            <article className={`webhook-card ${webhook.enabled ? 'is-on' : 'is-off'}`} key={webhook.id}>
              <div className="webhook-card__head">
                <span className="webhook-card__icon"><WebhookIcon size={15} /></span>
                <div>
                  <strong>{webhook.name}</strong>
                  <small>{webhook.enabled ? 'Ativo' : 'Pausado'}</small>
                </div>
                <button className={`webhook-switch ${webhook.enabled ? 'is-on' : ''}`} onClick={() => { void handleToggleHook(webhook) }} aria-label={webhook.enabled ? `Pausar ${webhook.name}` : `Ativar ${webhook.name}`} aria-pressed={webhook.enabled}><span /></button>
              </div>
              <code className="webhook-card__url">{webhook.url}</code>
              <div className="webhook-card__events">
                {webhook.events.map((event) => <span key={event}>{EVENT_LABELS[event] ?? event}</span>)}
              </div>
              <div className="webhook-card__delivery">
                {webhook.lastDeliveryAt
                  ? `Última entrega: ${formatDateTime(webhook.lastDeliveryAt)}${webhook.lastError ? ` · ${webhook.lastError}` : webhook.lastStatus ? ` · HTTP ${webhook.lastStatus}` : ''}`
                  : 'Nenhuma entrega ainda'}
              </div>
              <div className="webhook-card__actions">
                <button className="text-button" onClick={() => { void handleTestHook(webhook) }} disabled={busy === `hook-test:${webhook.id}`}>{busy === `hook-test:${webhook.id}` ? <Loader2 size={13} className="sweep-spin" /> : <Send size={13} />} Testar</button>
                <button className="icon-button" onClick={() => setHookEditor({ webhook })} aria-label={`Editar ${webhook.name}`}><Pencil size={14} /></button>
                <button className="icon-button is-danger" onClick={() => { void handleDeleteHook(webhook) }} aria-label={`Excluir ${webhook.name}`}><Trash2 size={14} /></button>
              </div>
            </article>
          ))}
        </div>
      </section>

      {editor && <SweepEditor sweep={editor.sweep} profiles={profiles} favorites={favorites} saving={saving} onClose={() => setEditor(null)} onSave={handleSaveSweep} />}
      {hookEditor && <WebhookEditor webhook={hookEditor.webhook} saving={saving} onClose={() => setHookEditor(null)} onSave={handleSaveHook} />}
      {detail && <RunDetail run={detail} onClose={() => setDetail(null)} onCancel={() => { void handleCancelRun(detail) }} onCopy={() => { void handleCopyRun(detail) }} busy={busy === `cancel:${detail.id}`} />}
    </div>
  )
}

function HandleCombobox({ value, onChange, profiles, favorites, ariaLabel }: {
  value: string
  onChange: (value: string) => void
  profiles: string[]
  favorites: string[]
  ariaLabel: string
}) {
  const [open, setOpen] = useState(false)
  const [highlighted, setHighlighted] = useState(0)
  const wrapperRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listId = useId()
  const favoriteSet = useMemo(() => new Set(favorites), [favorites])
  const query = value.trim().replace(/^@+/, '').toLowerCase()
  const options = useMemo(() => (
    profiles
      .filter((handle) => !query || handle.toLowerCase().includes(query))
      .sort((a, b) => {
        const favoriteA = favoriteSet.has(a) ? 0 : 1
        const favoriteB = favoriteSet.has(b) ? 0 : 1
        return favoriteA - favoriteB || a.localeCompare(b)
      })
      .slice(0, 10)
  ), [favoriteSet, profiles, query])

  useEffect(() => { setHighlighted(0) }, [open, query])
  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => {
      if (wrapperRef.current && event.target instanceof Node && !wrapperRef.current.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])

  const choose = (handle: string) => {
    onChange(handle)
    setOpen(false)
    inputRef.current?.focus()
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!open) setOpen(true)
      else setHighlighted((current) => Math.min(options.length - 1, current + 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setHighlighted((current) => Math.max(0, current - 1))
    } else if (event.key === 'Enter' && open && options[highlighted]) {
      event.preventDefault()
      choose(options[highlighted])
    } else if (event.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div className="handle-combo" ref={wrapperRef}>
      <span className="handle-combo__at">@</span>
      <input
        ref={inputRef}
        value={value}
        onChange={(event) => { onChange(event.target.value); setOpen(true) }}
        onFocus={() => setOpen(true)}
        onKeyDown={handleKeyDown}
        placeholder="perfil"
        data-privacy-handle
        aria-label={ariaLabel}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-activedescendant={open && options[highlighted] ? `${listId}-${highlighted}` : undefined}
        autoComplete="off"
      />
      <button type="button" className="handle-combo__toggle" onMouseDown={(event) => event.preventDefault()} onClick={() => { setOpen((current) => !current); inputRef.current?.focus() }} aria-label="Mostrar perfis acompanhados" tabIndex={-1}>
        <ChevronDown size={13} />
      </button>
      {open && (
        <div className="handle-combo__menu" id={listId} role="listbox" aria-label="Perfis acompanhados">
          {options.length === 0 ? (
            <p className="handle-combo__empty">Nenhum perfil acompanhado com esse nome. Digite o @ completo para usar outro perfil.</p>
          ) : (
            <>
              {query === '' && <span className="handle-combo__label">Perfis acompanhados</span>}
              {options.map((handle, index) => (
                <button
                  type="button"
                  role="option"
                  id={`${listId}-${index}`}
                  aria-selected={index === highlighted}
                  className={`handle-combo__option ${index === highlighted ? 'is-active' : ''}`}
                  key={handle}
                  onMouseEnter={() => setHighlighted(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(handle)}
                >
                  <span>@{handle}</span>
                  {favoriteSet.has(handle) && <Star size={11} fill="currentColor" aria-label="Favorito" />}
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  )
}

function SweepEditor({ sweep, profiles, favorites, saving, onClose, onSave }: {
  sweep?: Sweep
  profiles: string[]
  favorites: string[]
  saving: boolean
  onClose: () => void
  onSave: (input: SweepInput) => Promise<void>
}) {
  const [name, setName] = useState(sweep?.name ?? '')
  const [recurrence, setRecurrence] = useState<SweepRecurrence>(sweep?.recurrence ?? 'daily')
  const [weekdays, setWeekdays] = useState<number[]>(sweep?.weekdays?.length ? sweep.weekdays : [1, 2, 3, 4, 5])
  const [enabled, setEnabled] = useState(sweep?.enabled ?? true)
  const [items, setItems] = useState<DraftItem[]>(
    sweep?.items?.length
      ? sweep.items.map((item) => ({ key: crypto.randomUUID(), handle: item.handle, time: item.time, limit: item.limit }))
      : [newItem([])],
  )
  const [formError, setFormError] = useState('')

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const sorted = useMemo(() => [...items].sort((a, b) => a.time.localeCompare(b.time)), [items])
  const start = sweepStartTime(sorted)
  const end = sweepEndTime(sorted)

  const updateItem = (key: string, patch: Partial<DraftItem>) => {
    setItems((current) => current.map((item) => item.key === key ? { ...item, ...patch } : item))
  }

  const removeItem = (key: string) => {
    setItems((current) => current.length === 1 ? current : current.filter((item) => item.key !== key))
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setFormError('')
    if (!name.trim()) return setFormError('Dê um nome para a varredura.')
    if (items.length === 0) return setFormError('Adicione pelo menos um perfil.')
    if (recurrence === 'weekly' && weekdays.length === 0) return setFormError('Escolha pelo menos um dia da semana.')
    const cleaned = sorted.map((item) => ({ handle: item.handle.trim(), time: item.time, limit: item.limit }))
    if (cleaned.some((item) => !item.handle.replace(/^@+/, ''))) return setFormError('Preencha o @ de todos os perfis.')
    if (cleaned.some((item) => !/^\d{2}:\d{2}$/.test(item.time))) return setFormError('Preencha o horário de todos os perfis.')
    void onSave({
      name: name.trim(),
      enabled,
      recurrence,
      weekdays: recurrence === 'weekly' ? weekdays : [],
      items: cleaned,
    }).catch((reason) => {
      setFormError(reason instanceof ApiError ? reason.message : 'Não consegui salvar a varredura.')
    })
  }

  return (
    <div className="sweep-modal" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="sweep-dialog" role="dialog" aria-modal="true" aria-labelledby="sweep-editor-title">
        <header className="sweep-dialog__head">
          <div>
            <span className="sweep-eyebrow">{sweep ? 'Editar varredura' : 'Nova varredura'}</span>
            <h2 id="sweep-editor-title">{sweep ? sweep.name : 'Monte um roteiro de verificações'}</h2>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Fechar"><X size={16} /></button>
        </header>

        <form onSubmit={submit}>
          <div className="sweep-dialog__body">
            <label className="sweep-field">
              <span>Nome da varredura</span>
              <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex.: Rotina dos perfis" maxLength={80} autoFocus />
            </label>

            <div className="sweep-field">
              <span>Repetição</span>
              <div className="sweep-segmented" role="group" aria-label="Repetição">
                {(['once', 'daily', 'weekly'] as SweepRecurrence[]).map((value) => (
                  <button type="button" key={value} className={recurrence === value ? 'is-active' : ''} onClick={() => setRecurrence(value)}>{RECURRENCE_LABELS[value]}</button>
                ))}
              </div>
              {recurrence === 'weekly' && (
                <div className="weekday-picker">
                  {WEEKDAYS.map((day) => (
                    <button
                      type="button"
                      key={day.value}
                      className={weekdays.includes(day.value) ? 'is-active' : ''}
                      onClick={() => setWeekdays((current) => current.includes(day.value) ? current.filter((value) => value !== day.value) : [...current, day.value].sort((a, b) => a - b))}
                      aria-pressed={weekdays.includes(day.value)}
                    >{day.label}</button>
                  ))}
                </div>
              )}
            </div>

            <div className="sweep-items-editor">
              <div className="sweep-items-editor__head">
                <div><span>Perfis e horários</span><small>O primeiro horário inicia a varredura; o último encerra.</small></div>
                <button type="button" className="text-button" onClick={() => setItems((current) => [...current, newItem(current)])}><Plus size={13} /> Adicionar perfil</button>
              </div>
              <div className="sweep-item-rows">
                {sorted.map((item) => (
                  <div className="sweep-item-row" key={item.key}>
                    <HandleCombobox
                      value={item.handle}
                      onChange={(handle) => updateItem(item.key, { handle })}
                      profiles={profiles}
                      favorites={favorites}
                      ariaLabel="Perfil"
                    />
                    <input type="time" value={item.time} onChange={(event) => updateItem(item.key, { time: event.target.value })} aria-label="Horário" className="sweep-item-row__time" />
                    <select value={item.limit} onChange={(event) => updateItem(item.key, { limit: Number(event.target.value) })} aria-label="Limite" className="sweep-item-row__limit">
                      <option value={1000}>1.000</option>
                      <option value={5000}>5.000</option>
                      <option value={10000}>10.000</option>
                      <option value={50000}>50.000</option>
                    </select>
                    <button type="button" className="icon-button is-danger" onClick={() => removeItem(item.key)} aria-label="Remover perfil" disabled={items.length === 1}><Trash2 size={14} /></button>
                  </div>
                ))}
              </div>
              <p className="sweep-items-editor__summary"><Clock3 size={13} /> Início às <strong>{start ?? '—'}</strong> · fim às <strong>{end ?? '—'}</strong> · {items.length} {items.length === 1 ? 'perfil' : 'perfis'}</p>
            </div>

            <label className="sweep-check">
              <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
              <span><strong>Deixar ativa</strong><small>Se desligar, a varredura fica salva mas não roda no horário.</small></span>
            </label>

            {formError && <div className="sweep-form-error"><TriangleAlert size={13} /> {formError}</div>}
          </div>

          <footer className="sweep-dialog__footer">
            <span>Horários no fuso deste computador.</span>
            <div>
              <button type="button" className="button button--outline" onClick={onClose}>Cancelar</button>
              <button type="submit" className="button button--accent" disabled={saving}>{saving ? <Loader2 size={14} className="sweep-spin" /> : <Check size={14} />} Salvar varredura</button>
            </div>
          </footer>
        </form>
      </div>
    </div>
  )
}

function WebhookEditor({ webhook, saving, onClose, onSave }: {
  webhook?: Webhook
  saving: boolean
  onClose: () => void
  onSave: (input: WebhookInput) => Promise<void>
}) {
  const [name, setName] = useState(webhook?.name ?? '')
  const [url, setUrl] = useState(webhook?.url ?? 'http://127.0.0.1:8790/opencode')
  const [enabled, setEnabled] = useState(webhook?.enabled ?? true)
  const [events, setEvents] = useState<string[]>(webhook?.events ?? ['started', 'error', 'finished'])
  const [formError, setFormError] = useState('')

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setFormError('')
    if (!name.trim()) return setFormError('Dê um nome para o webhook.')
    if (!/^https?:\/\//i.test(url.trim())) return setFormError('Informe uma URL http(s) válida.')
    if (events.length === 0) return setFormError('Escolha pelo menos um evento.')
    void onSave({ name: name.trim(), url: url.trim(), enabled, events }).catch((reason) => {
      setFormError(reason instanceof ApiError ? reason.message : 'Não consegui salvar o webhook.')
    })
  }

  return (
    <div className="sweep-modal" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="sweep-dialog sweep-dialog--small" role="dialog" aria-modal="true" aria-labelledby="webhook-editor-title">
        <header className="sweep-dialog__head">
          <div>
            <span className="sweep-eyebrow">{webhook ? 'Editar webhook' : 'Novo webhook'}</span>
            <h2 id="webhook-editor-title">{webhook ? webhook.name : 'Enviar resumos para um agente'}</h2>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Fechar"><X size={16} /></button>
        </header>
        <form onSubmit={submit}>
          <div className="sweep-dialog__body">
            <label className="sweep-field"><span>Nome</span><input value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex.: OpenCode" maxLength={60} autoFocus /></label>
            <label className="sweep-field"><span>URL do receptor</span><input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="http://127.0.0.1:8790/opencode" /></label>
            <div className="sweep-field">
              <span>Eventos</span>
              <div className="webhook-events-picker">
                {Object.entries(EVENT_LABELS).map(([value, label]) => (
                  <label key={value} className={events.includes(value) ? 'is-active' : ''}>
                    <input type="checkbox" checked={events.includes(value)} onChange={() => setEvents((current) => current.includes(value) ? current.filter((event) => event !== value) : [...current, value])} />
                    {label}
                  </label>
                ))}
              </div>
            </div>
            <label className="sweep-check">
              <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
              <span><strong>Webhook ativo</strong><small>Entrega imediata; sem retentativa.</small></span>
            </label>
            {formError && <div className="sweep-form-error"><TriangleAlert size={13} /> {formError}</div>}
          </div>
          <footer className="sweep-dialog__footer">
            <span>Payload JSON com campo <code>text</code> em markdown.</span>
            <div>
              <button type="button" className="button button--outline" onClick={onClose}>Cancelar</button>
              <button type="submit" className="button button--accent" disabled={saving}>{saving ? <Loader2 size={14} className="sweep-spin" /> : <Check size={14} />} Salvar webhook</button>
            </div>
          </footer>
        </form>
      </div>
    </div>
  )
}

function RunDetail({ run, busy, onClose, onCancel, onCopy }: {
  run: SweepRun
  busy: boolean
  onClose: () => void
  onCancel: () => void
  onCopy: () => void
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="sweep-modal" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="sweep-dialog sweep-dialog--wide" role="dialog" aria-modal="true" aria-labelledby="run-detail-title">
        <header className="sweep-dialog__head">
          <div>
            <span className="sweep-eyebrow">Execução · {run.trigger === 'manual' ? 'manual' : 'agendada'}</span>
            <h2 id="run-detail-title">{run.sweepName}</h2>
          </div>
          <div className="sweep-dialog__head-actions">
            <button className="text-button" onClick={onCopy}><Copy size={13} /> Copiar resumo</button>
            {run.status === 'running' && <button className="text-button is-danger" onClick={onCancel} disabled={busy}><CircleSlash size={13} /> Cancelar</button>}
            <button className="icon-button" onClick={onClose} aria-label="Fechar"><X size={16} /></button>
          </div>
        </header>

        <div className="sweep-dialog__body">
          <div className={`run-summary is-${run.status}`}>
            <span className="run-summary__status">{statusIcon(run.status)} {runStatusLabel(run.status)}</span>
            <span>{formatDateTime(run.startedAt)} → {formatDateTime(run.finishedAt)}</span>
            <span>{formatDuration(run.startedAt, run.finishedAt)}</span>
            <span>{run.items.filter((item) => item.status === 'done').length}/{run.items.length} ok</span>
            {run.error && <span className="run-summary__error">{run.error}</span>}
          </div>

          <div className="run-items">
            {run.items.map((item) => <RunItemCard item={item} key={item.id} />)}
          </div>
        </div>
      </div>
    </div>
  )
}

function RunItemCard({ item }: { item: SweepRunItem }) {
  const [open, setOpen] = useState(true)
  const summary = item.summary && item.summary.after ? item.summary : null
  const changed = summary && !summary.firstSnapshot && summary.before
    ? (summary.newFollowers?.length ?? 0) + (summary.lostFollowers?.length ?? 0) + (summary.newFollowing?.length ?? 0) + (summary.stoppedFollowing?.length ?? 0) + (summary.newMutuals?.length ?? 0) + (summary.lostMutuals?.length ?? 0)
    : null

  return (
    <article className={`run-item is-${item.status}`}>
      <button type="button" className="run-item__head" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        <span className={`run-item__status is-${item.status}`}>{statusIcon(item.status)}</span>
        <span className="run-item__identity"><strong>@{item.handle}</strong><small>{item.time} · {itemStatusLabel(item.status)}{changed === null ? '' : changed === 0 ? ' · sem mudanças' : ` · ${changed} mudança${changed === 1 ? '' : 's'}`}</small></span>
        <span className="run-item__duration">{formatDuration(item.startedAt, item.finishedAt)}</span>
        <ChevronRight size={14} className={`run-item__chevron ${open ? 'is-open' : ''}`} />
      </button>

      {open && (
        <div className="run-item__body">
          {item.error && <div className="run-item__error"><TriangleAlert size={13} /> {item.error}</div>}
          {!summary && !item.error && <p className="run-item__empty">Sem resumo desta verificação.</p>}
          {summary && (
            <>
              {summary.firstSnapshot ? (
                <div className="run-item__first"><Zap size={13} /> Primeira verificação: {summary.after.followers.toLocaleString('pt-BR')} seguidores · {summary.after.following.toLocaleString('pt-BR')} seguindo · {summary.after.mutuals.toLocaleString('pt-BR')} mútuos</div>
              ) : summary.before ? (
                <div className="run-item__counts">
                  <CountDelta label="Seguidores" before={summary.before.followers} after={summary.after.followers} />
                  <CountDelta label="Seguindo" before={summary.before.following} after={summary.after.following} />
                  <CountDelta label="Mútuos" before={summary.before.mutuals} after={summary.after.mutuals} />
                </div>
              ) : null}

              <div className="run-item__changes">
                <ChangeList title="Novos seguidores" handles={summary.newFollowers ?? []} tone="up" />
                <ChangeList title="Saíram dos seguidores" handles={summary.lostFollowers ?? []} tone="down" />
                <ChangeList title="Passou a seguir" handles={summary.newFollowing ?? []} tone="up" />
                <ChangeList title="Deixou de seguir" handles={summary.stoppedFollowing ?? []} tone="down" />
                <ChangeList title="Novos mútuos" handles={summary.newMutuals ?? []} tone="up" />
                <ChangeList title="Mútuos perdidos" handles={summary.lostMutuals ?? []} tone="down" />
              </div>
              {(summary.truncated || summary.limitedByInstagram) && <div className="run-item__partial"><TriangleAlert size={12} /> Lista parcial nesta verificação.</div>}
            </>
          )}
        </div>
      )}
    </article>
  )
}

function CountDelta({ label, before, after }: { label: string; before: number; after: number }) {
  const delta = formatDelta(before, after)
  return (
    <span className="count-delta">
      <small>{label}</small>
      <strong>{before.toLocaleString('pt-BR')} <span>→</span> {after.toLocaleString('pt-BR')}</strong>
      <em className={`is-${delta.tone}`}>{delta.text}</em>
    </span>
  )
}

function ChangeList({ title, handles, tone }: { title: string; handles: string[]; tone: 'up' | 'down' }) {
  if (handles.length === 0) return null
  return (
    <div className={`change-list is-${tone}`}>
      <span>{title} <em>{handles.length}</em></span>
      <p>{handles.map((handle) => `@${handle}`).join(', ')}</p>
    </div>
  )
}
