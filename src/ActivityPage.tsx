import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCheck,
  ChevronRight,
  CircleAlert,
  Copy,
  HeartHandshake,
  Loader2,
  RefreshCw,
  Rss,
  Search,
  Sparkles,
  Unlink,
  UserMinus,
  UserPlus,
} from 'lucide-react'
import { ApiError } from './api'
import { loadActivity, type ActivityEvent, type ActivityFeed, type ActivityType } from './activity'
import { loadIdentityChanges, type IdentityChange } from './identity'
import { loadInsights, type Insight } from './insights'
import { maskIfPrivate } from './privacy'

const LAST_SEEN_KEY = 'argos.activity.lastSeen'

const TYPE_LABELS: Record<ActivityType, string> = {
  'new-follower': 'Novo seguidor',
  'lost-follower': 'Seguidor perdido',
  'new-following': 'Passou a seguir',
  'stopped-following': 'Deixou de seguir',
  'became-mutual': 'Novo mútuo',
  'lost-mutual': 'Mútuo perdido',
}

const TYPE_ICONS: Record<ActivityType, typeof UserPlus> = {
  'new-follower': UserPlus,
  'lost-follower': UserMinus,
  'new-following': ArrowUpRight,
  'stopped-following': ArrowDownLeft,
  'became-mutual': HeartHandshake,
  'lost-mutual': Unlink,
}

const PERIODS = [
  { value: 7, label: '7 dias' },
  { value: 30, label: '30 dias' },
  { value: 90, label: '90 dias' },
  { value: 0, label: 'Tudo' },
]

function dayKey(value: number): string {
  return new Date(value).toDateString()
}

function formatDay(value: number): string {
  const date = new Date(value)
  const today = new Date()
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  if (date.toDateString() === today.toDateString()) return 'Hoje'
  if (date.toDateString() === yesterday.toDateString()) return 'Ontem'
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric' })
}

