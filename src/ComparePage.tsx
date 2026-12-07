import { useMemo, useState } from 'react'
import {
  ArrowUpRight,
  Check,
  CircleAlert,
  Copy,
  GitCompareArrows,
  Loader2,
  Search,
  Star,
  UsersRound,
} from 'lucide-react'
import { ApiError } from './api'
import { loadComparison, type CompareResult } from './compare'
import { maskIfPrivate } from './privacy'

const MAX_PROFILES = 6

function formatDate(value: number | null): string {
  if (!value) return 'Sem verificação'
  return new Date(value).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function formatNumber(value: number): string {
  return value.toLocaleString('pt-BR')
}

function profileLabel(handle: string): string {
  return handle.slice(0, 1).toUpperCase()
}

function comparisonText(result: CompareResult): string {
  const lines = [
    `## Comparação de perfis`,
    `- Perfis: ${result.profiles.map((profile) => `@${profile.handle}`).join(', ')}`,
    '',
    ...result.profiles.map((profile) => `- @${profile.handle}: ${formatNumber(profile.followers)} seguidores · ${formatNumber(profile.following)} seguindo · ${formatNumber(profile.mutuals)} mútuos`),
    '',
    '### Pares',
    ...result.pairs.map((pair) => `- @${pair.a} ↔ @${pair.b}: ${formatNumber(pair.sharedFollowers)} seguidores em comum (${pair.overlapFollowers}%) · ${formatNumber(pair.sharedMutuals)} mútuos em comum`),
  ]
  return lines.join('\n')
}

export function ComparePage({ accounts, favorites = [] }: { accounts: string[]; favorites?: string[] }) {
  const [selected, setSelected] = useState<string[]>([])
  const [result, setResult] = useState<CompareResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [tab, setTab] = useState<'followers' | 'following' | 'mutuals'>('followers')
  const [query, setQuery] = useState('')
  const favoriteSet = useMemo(() => new Set(favorites), [favorites])

  const toggle = (handle: string) => {
    setSelected((current) => {
      if (current.includes(handle)) return current.filter((item) => item !== handle)
      if (current.length >= MAX_PROFILES) {
        setNotice(`Compare no máximo ${MAX_PROFILES} perfis por vez.`)
        return current
      }
      return [...current, handle]
    })
    setResult(null)
  }

  const compare = async () => {
    if (selected.length < 2) {
      setNotice('Escolha pelo menos dois perfis.')
      return
    }
    setLoading(true)
    setError('')
    try {
      setResult(await loadComparison(selected))
      setQuery('')
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : 'Não consegui comparar os perfis.')
    } finally {
      setLoading(false)
    }
  }

  const copy = async () => {
    if (!result) return
    try {
      await navigator.clipboard.writeText(maskIfPrivate(comparisonText(result)))
      setNotice('Relatório copiado.')
    } catch {
      setNotice('Não consegui copiar o relatório.')
    }
  }

  const audience = result ? result.shared[tab] : null
  const filteredAudience = audience
    ? audience.entries.filter((entry) => !query.trim() || entry.handle.includes(query.trim().toLowerCase().replace(/^@/, '')))
    : []

  return (
    <div className="compare-page">
      {notice && <div className="sweeps-notice is-success"><Check size={14} /><span>{notice}</span></div>}
      {error && <div className="sweeps-notice is-error"><CircleAlert size={14} /><span>{error}</span></div>}

      <section className="compare-hero">
        <div>
          <span className="activity-eyebrow">Comparar</span>
          <h2>Audiências lado a lado</h2>
          <p>Escolha de 2 a {MAX_PROFILES} perfis para ver seguidores em comum, exclusivos, mútuos e sobreposição.</p>
        </div>
        <div className="compare-hero__actions">
          {result && <button className="text-button" onClick={copy}><Copy size={13} /> Copiar relatório</button>}
          <button className="button button--accent" onClick={() => { void compare() }} disabled={loading || selected.length < 2}>
            {loading ? <Loader2 size={14} className="sweep-spin" /> : <GitCompareArrows size={14} />} Comparar
          </button>
        </div>
      </section>

      <section className="compare-picker">
        <div className="compare-picker__head">
          <span>Perfis monitorados</span>
          <small>{selected.length}/{MAX_PROFILES} selecionados{selected.length > 0 ? ` · ${selected.map((handle) => `@${handle}`).join(', ')}` : ''}</small>
        </div>
        <div className="compare-chips">
          {accounts.map((handle) => {
            const active = selected.includes(handle)
            return (
              <button type="button" key={handle} className={`compare-chip ${active ? 'is-active' : ''}`} onClick={() => toggle(handle)} aria-pressed={active}>
                <span className="compare-chip__avatar">{profileLabel(handle)}</span>
                <span>@{handle}</span>
                {favoriteSet.has(handle) && <Star size={11} fill="currentColor" />}
                {active && <Check size={12} />}
              </button>
            )
          })}
          {accounts.length === 0 && <span className="compare-empty-inline">Nenhum perfil monitorado ainda.</span>}
        </div>
      </section>

      {loading ? (
        <div className="activity-loading"><Loader2 size={18} className="sweep-spin" /><span>Comparando audiências…</span></div>
      ) : !result ? (
        <div className="activity-empty">
          <span className="activity-empty__icon"><GitCompareArrows size={22} /></span>
          <strong>Escolha dois ou mais perfis</strong>
          <p>O cruzamento mostra quem está nos dois círculos, quem é exclusivo de cada um e a sobreposição.</p>
        </div>
      ) : (
        <div className="compare-results">
          <div className="compare-profiles">
            {result.profiles.map((profile) => (
              <article className="compare-profile" key={profile.handle}>
                <header>
                  <span className="compare-profile__avatar">{profileLabel(profile.handle)}</span>
                  <div><strong>@{profile.handle}</strong><small>{formatDate(profile.capturedAt)}</small></div>
                </header>
                <div className="compare-profile__counts">
                  <span><small>Seguidores</small><strong>{formatNumber(profile.followers)}</strong></span>
                  <span><small>Seguindo</small><strong>{formatNumber(profile.following)}</strong></span>
                  <span><small>Mútuos</small><strong>{formatNumber(profile.mutuals)}</strong></span>
                </div>
                <footer>
                  <span><UsersRound size={12} /> {formatNumber(profile.fans)} fãs</span>
                  <span>{formatNumber(profile.notFollowingBack)} não seguem de volta</span>
                  {profile.truncated && <span className="is-warning">lista parcial</span>}
                </footer>
              </article>
            ))}
          </div>

          <section className="compare-section">
            <header><h3>Pares</h3><span>Sobreposição calculada pela união das audiências.</span></header>
            <div className="compare-pair-list">
              {result.pairs.map((pair) => (
                <article className="compare-pair" key={`${pair.a}-${pair.b}`}>
                  <div className="compare-pair__names"><strong>@{pair.a}</strong><span>↔</span><strong>@{pair.b}</strong></div>
                  <div className="compare-pair__metrics">
                    <span><small>Seguidores em comum</small><strong>{formatNumber(pair.sharedFollowers)}</strong><em>{pair.overlapFollowers}%</em></span>
                    <span><small>Seguindo em comum</small><strong>{formatNumber(pair.sharedFollowing)}</strong><em>{pair.overlapFollowing}%</em></span>
                    <span><small>Mútuos em comum</small><strong>{formatNumber(pair.sharedMutuals)}</strong><em>{pair.overlapMutuals}%</em></span>
                  </div>
                </article>
              ))}
            </div>
          </section>

          <section className="compare-section">
            <header className="compare-section__head">
              <div><h3>Audiência em comum</h3><span>{audience?.total ?? 0} pessoas aparecem em 2 ou mais perfis selecionados.</span></div>
              <label className="activity-search compare-audience-search"><Search size={14} /><input value={query} data-privacy-handle onChange={(event) => setQuery(event.target.value)} placeholder="Buscar @..." aria-label="Buscar na audiência" /></label>
            </header>
            <div className="compare-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={tab === 'followers'} className={tab === 'followers' ? 'is-active' : ''} onClick={() => setTab('followers')}>Seguidores <span>{result.shared.followers.total}</span></button>
              <button type="button" role="tab" aria-selected={tab === 'following'} className={tab === 'following' ? 'is-active' : ''} onClick={() => setTab('following')}>Seguindo <span>{result.shared.following.total}</span></button>
              <button type="button" role="tab" aria-selected={tab === 'mutuals'} className={tab === 'mutuals' ? 'is-active' : ''} onClick={() => setTab('mutuals')}>Mútuos <span>{result.shared.mutuals.total}</span></button>
            </div>
            {result.handles.length > 2 && (
              <p className="compare-footnote">
                Em todos os {result.handles.length}: {result.sharedAll.followers.length} seguidores · {result.sharedAll.following.length} seguindo · {result.sharedAll.mutuals.length} mútuos.
              </p>
            )}
            {filteredAudience.length === 0 ? (
              <div className="compare-empty">Nenhuma pessoa em comum nesse recorte.</div>
            ) : (
              <div className="compare-audience-list">
                {filteredAudience.map((entry) => (
                  <div className="compare-audience-row" key={entry.handle}>
                    <span className="compare-audience-row__handle">@{entry.handle}</span>
                    <span className="compare-audience-row__profiles">
                      {entry.profiles.map((handle) => <span key={handle} title={`@${handle}`}>{profileLabel(handle)}</span>)}
                    </span>
                    <span className="compare-audience-row__count">{entry.profiles.length}/{result.profiles.length}</span>
                  </div>
                ))}
              </div>
            )}
            {audience?.truncated && <p className="compare-footnote">Mostrando os primeiros {audience.entries.length} de {audience.total}. Refine a busca para achar alguém.</p>}
          </section>

          <section className="compare-section">
            <header><h3>Exclusivos</h3><span>Quem aparece só na audiência de um dos perfis selecionados.</span></header>
            <div className="compare-unique">
              {result.profiles.map((profile) => (
                <article className="compare-unique-card" key={profile.handle}>
                  <header><span className="compare-profile__avatar">{profileLabel(profile.handle)}</span><strong>@{profile.handle}</strong></header>
                  <div className="compare-unique-group">
                    <span>Seguidores exclusivos <em>{formatNumber(result.unique.followers[profile.handle]?.length ?? 0)}</em></span>
                    <p>{result.unique.followers[profile.handle]?.map((handle) => `@${handle}`).join(', ') || '—'}</p>
                  </div>
                  <div className="compare-unique-group">
                    <span>Seguindo exclusivos <em>{formatNumber(result.unique.following[profile.handle]?.length ?? 0)}</em></span>
                    <p>{result.unique.following[profile.handle]?.map((handle) => `@${handle}`).join(', ') || '—'}</p>
                  </div>
                </article>
              ))}
            </div>
          </section>

          <p className="compare-footnote"><ArrowUpRight size={12} /> Comparação feita com a verificação completa mais recente de cada perfil.</p>
        </div>
      )}
    </div>
  )
}
