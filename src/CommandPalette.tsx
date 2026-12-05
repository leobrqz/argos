import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import {
  Activity,
  Archive,
  Briefcase,
  CalendarClock,
  CircleHelp,
  CornerDownLeft,
  GitCompareArrows,
  HardDrive,
  History,
  Loader2,
  Network,
  PlugZap,
  Plus,
  Radar,
  ScanLine,
  Search,
  StickyNote,
  TriangleAlert,
  UserRound,
  Users,
  WandSparkles,
} from 'lucide-react'
import { searchEverything, type SearchResult } from './search'

type Command = {
  id: string
  label: string
  description: string
  group: string
  icon: ReactNode
  action: () => void
}

const PAGE_COMMANDS: Array<{ id: string; view: string; label: string; description: string; icon: ReactNode }> = [
  { id: 'page-overview', view: 'overview', label: 'Painel', description: 'Resumo do perfil ativo', icon: <Activity size={15} /> },
  { id: 'page-profiles', view: 'profiles', label: 'Perfis', description: 'Todos os perfis acompanhados', icon: <Users size={15} /> },
  { id: 'page-graph', view: 'graph', label: 'Grafo', description: 'Mapa de relações', icon: <Network size={15} /> },
  { id: 'page-history', view: 'history', label: 'Histórico', description: 'Verificações e comparações', icon: <History size={15} /> },
  { id: 'page-activity', view: 'activity', label: 'Atividade', description: 'Mudanças globais', icon: <Activity size={15} /> },
  { id: 'page-compare', view: 'compare', label: 'Comparar', description: 'Audiências lado a lado', icon: <GitCompareArrows size={15} /> },
  { id: 'page-alerts', view: 'alerts', label: 'Alertas', description: 'Central de atenção e perigo', icon: <TriangleAlert size={15} /> },
  { id: 'page-radar', view: 'radar', label: 'Radar', description: 'Handles sob observação', icon: <Radar size={15} /> },
  { id: 'page-rules', view: 'rules', label: 'Regras', description: 'Automações de alerta e webhook', icon: <WandSparkles size={15} /> },
  { id: 'page-cases', view: 'cases', label: 'Casos', description: 'Investigações organizadas', icon: <Briefcase size={15} /> },
  { id: 'page-sweeps', view: 'sweeps', label: 'Varreduras', description: 'Agendamentos e webhooks', icon: <CalendarClock size={15} /> },
  { id: 'page-network', view: 'network', label: 'Listas', description: 'Seguidores e seguindo salvos', icon: <Users size={15} /> },
  { id: 'page-archived', view: 'archived', label: 'Arquivados', description: 'Perfis fora do radar', icon: <Archive size={15} /> },
]