function formatTime(value: number): string {
  return new Date(value).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

function toneFor(type: ActivityType): 'up' | 'down' | 'mutual' {
  if (type === 'became-mutual') return 'mutual'
  if (type === 'lost-mutual' || type === 'lost-follower' || type === 'stopped-following') return 'down'
  return 'up'
}

function eventDescription(event: ActivityEvent) {
  if (event.type === 'new-follower') return <><strong>@{event.handle}</strong> começou a seguir <em>@{event.account}</em></>
  if (event.type === 'lost-follower') return <><strong>@{event.handle}</strong> deixou de seguir <em>@{event.account}</em></>
  if (event.type === 'new-following') return <><em>@{event.account}</em> começou a seguir <strong>@{event.handle}</strong></>
  if (event.type === 'stopped-following') return <><em>@{event.account}</em> deixou de seguir <strong>@{event.handle}</strong></>
  if (event.type === 'became-mutual') return <><strong>@{event.handle}</strong> e <em>@{event.account}</em> viraram mútuos</>
  return <><strong>@{event.handle}</strong> e <em>@{event.account}</em> deixaram de ser mútuos</>
}

export function ActivityPage({ accounts, onOpenProfile }: { accounts: string[]; onOpenProfile?: (handle: string) => void }) {
  const [feed, setFeed] = useState<ActivityFeed | null>(null)
  const [identityChanges, setIdentityChanges] = useState<IdentityChange[]>([])
  const [insights, setInsights] = useState<Insight[]>([])
  const [tab, setTab] = useState<'feed' | 'insights'>('feed')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [account, setAccount] = useState('')
  const [type, setType] = useState('')
  const [period, setPeriod] = useState(30)
  const [query, setQuery] = useState('')
  const [lastSeen, setLastSeen] = useState(() => {
    try { return Number(localStorage.getItem(LAST_SEEN_KEY)) || 0 } catch { return 0 }
  })
  const [notice, setNotice] = useState('')

  const load = async () => {
    setLoading(true)
    try {
      const since = period > 0 ? Date.now() - period * 24 * 60 * 60 * 1000 : 0
      const [next, changes, insightData] = await Promise.all([
        loadActivity({ limit: 500, account, type, since }),
        loadIdentityChanges({ limit: 50, since }),
        loadInsights(period || 365),
      ])
      setFeed(next)
      setIdentityChanges(changes)
      setInsights(insightData.insights)
      setError('')
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : 'Não consegui carregar a atividade.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void load() }, [account, type, period])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 4000)
    return () => window.clearTimeout(timer)
  }, [notice])

  const events = useMemo(() => {
    if (!feed) return []
    const normalized = query.trim().toLowerCase().replace(/^@/, '')
    if (!normalized) return feed.events
    return feed.events.filter((event) => event.handle.includes(normalized) || event.account.includes(normalized))
  }, [feed, query])

  const visibleIdentityChanges = useMemo(
    () => identityChanges.filter((change) => !account || change.from === account || change.to === account),
    [account, identityChanges],
  )

  const grouped = useMemo(() => {
    const groups = new Map<string, ActivityEvent[]>()
    for (const event of events) {
      const key = dayKey(event.at)
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key)!.push(event)
    }
    return [...groups.entries()]
  }, [events])

  const stats = feed?.stats ?? {
    'new-follower': 0,
    'lost-follower': 0,
    'new-following': 0,
    'stopped-following': 0,
    'became-mutual': 0,
    'lost-mutual': 0,
  }
  const unread = events.filter((event) => event.at > lastSeen).length

  const markSeen = () => {
    const now = Date.now()
    try { localStorage.setItem(LAST_SEEN_KEY, String(now)) } catch { /* fica só na sessão */ }
    setLastSeen(now)
    setNotice('Atividade marcada como vista.')
  }

  const copy = async () => {
    const lines = tab === 'insights'
      ? [
        '## Insights e anomalias',
        `- Período: ${PERIODS.find((item) => item.value === period)?.label ?? 'Tudo'}`,
        '',
        ...insights.map((insight) => `- [${insight.severity}] ${insight.title} — ${insight.description}`),
      ]
      : [
        `## Atividade${account ? ` · @${account}` : ''}`,
        `- Período: ${PERIODS.find((item) => item.value === period)?.label ?? 'Tudo'}`,
        `- ${events.length} mudanças`,
        '',
        ...events.map((event) => `- ${formatDay(event.at)} ${formatTime(event.at)} · ${event.type} · @${event.handle} · @${event.account}`),
      ]
    try {
      await navigator.clipboard.writeText(maskIfPrivate(lines.join('\n')))
      setNotice('Resumo copiado.')
    } catch {
      setNotice('Não consegui copiar o resumo.')
    }
  }

  return (
    <div className="activity-page">
      {notice && <div className="sweeps-notice is-success"><CheckCheck size={14} /><span>{notice}</span></div>}
      {error && <div className="sweeps-notice is-error"><CircleAlert size={14} /><span>{error}</span><button onClick={() => { void load() }}>Tentar de novo</button></div>}

      <section className="activity-hero">
        <div>
          <span className="activity-eyebrow">Feed global</span>
          <h2>O que mudou no seu círculo</h2>
          <p>Entradas, saídas e mútuos de todos os perfis monitorados, sem precisar abrir o histórico de cada um.</p>
        </div>
        <div className="activity-hero__actions">
          <button className="text-button" onClick={copy}><Copy size={13} /> Copiar resumo</button>
          <button className="button button--outline button--small" onClick={markSeen}><CheckCheck size={14} /> Marcar como visto{unread > 0 ? ` (${unread})` : ''}</button>
          <button className="icon-button" onClick={() => { void load() }} aria-label="Atualizar atividade" title="Atualizar"><RefreshCw size={15} /></button>
        </div>
      </section>

      <div className="activity-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'feed'} className={tab === 'feed' ? 'is-active' : ''} onClick={() => setTab('feed')}>Mudanças <span>{feed?.total ?? 0}</span></button>
        <button type="button" role="tab" aria-selected={tab === 'insights'} className={tab === 'insights' ? 'is-active' : ''} onClick={() => setTab('insights')}><Sparkles size={13} /> Insights <span>{insights.length}</span></button>
      </div>

      {tab === 'feed' ? (
        <>
      <section className="activity-stats">
        <button type="button" className={`activity-stat is-up ${type === 'new-follower' ? 'is-active' : ''}`} onClick={() => setType(type === 'new-follower' ? '' : 'new-follower')}>
          <UserPlus size={16} /><strong>{stats['new-follower']}</strong><span>novos seguidores</span>
        </button>
        <button type="button" className={`activity-stat is-down ${type === 'lost-follower' ? 'is-active' : ''}`} onClick={() => setType(type === 'lost-follower' ? '' : 'lost-follower')}>
          <UserMinus size={16} /><strong>{stats['lost-follower']}</strong><span>saíram</span>
        </button>
        <button type="button" className={`activity-stat is-mutual ${type === 'became-mutual' ? 'is-active' : ''}`} onClick={() => setType(type === 'became-mutual' ? '' : 'became-mutual')}>
          <HeartHandshake size={16} /><strong>{stats['became-mutual']}</strong><span>novos mútuos</span>
        </button>
        <button type="button" className={`activity-stat is-down ${type === 'lost-mutual' ? 'is-active' : ''}`} onClick={() => setType(type === 'lost-mutual' ? '' : 'lost-mutual')}>
          <Unlink size={16} /><strong>{stats['lost-mutual']}</strong><span>mútuos perdidos</span>
        </button>
        <div className="activity-stat is-following">
          <ArrowUpRight size={16} /><strong>{(stats['new-following'] ?? 0) + (stats['stopped-following'] ?? 0)}</strong><span>mudanças no seguindo</span>
        </div>
      </section>

      <section className="activity-controls">
        <label className="activity-search"><Search size={14} /><input value={query} data-privacy-handle onChange={(event) => setQuery(event.target.value)} placeholder="Buscar @..." aria-label="Buscar na atividade" /></label>
        <label className="activity-select"><span>Perfil</span>
          <select value={account} onChange={(event) => setAccount(event.target.value)}>
            <option value="">Todos os perfis</option>
            {accounts.map((handle) => <option key={handle} value={handle}>@{handle}</option>)}
          </select>
        </label>
        <label className="activity-select"><span>Tipo</span>
          <select value={type} onChange={(event) => setType(event.target.value)}>
            <option value="">Todas as mudanças</option>
            {(Object.keys(TYPE_LABELS) as ActivityType[]).map((value) => <option key={value} value={value}>{TYPE_LABELS[value]}</option>)}
          </select>
        </label>
        <div className="activity-periods">
          {PERIODS.map((item) => (
            <button type="button" key={item.value} className={period === item.value ? 'is-active' : ''} onClick={() => setPeriod(item.value)}>{item.label}</button>
          ))}
        </div>
      </section>

      {loading ? (
        <div className="activity-loading"><Loader2 size={18} className="sweep-spin" /><span>Montando a atividade…</span></div>
      ) : (
        <>
          {visibleIdentityChanges.length > 0 && (
            <section className="identity-changes">
              <header><div><h3>Trocas de @</h3><span>Perfis que mudaram de nome de usuário, detectados pelo ID do Instagram.</span></div><span className="identity-changes__count">{visibleIdentityChanges.length}</span></header>
              <div className="identity-change-list">
                {visibleIdentityChanges.map((change) => (
                  <div className="identity-change" key={change.id}>
                    <span className="identity-change__handle">@{change.from}</span>
                    <span className="identity-change__arrow">→</span>
                    <strong>@{change.to}</strong>
                    <time>{formatDay(change.detectedAt)} · {formatTime(change.detectedAt)}</time>
                    {onOpenProfile && accounts.includes(change.to) && <button type="button" className="text-button" onClick={() => onOpenProfile(change.to)}>Abrir painel</button>}
                    <a href={`https://www.instagram.com/${encodeURIComponent(change.to)}/`} target="_blank" rel="noreferrer" aria-label={`Abrir @${change.to} no Instagram`}><ChevronRight size={15} /></a>
                  </div>
                ))}
              </div>
            </section>
          )}
          {grouped.length === 0 ? (
            <div className="activity-empty">
              <span className="activity-empty__icon"><Rss size={22} /></span>
              <strong>Nenhuma mudança nesse recorte</strong>
              <p>Troque o período, o perfil ou espere a próxima verificação.</p>
            </div>
          ) : (
            <div className="activity-feed">
              {grouped.map(([key, dayEvents]) => (
                <section className="activity-day" key={key}>
                  <header><h3>{formatDay(dayEvents[0].at)}</h3><span>{dayEvents.length} {dayEvents.length === 1 ? 'mudança' : 'mudanças'}</span></header>
                  <div className="activity-list">
                    {dayEvents.map((event) => {
                      const Icon = TYPE_ICONS[event.type]
                      const tone = toneFor(event.type)
                      return (
                        <article className={`activity-row is-${tone} ${event.at > lastSeen ? 'is-new' : ''}`} key={event.id}>
                          <span className={`activity-row__icon is-${tone}`}><Icon size={14} /></span>
                          <div className="activity-row__main">
                            <p>{eventDescription(event)}</p>
                            <small>{TYPE_LABELS[event.type]} · {formatTime(event.at)}{event.at > lastSeen ? ' · novo' : ''}</small>
                          </div>
                          <div className="activity-row__actions">
                            {onOpenProfile && accounts.includes(event.account) && (
                              <button type="button" className="text-button" onClick={() => onOpenProfile(event.account)}>Abrir painel</button>
                            )}
                            <a href={`https://www.instagram.com/${encodeURIComponent(event.handle)}/`} target="_blank" rel="noreferrer" aria-label={`Abrir @${event.handle} no Instagram`}><ChevronRight size={15} /></a>
                          </div>
                        </article>
                      )
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </>
      )}

      {feed && events.length > 0 && <p className="activity-footnote">Mostrando {events.length} de {feed.total} mudanças · feed calculado a partir das verificações completas.</p>}
        </>
      ) : (
        <section className="insights-section">
          <header>
            <div><h3>Insights e anomalias</h3><span>Padrões fora do comum no período selecionado.</span></div>
            <div className="insights-section__tools">
              <div className="activity-periods">
                {PERIODS.map((item) => <button type="button" key={item.value} className={period === item.value ? 'is-active' : ''} onClick={() => setPeriod(item.value)}>{item.label}</button>)}
              </div>
              <span className="insights-count">{insights.length}</span>
            </div>
          </header>
          {loading ? (
            <div className="activity-loading"><Loader2 size={18} className="sweep-spin" /><span>Analisando o período…</span></div>
          ) : insights.length === 0 ? (
            <div className="activity-empty">
              <span className="activity-empty__icon"><Sparkles size={22} /></span>
              <strong>Nenhuma anomalia encontrada</strong>
              <p>O período está dentro do padrão. Amplie o intervalo ou espere mais verificações.</p>
            </div>
          ) : (
            <div className="insight-grid">
              {insights.map((insight) => (
                <article className={`insight-card is-${insight.severity}`} key={insight.id}>
                  <header><span className="insight-card__icon"><Sparkles size={14} /></span><div><strong>{insight.title}</strong><small>{insight.type} · {formatDay(insight.at)}</small></div></header>
                  <p>{insight.description}</p>
                  <div className="insight-card__chips">
                    {insight.handles.slice(0, 5).map((handle) => <span key={`h-${handle}`}>@{handle}</span>)}
                    {insight.accounts.filter((account) => !insight.handles.includes(account)).slice(0, 4).map((account) => <span key={`a-${account}`} className="is-account">@{account}</span>)}
                  </div>
                  <footer>
                    <span className={`insight-severity is-${insight.severity}`}>{insight.severity === 'high' ? 'Alta' : insight.severity === 'medium' ? 'Média' : 'Baixa'}</span>
                    {onOpenProfile && insight.accounts.some((account) => accounts.includes(account)) && (
                      <button type="button" className="text-button" onClick={() => onOpenProfile(insight.accounts.find((account) => accounts.includes(account))!)}>Abrir painel</button>
                    )}
                  </footer>
                </article>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  )
}
