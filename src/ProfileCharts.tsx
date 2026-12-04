import { useMemo, useState } from 'react'
import { TrendingUp } from 'lucide-react'
import type { ProfileHistory, ProfileHistoryPoint } from './history'

const RANGES = [
  { value: 30, label: '30 dias' },
  { value: 90, label: '90 dias' },
  { value: 0, label: 'Tudo' },
]

function formatNumber(value: number): string {
  return value.toLocaleString('pt-BR')
}

function formatDate(value: number): string {
  return new Date(value).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
}

function LineChart({ series }: { series: ProfileHistoryPoint[] }) {
  const width = 680
  const height = 220
  const padding = { top: 18, right: 54, bottom: 26, left: 42 }
  const values = series.flatMap((point) => [point.followers, point.following, point.mutuals])
  const max = Math.max(1, ...values)
  const innerWidth = width - padding.left - padding.right
  const innerHeight = height - padding.top - padding.bottom
  const xAt = (index: number) => padding.left + (series.length <= 1 ? innerWidth / 2 : (index / (series.length - 1)) * innerWidth)
  const yAt = (value: number) => padding.top + innerHeight - (value / max) * innerHeight
  const path = (key: 'followers' | 'following' | 'mutuals') => series.map((point, index) => `${index === 0 ? 'M' : 'L'} ${xAt(index).toFixed(1)} ${yAt(point[key]).toFixed(1)}`).join(' ')
  const lines = [
    { key: 'followers' as const, label: 'Seguidores', color: '#2f6a4a' },
    { key: 'following' as const, label: 'Seguindo', color: '#b04f3c' },
    { key: 'mutuals' as const, label: 'Mútuos', color: '#b58a4c' },
  ]
  const last = series.at(-1)

  return (
    <div className="chart-block">
      <div className="chart-block__head">
        <h4>Crescimento</h4>
        <div className="chart-legend">
          {lines.map((line) => <span key={line.key}><i style={{ background: line.color }} />{line.label}</span>)}
        </div>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="chart-svg" role="img" aria-label="Evolução de seguidores, seguindo e mútuos">
        {[0, 1, 2, 3, 4].map((step) => {
          const value = (max / 4) * step
          const y = yAt(value)
          return (
            <g key={step}>
              <line x1={padding.left} x2={width - padding.right} y1={y} y2={y} stroke="#eceef0" strokeWidth="1" />
              <text x={padding.left - 8} y={y + 3} textAnchor="end" className="chart-axis">{Math.round(value)}</text>
            </g>
          )
        })}
        <text x={padding.left} y={height - 6} className="chart-axis">{formatDate(series[0].capturedAt)}</text>
        <text x={width - padding.right} y={height - 6} textAnchor="end" className="chart-axis">{formatDate(series[series.length - 1].capturedAt)}</text>
        {lines.map((line) => (
          <g key={line.key}>
            <path d={path(line.key)} fill="none" stroke={line.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
            {series.map((point, index) => (
              <circle key={point.capturedAt} cx={xAt(index)} cy={yAt(point[line.key])} r="3" fill={line.color} stroke="#fff" strokeWidth="1.4">
                <title>{`${line.label} · ${formatDate(point.capturedAt)}: ${formatNumber(point[line.key])}`}</title>
              </circle>
            ))}
            {last && <text x={width - padding.right + 8} y={yAt(last[line.key]) + 3} fill={line.color} className="chart-axis chart-axis--strong">{formatNumber(last[line.key])}</text>}
          </g>
        ))}
      </svg>
    </div>
  )
}

function ChurnChart({ series }: { series: ProfileHistoryPoint[] }) {
  const points = series.slice(1)
  const width = 680
  const height = 190
  const padding = { top: 20, right: 20, bottom: 28, left: 42 }
  const innerWidth = width - padding.left - padding.right
  const innerHeight = height - padding.top - padding.bottom
  const max = Math.max(1, ...points.flatMap((point) => [point.newFollowers, point.lostFollowers]))
  const slot = innerWidth / Math.max(1, points.length)
  const barWidth = Math.max(4, Math.min(16, slot * 0.32))
  const center = padding.top + innerHeight / 2

  return (
    <div className="chart-block">
      <div className="chart-block__head">
        <h4>Churn de seguidores</h4>
        <div className="chart-legend">
          <span><i style={{ background: '#2f6a4a' }} />entraram</span>
          <span><i style={{ background: '#b04f3c' }} />saíram</span>
        </div>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="chart-svg" role="img" aria-label="Novos e perdidos seguidores por verificação">
        <line x1={padding.left} x2={width - padding.right} y1={center} y2={center} stroke="#d5d7db" strokeWidth="1" />
        <text x={padding.left - 8} y={padding.top + 4} textAnchor="end" className="chart-axis">+{max}</text>
        <text x={padding.left - 8} y={height - padding.bottom} textAnchor="end" className="chart-axis">−{max}</text>
        {points.map((point, index) => {
          const x = padding.left + slot * index + slot / 2
          const up = (point.newFollowers / max) * (innerHeight / 2 - 4)
          const down = (point.lostFollowers / max) * (innerHeight / 2 - 4)
          return (
            <g key={point.capturedAt}>
              <rect x={x - barWidth - 1} y={center - up} width={barWidth} height={Math.max(1, up)} rx="2" fill="#2f6a4a" opacity="0.82">
                <title>{`+${point.newFollowers} em ${formatDate(point.capturedAt)}`}</title>
              </rect>
              <rect x={x + 1} y={center} width={barWidth} height={Math.max(1, down)} rx="2" fill="#b04f3c" opacity="0.82">
                <title>{`−${point.lostFollowers} em ${formatDate(point.capturedAt)}`}</title>
              </rect>
            </g>
          )
        })}
        <text x={padding.left} y={height - 6} className="chart-axis">{formatDate(points[0]?.capturedAt ?? series[0].capturedAt)}</text>
        <text x={width - padding.right} y={height - 6} textAnchor="end" className="chart-axis">{formatDate(points[points.length - 1]?.capturedAt ?? series[series.length - 1].capturedAt)}</text>
      </svg>
    </div>
  )
}

export function ProfileCharts({ history }: { history: ProfileHistory | null }) {
  const [range, setRange] = useState(30)
  const series = useMemo(() => {
    if (!history) return []
    if (range === 0) return history.series
    const since = Date.now() - range * 24 * 60 * 60 * 1000
    return history.series.filter((point) => point.capturedAt >= since)
  }, [history, range])

  if (!history) {
    return (
      <section className="profile-charts profile-charts--empty">
        <span className="spinner spinner--dark" />
        <p>Carregando a evolução do perfil…</p>
      </section>
    )
  }

  if (history.series.length < 2) {
    return (
      <section className="profile-charts profile-charts--empty">
        <TrendingUp size={20} />
        <strong>Ainda não há evolução para mostrar</strong>
        <p>Faça pelo menos duas verificações para ver crescimento e churn.</p>
      </section>
    )
  }

  if (series.length < 2) {
    return (
      <section className="profile-charts">
        <header className="profile-charts__head">
          <div><h3>Evolução do perfil</h3><span>Crescimento e churn das verificações salvas.</span></div>
          <div className="profile-charts__ranges">
            {RANGES.map((item) => <button type="button" key={item.value} className={range === item.value ? 'is-active' : ''} onClick={() => setRange(item.value)}>{item.label}</button>)}
          </div>
        </header>
        <div className="profile-charts__range-empty">Poucas verificações nesse período. Amplie o intervalo.</div>
      </section>
    )
  }

  const first = series[0]
  const last = series[series.length - 1]
  const delta = (before: number, after: number) => {
    const value = after - before
    if (value === 0) return { text: 'sem mudança', tone: 'flat' }
    return { text: `${value > 0 ? '+' : '−'}${formatNumber(Math.abs(value))}`, tone: value > 0 ? 'up' : 'down' }
  }
  const deltas = [
    { label: 'Seguidores', ...delta(first.followers, last.followers) },
    { label: 'Seguindo', ...delta(first.following, last.following) },
    { label: 'Mútuos', ...delta(first.mutuals, last.mutuals) },
  ]

  return (
    <section className="profile-charts">
      <header className="profile-charts__head">
        <div><h3>Evolução do perfil</h3><span>Crescimento e churn das verificações salvas.</span></div>
        <div className="profile-charts__ranges">
          {RANGES.map((item) => <button type="button" key={item.value} className={range === item.value ? 'is-active' : ''} onClick={() => setRange(item.value)}>{item.label}</button>)}
        </div>
      </header>

      <div className="profile-charts__deltas">
        {deltas.map((item) => <span key={item.label}><small>{item.label}</small><strong className={`is-${item.tone}`}>{item.text}</strong><em>no período</em></span>)}
      </div>
      <div className="profile-charts__grid">
        <LineChart series={series} />
        <ChurnChart series={series} />
      </div>
      {history.identity?.formerHandles?.length ? (
        <p className="profile-charts__identity">Já usou: {history.identity.formerHandles.map((handle) => `@${handle}`).join(', ')}.</p>
      ) : null}
    </section>
  )
}