export function CommandPalette({
  open,
  accounts,
  onClose,
  onNavigate,
  onOpenProfile,
  onNewScan,
  onOpenData,
  onOpenConnection,
  onOpenHelp,
}: {
  open: boolean
  accounts: string[]
  onClose: () => void
  onNavigate: (view: string) => void
  onOpenProfile: (handle: string) => void
  onNewScan: () => void
  onOpenData: () => void
  onOpenConnection: () => void
  onOpenHelp: () => void
}) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [results, setResults] = useState<SearchResult | null>(null)
  const [loading, setLoading] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const accountSet = useMemo(() => new Set(accounts), [accounts])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setResults(null)
    setActive(0)
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20)
    return () => window.clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (!open) return
    const value = query.trim()
    if (!value) {
      setResults(null)
      setLoading(false)
      return
    }
    setLoading(true)
    const timer = window.setTimeout(() => {
      searchEverything(value)
        .then((data) => { setResults(data); setActive(0) })
        .catch(() => setResults(null))
        .finally(() => setLoading(false))
    }, 160)
    return () => window.clearTimeout(timer)
  }, [open, query])

  const commands = useMemo<Command[]>(() => {
    const navigate = (view: string) => { onNavigate(view); onClose() }
    const pages = PAGE_COMMANDS.map((page) => ({
      id: page.id,
      label: page.label,
      description: page.description,
      group: 'Ir para',
      icon: page.icon,
      action: () => navigate(page.view),
    }))
    const actions: Command[] = [
      { id: 'action-scan', label: 'Nova verificação', description: 'Verificar um perfil agora', group: 'Ações', icon: <ScanLine size={15} />, action: () => { onNewScan(); onClose() } },
      { id: 'action-sweep', label: 'Nova varredura', description: 'Criar um roteiro agendado', group: 'Ações', icon: <Plus size={15} />, action: () => navigate('sweeps') },
      { id: 'action-data', label: 'Dados e backup', description: 'Exportar, restaurar ou remover perfis', group: 'Ações', icon: <HardDrive size={15} />, action: () => { onOpenData(); onClose() } },
      { id: 'action-connection', label: 'Conexão', description: 'Sessão do Instagram', group: 'Ações', icon: <PlugZap size={15} />, action: () => { onOpenConnection(); onClose() } },
      { id: 'action-help', label: 'Ajuda', description: 'Como o Argos funciona', group: 'Ações', icon: <CircleHelp size={15} />, action: () => { onOpenHelp(); onClose() } },
    ]
    const all = [...pages, ...actions]
    const value = query.trim().toLowerCase()
    if (!value) return all
    return all.filter((command) => command.label.toLowerCase().includes(value) || command.description.toLowerCase().includes(value))
  }, [onClose, onNavigate, onNewScan, onOpenConnection, onOpenData, onOpenHelp, query])

  const dynamic = useMemo<Command[]>(() => {
    if (!results) return []
    const list: Command[] = []
    for (const profile of results.profiles) {
      list.push({
        id: `profile-${profile.handle}`,
        label: `@${profile.handle}`,
        description: `Perfil monitorado${profile.followersCount === null ? '' : ` · ${profile.followersCount.toLocaleString('pt-BR')} seguidores`}${profile.alertLevel ? ` · alerta de ${profile.alertLevel === 'danger' ? 'perigo' : 'atenção'}` : ''}`,
        group: 'Perfis',
        icon: <UserRound size={15} />,
        action: () => { onOpenProfile(profile.handle); onClose() },
      })
    }
    for (const note of results.notes) {
      list.push({
        id: `note-${note.handle}`,
        label: `@${note.handle}`,
        description: note.note ? `Nota: ${note.note.slice(0, 90)}` : `Nota com tags: ${note.tags.join(', ')}`,
        group: 'Notas',
        icon: <StickyNote size={15} />,
        action: () => {
          if (accountSet.has(note.handle)) onOpenProfile(note.handle)
          else window.open(`https://www.instagram.com/${encodeURIComponent(note.handle)}/`, '_blank', 'noreferrer')
          onClose()
        },
      })
    }
    for (const alert of results.alerts) {
      list.push({
        id: `alert-${alert.handle}`,
        label: `@${alert.handle}`,
        description: `${alert.level === 'danger' ? 'Perigo' : 'Atenção'}${alert.reason ? ` · ${alert.reason}` : ' · sem motivo'}`,
        group: 'Alertas',
        icon: <TriangleAlert size={15} />,
        action: () => { onNavigate('alerts'); onClose() },
      })
    }
    for (const radar of results.radar) {
      list.push({
        id: `radar-${radar.handle}`,
        label: `@${radar.handle}`,
        description: radar.note ? `Radar: ${radar.note}` : `No radar${radar.enabled ? '' : ' · pausado'}`,
        group: 'Radar',
        icon: <Radar size={15} />,
        action: () => { onNavigate('radar'); onClose() },
      })
    }
    return list
  }, [accountSet, onClose, onNavigate, onOpenProfile, results])

  const items = useMemo(() => [...commands, ...dynamic], [commands, dynamic])

  useEffect(() => {
    if (active >= items.length) setActive(Math.max(0, items.length - 1))
  }, [active, items.length])

  if (!open) return null

  const run = (command: Command | undefined) => {
    if (!command) return
    command.action()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((current) => items.length === 0 ? 0 : (current + 1) % items.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((current) => items.length === 0 ? 0 : (current - 1 + items.length) % items.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      run(items[active])
    } else if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    }
  }

  let lastGroup = ''

  return (
    <div className="palette-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Busca global">
        <div className="palette__search">
          <Search size={17} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => { setQuery(event.target.value); setActive(0) }}
            onKeyDown={handleKeyDown}
            placeholder="Buscar página, perfil, nota, alerta ou radar…"
            aria-label="Busca global"
            autoComplete="off"
          />
          {loading && <Loader2 size={15} className="sweep-spin" />}
          <kbd>esc</kbd>
        </div>

        <div className="palette__list">
          {items.length === 0 ? (
            <p className="palette__empty">{loading ? 'Buscando…' : 'Nada encontrado.'}</p>
          ) : items.map((command, index) => {
            const showGroup = command.group !== lastGroup
            lastGroup = command.group
            return (
              <div key={command.id}>
                {showGroup && <span className="palette__group">{command.group}</span>}
                <button
                  type="button"
                  className={`palette__item ${index === active ? 'is-active' : ''}`}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => run(command)}
                >
                  <span className="palette__icon">{command.icon}</span>
                  <span className="palette__main"><strong>{command.label}</strong><small>{command.description}</small></span>
                  {index === active && <CornerDownLeft size={13} className="palette__enter" />}
                </button>
              </div>
            )
          })}
        </div>

        <footer className="palette__footer">
          <span><kbd>↑</kbd><kbd>↓</kbd> navegar</span>
          <span><kbd>↵</kbd> abrir</span>
          <span><kbd>Ctrl</kbd> + <kbd>K</kbd> fechar</span>
        </footer>
      </div>
    </div>
  )
}
