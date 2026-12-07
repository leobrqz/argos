import { useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { KeyboardEvent, ReactNode } from 'react'
import {
  Activity,
  ArrowDownLeft,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Archive,
  Briefcase,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Download,
  Eye,
  EyeOff,
  GitCompareArrows,
  HardDrive,
  History,
  Info,
  KeyRound,
  Lock,
  Network,
  PlugZap,
  Plus,
  RefreshCw,
  Radar,
  Rss,
  ScanLine,
  Search,
  ShieldCheck,
  Star,
  Trash2,
  TriangleAlert,
  UserRound,
  Users,
  UsersRound,
  WandSparkles,
  WifiOff,
  X,
} from 'lucide-react'
import {
  createBackup,
  loadAccountData,
  removeAccount,
  restoreBackup,
  saveSnapshot,
  addManualProfile,
  loadSnapshotLists,
  addFavorite,
  removeFavorite,
  loadFavorites,
  loadFlagged,
  flagProfile,
  unflagProfile,
  archiveProfile,
  unarchiveProfile,
  loadArchived,
  type ProfileAccount,
  type Snapshot,
  type SnapshotLists,
} from './db'
import { normalizeHandle } from './relationships'
import { parseInstagramExportFiles, validateImportProfile } from './instagram-export'
import { compareSnapshots } from './diff'
import { GraphPage } from './GraphPage'
import { SweepsPage } from './SweepsPage'
import { ActivityPage } from './ActivityPage'
import { ComparePage } from './ComparePage'
import { AlertsPage } from './AlertsPage'
import { RadarPage } from './RadarPage'
import { RulesPage } from './RulesPage'
import { CasesPage } from './CasesPage'
import { ProfileCharts } from './ProfileCharts'
import { CommandPalette } from './CommandPalette'
import { PrivacyMasker } from './PrivacyMasker'
import { UpdateDialog } from './UpdateDialog'
import { useUpdates } from './useUpdates'
import { PRIVACY_KEY, readPrivacyMode } from './privacy'
import { loadProfileHistory, type ProfileHistory } from './history'
import { loadCoverage, type CoverageSuggestion } from './coverage'
import {
  ApiError,
  clearManualConnection,
  detectConnection,
  getConnection,
  getScan,
  saveManualConnection,
  startScan,
  type ConnectionStatus,
  type ScanProgress,
} from './api'

type View = 'overview' | 'profiles' | 'archived' | 'graph' | 'history' | 'activity' | 'compare' | 'alerts' | 'radar' | 'rules' | 'cases' | 'sweeps' | 'network'
type Notice = { kind: 'success' | 'error' | 'info'; message: string }
const numberFormatter = new Intl.NumberFormat('pt-BR')
const initialProgress: ScanProgress = { stage: 'starting', followers: 0, following: 0, message: 'Preparando a verificação…' }
const initialConnection: ConnectionStatus = {
  connected: false,
  source: null,
  browserName: null,
  expiresAt: null,
  cookieCount: 0,
  message: 'Procurando uma sessão do Instagram neste computador…',
}
const dateFormatter = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' })
const dateTimeFormatter = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
})
const shortDateTimeFormatter = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
})

function formatDate(timestamp: number): string {
  return dateFormatter.format(new Date(timestamp))
}

function formatDateTime(timestamp: number): string {
  return dateTimeFormatter.format(new Date(timestamp))
}

function formatShortDateTime(timestamp: number): string {
  return shortDateTimeFormatter.format(new Date(timestamp))
}

function count(value: number): string {
  return numberFormatter.format(value)
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

function dayKey(timestamp: number): string {
  const date = new Date(timestamp)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function formatExpiry(timestamp: number | null): string {
  if (!timestamp) return 'sem data de expiração'
  return dateFormatter.format(new Date(timestamp))
}

function saveBlob(filename: string, content: Blob): void {
  const url = URL.createObjectURL(content)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function useDialogFocus(isOpen: boolean) {
  const ref = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (!isOpen) return
    const dialog = ref.current
    if (!dialog) return
    const target = dialog.querySelector<HTMLElement>('[autofocus]:not([disabled]), input:not([type="hidden"]):not([disabled])')
    ;(target ?? dialog).focus()
  }, [isOpen])
  return ref
}

function IconButton({
  children,
  label,
  onClick,
  className = '',
}: {
  children: ReactNode
  label: string
  onClick: () => void
  className?: string
}) {
  return <button aria-label={label} title={label} className={`icon-button ${className}`} onClick={onClick}>{children}</button>
}

function trapDialogKeys(event: KeyboardEvent<HTMLElement>, onClose: () => void): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    onClose()
    return
  }
  if (event.key !== 'Tab') return

  const focusable = [...event.currentTarget.querySelectorAll<HTMLElement>(
    'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
  )]
  if (focusable.length === 0) return
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

function ChangeGroup({
  title,
  icon,
  entries,
  tone,
  emptyLabel,
}: {
  title: string
  icon: ReactNode
  entries: string[]
  tone: 'positive' | 'negative' | 'neutral'
  emptyLabel: string
}) {
  const listRef = useRef<HTMLDivElement>(null)
  const rowVirtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => 30,
    overscan: 8,
  })

  return (
    <section className={`change-group change-group--${tone}`}>
      <div className="change-group__heading">
        <span className="change-group__icon">{icon}</span>
        <h3>{title}</h3>
        <span className="change-count">{count(entries.length)}</span>
      </div>
      {entries.length === 0 ? (
        <p className="change-empty">{emptyLabel}</p>
      ) : (
        <div className="change-list-viewport" ref={listRef}>
          <ul className="change-list" style={{ height: rowVirtualizer.getTotalSize() }}>
            {rowVirtualizer.getVirtualItems().map((virtualRow) => (
              <li key={entries[virtualRow.index]} style={{ transform: `translateY(${virtualRow.start}px)` }}>
                <span className="change-marker" />@{entries[virtualRow.index]}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

function SnapshotMetric({
  label,
  value,
  change,
}: {
  label: string
  value: number
  change?: number
}) {
  const delta = change === undefined
    ? 'Referência inicial'
    : change === 0
      ? 'Sem mudança desde a última'
      : `${change > 0 ? '+' : '−'}${count(Math.abs(change))} desde a última`
  return (
    <article className="metric-panel">
      <span className="metric-label">{label}</span>
      <strong className="metric-value">{count(value)}</strong>
      <span className={`metric-delta ${change === undefined ? '' : change > 0 ? 'is-up' : change < 0 ? 'is-down' : ''}`}>{delta}</span>
    </article>
  )
}

function EmptyWorkspace({
  onScan,
  connection,
  onOpenConnection,
  title = 'Nenhuma verificação ainda',
  description = 'Leia seguidores e seguindo de um perfil do Instagram. As listas ficam salvas neste computador e são comparadas a cada nova verificação.',
}: {
  onScan: () => void
  connection: ConnectionStatus
  onOpenConnection: () => void
  title?: string
  description?: string
}) {
  return (
    <section className="empty-workspace">
      <img className="empty-workspace__logo" src="/argos-logo.svg" alt="" aria-hidden="true" draggable={false} />
      <h2>{title}</h2>
      <p>{description}</p>
      <div className="empty-workspace__actions">
        {connection.connected
          ? <button className="button button--accent" onClick={onScan}><Plus size={16} /> Nova verificação</button>
          : <button className="button button--primary" onClick={onOpenConnection}><PlugZap size={15} /> Conectar Instagram</button>}
      </div>
    </section>
  )
}

function SnapshotComparison({
  current,
  previous,
  currentLists,
  previousLists,
  onGoToHistory,
}: {
  current: Snapshot
  previous: Snapshot | undefined
  currentLists: SnapshotLists | undefined
  previousLists: SnapshotLists | undefined
  onGoToHistory: () => void
}) {
  if (!previous) {
    return (
      <section className="comparison-card comparison-card--first">
        <div className="comparison-card__header">
          <div><h2>Variações</h2><p>Esta é a primeira verificação desta conta.</p></div>
        </div>
        <div className="first-capture-note"><Check size={16} /><span>As próximas verificações mostram novos seguidores e mudanças nas listas.</span></div>
      </section>
    )
  }

  if (!currentLists || !previousLists) {
    return <section className="comparison-card comparison-loading"><span className="spinner spinner--large" /><span>Carregando as listas…</span></section>
  }

  const changes = compareSnapshots(currentLists, previousLists)
  const total = changes.newFollowers.length + changes.missingFollowers.length + changes.newFollowing.length + changes.stoppedFollowing.length
  return (
    <section className="comparison-card">
      <div className="comparison-card__header">
        <div><h2>Variações</h2><p><strong>{formatShortDateTime(current.capturedAt)}</strong> comparada a {formatShortDateTime(previous.capturedAt)}</p></div>
        <button className="text-button" onClick={onGoToHistory}>Ver histórico</button>
      </div>
      {total === 0 ? (
        <div className="no-change-state"><span><Check size={16} /></span><div><strong>Nenhuma diferença</strong><p>As duas listas estão iguais.</p></div></div>
      ) : (
        <div className="change-grid">
          <ChangeGroup title="Novos seguidores" icon={<ArrowDownLeft size={15} />} entries={changes.newFollowers} tone="positive" emptyLabel="Nenhum novo seguidor" />
          <ChangeGroup title="Saíram dos seguidores" icon={<ArrowUpRight size={15} />} entries={changes.missingFollowers} tone="negative" emptyLabel="Nenhuma saída" />
          <ChangeGroup title="Passou a seguir" icon={<ArrowUpRight size={15} />} entries={changes.newFollowing} tone="positive" emptyLabel="Nenhum perfil novo" />
          <ChangeGroup title="Deixou de seguir" icon={<ArrowDownLeft size={15} />} entries={changes.stoppedFollowing} tone="negative" emptyLabel="Nenhuma mudança" />
        </div>
      )}
    </section>
  )
}

function ScanDialog({
  isOpen,
  initialHandle,
  onClose,
  onScan,
  onAddManual,
  scanning,
  error,
  progress,
  connection,
  onOpenConnection,
}: {
  isOpen: boolean
  initialHandle: string
  onClose: () => void
  onScan: (handle: string, limit: number) => void
  onAddManual: (handle: string) => void
  scanning: boolean
  error: string
  progress: ScanProgress
  connection: ConnectionStatus
  onOpenConnection: () => void
}) {
  const [handle, setHandle] = useState(initialHandle)
  const [limit, setLimit] = useState(5000)
  const dialogRef = useDialogFocus(isOpen)
  useEffect(() => {
    if (isOpen) setHandle(initialHandle)
  }, [initialHandle, isOpen])
  if (!isOpen) return null

  const normalized = normalizeHandle(handle)
  const invalid = handle.trim().length > 0 && !normalized
  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !scanning) onClose() }}>
      <section ref={dialogRef} tabIndex={-1} className="dialog-card import-dialog" role="dialog" aria-modal="true" aria-labelledby="scan-title" onKeyDown={(event) => trapDialogKeys(event, onClose)}>
        <div className="dialog-header">
          <div><span className="dialog-icon"><ScanLine size={17} /></span><div><h2 id="scan-title">Nova verificação</h2><p>Leia seguidores e seguindo de um perfil do Instagram.</p></div></div>
          <IconButton label="Fechar" onClick={onClose}><X size={18} /></IconButton>
        </div>
        <div className="dialog-content">
          <label className="field-label" htmlFor="profile-handle">Perfil do Instagram</label>
          <div className="handle-input"><span>@</span><input id="profile-handle" data-privacy-handle value={handle} onChange={(event) => setHandle(event.target.value)} placeholder="nasa ou instagram.com/nasa" autoFocus disabled={scanning} /></div>
          <p className="field-hint">Aceita o @, o nome de usuário ou o link completo do perfil.</p>
          {invalid && <p className="field-validation" role="alert">Use de 1 a 30 letras, números, pontos ou sublinhados, ou cole um link do Instagram.</p>}
          <div className="scan-limits">
            <label className="field-label" htmlFor="scan-limit">Limite por lista</label>
            <div className="scan-limit-row">
              <select id="scan-limit" value={limit} onChange={(event) => setLimit(Number(event.target.value))} disabled={scanning}>
                <option value={100}>100 perfis</option>
                <option value={200}>200 perfis</option>
                <option value={300}>300 perfis</option>
                <option value={500}>500 perfis</option>
                <option value={1000}>1.000 perfis</option>
                <option value={5000}>5.000 perfis</option>
                <option value={10000}>10.000 perfis</option>
                <option value={50000}>50.000 perfis</option>
              </select>
              <span>Perfis com mais conexões que o limite serão registrados parcialmente.</span>
            </div>
          </div>
          {normalized && !scanning && !error && (
            <button type="button" className="text-button scan-manual-link" onClick={() => onAddManual(normalized)}>
              <Lock size={13} /> É um perfil privado? Adicionar sem verificar
            </button>
          )}
          {!connection.connected && (
            <div className="session-callout">
              <span className="session-callout__icon"><WifiOff size={16} /></span>
              <div><strong>Conecte sua sessão do Instagram</strong><p>O Argos usa o login já aberto no seu Firefox ou Chrome, sem sair deste computador.</p></div>
              <button className="button button--outline button--small" onClick={onOpenConnection}><PlugZap size={14} /> Conectar</button>
            </div>
          )}
          {scanning && (
            <div className="scan-progress" role="status">
              <div className="scan-progress__top"><span className="spinner spinner--dark" /><strong>{progress.message || 'Preparando a verificação…'}</strong></div>
              <div className="scan-progress__bar"><span /></div>
              <div className="scan-progress__counts">
                <span><strong>{count(progress.followers)}</strong> seguidores lidos</span>
                <span><strong>{count(progress.following)}</strong> seguindo lidos</span>
              </div>
              <p>O Instagram entrega as listas em páginas. Mantenha esta janela aberta até o fim.</p>
            </div>
          )}
          {error && <div className="inline-error" role="alert"><Info size={15} />{error}</div>}
          {error && normalized && !scanning && (
            <div className="manual-profile-callout">
              <span className="manual-profile-callout__icon"><Lock size={16} /></span>
              <div>
                <strong>Perfil privado ou inacessível?</strong>
                <p>Adicione @{normalized} sem importar seguidores e seguindo. Ele fica nos perfis acompanhados e no grafo com um aviso de perfil privado.</p>
              </div>
              <button className="button button--outline button--small" onClick={() => onAddManual(normalized)}><Plus size={14} /> Adicionar mesmo assim</button>
            </div>
          )}
          <details className="inline-help">
            <summary><CircleHelp size={15} /> Como a verificação funciona?</summary>
            <p>O Argos abre o perfil em um navegador local, usando a sessão do Instagram do seu Firefox ou Chrome. Ele pagina as listas de seguidores e seguindo, salva tudo neste computador e compara com a verificação anterior. Nada é publicado e nenhuma ação é feita no perfil.</p>
          </details>
        </div>
        <div className="dialog-footer">
          <div><button className="button button--quiet" onClick={onClose} disabled={scanning}>Cancelar</button><button className="button button--primary" onClick={() => onScan(handle, limit)} disabled={scanning || !normalized || !connection.connected}>{scanning ? <span className="spinner" /> : <ScanLine size={15} />}{scanning ? 'Verificando…' : 'Iniciar verificação'}</button></div>
        </div>
      </section>
    </div>
  )
}

function ConnectionDialog({
  isOpen,
  onClose,
  connection,
  busy,
  error,
  onDetect,
  onSaveManual,
  onClearManual,
}: {
  isOpen: boolean
  onClose: () => void
  connection: ConnectionStatus
  busy: boolean
  error: string
  onDetect: () => void
  onSaveManual: (value: string, csrfToken: string, browser: 'firefox' | 'chrome') => void
  onClearManual: () => void
}) {
  const [manualOpen, setManualOpen] = useState(false)
  const [sessionInput, setSessionInput] = useState('')
  const [csrfToken, setCsrfToken] = useState('')
  const [manualBrowser, setManualBrowser] = useState<'firefox' | 'chrome'>('firefox')
  const dialogRef = useDialogFocus(isOpen)
  useEffect(() => {
    if (isOpen) {
      setManualOpen(false)
      setSessionInput('')
      setCsrfToken('')
      setManualBrowser('firefox')
    }
  }, [isOpen])
  if (!isOpen) return null

  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section ref={dialogRef} tabIndex={-1} className="dialog-card connection-dialog" role="dialog" aria-modal="true" aria-labelledby="connection-title" onKeyDown={(event) => trapDialogKeys(event, onClose)}>
        <div className="dialog-header">
          <div><span className="dialog-icon"><PlugZap size={17} /></span><div><h2 id="connection-title">Conexão com o Instagram</h2><p>Uma sessão local para ler as listas públicas.</p></div></div>
          <IconButton label="Fechar" onClick={onClose}><X size={18} /></IconButton>
        </div>
        <div className="dialog-content">
          <div className={`connection-status ${connection.connected ? 'is-connected' : ''}`}>
            <span className="connection-status__icon">{connection.connected ? <Check size={17} /> : <WifiOff size={17} />}</span>
            <div>
              <strong>{connection.connected ? 'Sessão pronta' : 'Sessão não encontrada'}</strong>
              <p>{connection.message}</p>
              {connection.connected && <small>{connection.source === 'manual' ? `Sessão manual salva (${connection.browserName ?? 'Firefox'}) · sem data de expiração` : `Lida do ${connection.browserName ?? (connection.source === 'firefox' ? 'Firefox' : 'Chrome')} · expira em ${formatExpiry(connection.expiresAt)}`}</small>}
            </div>
          </div>
          <div className="connection-actions">
            <button className="button button--primary button--small" onClick={onDetect} disabled={busy}>{busy ? <span className="spinner" /> : <RefreshCw size={14} />} Verificar navegadores de novo</button>
            {connection.source === 'manual' && <button className="button button--quiet button--small" onClick={onClearManual} disabled={busy}>Remover sessão manual</button>}
          </div>
          <div className="connection-steps">
            <h3>Como conectar</h3>
            <ol>
              <li><span>1</span><p>Abra o <strong>instagram.com no Firefox ou Chrome</strong> e confirme que você está logado.</p></li>
              <li><span>2</span><p>Volte aqui e clique em <strong>Verificar navegadores de novo</strong>. O Argos lê o cookie de sessão local do Firefox ou do Chrome/Chromium.</p></li>
              <li><span>3</span><p>Se preferir, cole o <strong>sessionid</strong> manualmente abaixo.</p></li>
            </ol>
          </div>
          <button type="button" className="text-button connection-manual-toggle" onClick={() => setManualOpen((value) => !value)}><KeyRound size={14} /> {manualOpen ? 'Ocultar sessão manual' : 'Usar sessionid manualmente'}</button>
          {manualOpen && (
            <div className="manual-session">
              <label className="field-label" htmlFor="manual-cookie">Cookie ou sessionid <span>opcional</span></label>
              <div className="handle-input"><KeyRound size={14} /><input id="manual-cookie" type="password" value={sessionInput} onChange={(event) => setSessionInput(event.target.value)} placeholder="sessionid=... ou só o valor" autoComplete="off" disabled={busy} /></div>
              <label className="field-label" htmlFor="manual-csrf">csrftoken <span>opcional</span></label>
              <div className="handle-input"><KeyRound size={14} /><input id="manual-csrf" value={csrfToken} onChange={(event) => setCsrfToken(event.target.value)} placeholder="token do cookie" autoComplete="off" disabled={busy} /></div>
              <label className="field-label" htmlFor="manual-browser">Navegador da verificação</label>
              <div className="handle-input"><PlugZap size={14} /><select id="manual-browser" value={manualBrowser} onChange={(event) => setManualBrowser(event.target.value === 'chrome' ? 'chrome' : 'firefox')} disabled={busy}><option value="firefox">Firefox</option><option value="chrome">Chrome/Chromium</option></select></div>
              <p className="field-hint">Fica salvo só em <code>data/session.json</code>, neste computador. Você pode apagar quando quiser.</p>
              <button className="button button--outline button--small" onClick={() => onSaveManual(sessionInput, csrfToken, manualBrowser)} disabled={busy || !sessionInput.trim()}>Salvar sessão manual</button>
            </div>
          )}
          {error && <div className="inline-error" role="alert"><Info size={15} />{error}</div>}
          <p className="connection-footnote"><Info size={13} /> O Instagram pode limitar listas muito grandes ou leituras muito frequentes. Use com moderação. Perfis privados só aparecem se a conta conectada já os seguir.</p>
        </div>
        <div className="dialog-footer"><div><button className="button button--primary" onClick={onClose}>Fechar</button></div></div>
      </section>
    </div>
  )
}

function HelpDialog({
  isOpen,
  onClose,
  onOpenConnection,
}: {
  isOpen: boolean
  onClose: () => void
  onOpenConnection: () => void
}) {
  const dialogRef = useDialogFocus(isOpen)
  if (!isOpen) return null
  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section ref={dialogRef} tabIndex={-1} className="dialog-card help-dialog" role="dialog" aria-modal="true" aria-labelledby="help-title" onKeyDown={(event) => trapDialogKeys(event, onClose)}>
        <div className="dialog-header">
          <div><span className="dialog-icon"><CircleHelp size={17} /></span><div><h2 id="help-title">Como funciona</h2><p>Uma verificação local, sem arquivos.</p></div></div>
          <IconButton label="Fechar" onClick={onClose}><X size={18} /></IconButton>
        </div>
        <div className="dialog-content">
          <div className="connection-steps">
            <ol>
              <li><span>1</span><p>Mantenha a sessão do Instagram ativa no <strong>Firefox ou Chrome</strong>. O Argos lê o cookie local, só neste computador.</p></li>
              <li><span>2</span><p>Informe um <strong>@ ou link de perfil público</strong> e escolha o limite por lista.</p></li>
              <li><span>3</span><p>As listas são salvas neste computador e comparadas com a <strong>verificação anterior</strong>. Nada é publicado.</p></li>
            </ol>
          </div>
          <p className="connection-footnote"><Info size={13} /> Perfis privados só aparecem se a conta conectada já os seguir. O Instagram pode limitar listas muito grandes.</p>
          <p className="connection-footnote"><EyeOff size={13} /> No <strong>modo privacidade</strong>, todos os @ exibidos na interface são censurados para prints. Os números continuam visíveis, e o modo fica salvo neste navegador.</p>
        </div>
        <div className="dialog-footer"><div><button className="button button--quiet" onClick={onOpenConnection}><PlugZap size={14} /> Conexão</button><button className="button button--primary" onClick={onClose}>Entendi</button></div></div>
      </section>
    </div>
  )
}

function DataDialog({
  isOpen,
  onClose,
  onExport,
  onRestoreFile,
  onImportExport,
  onRemove,
  activeHandle,
  snapshotCount,
  accountsCount,
  backupInputRef,
}: {
  isOpen: boolean
  onClose: () => void
  onExport: () => void
  onRestoreFile: (file: File) => void
  onImportExport: (handle: string, data: import('./relationships').ParsedRelationships) => Promise<void>
  onRemove: () => void
  activeHandle: string
  snapshotCount: number
  accountsCount: number
  backupInputRef: React.RefObject<HTMLInputElement | null>
}) {
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [exportFiles, setExportFiles] = useState<File[]>([])
  const [exportData, setExportData] = useState<import('./relationships').ParsedRelationships | null>(null)
  const [exportHandle, setExportHandle] = useState('')
  const [exportError, setExportError] = useState('')
  const [exportBusy, setExportBusy] = useState(false)
  const exportSelectionVersion = useRef(0)
  const dialogRef = useDialogFocus(isOpen)
  const normalizedExportHandle = normalizeHandle(exportHandle)
  useEffect(() => { if (isOpen) { setConfirmRemove(false); setExportFiles([]); setExportData(null); setExportHandle(''); setExportError('') } }, [isOpen])
  const selectExportFiles = async (files: File[]) => {
    const version = ++exportSelectionVersion.current
    setExportFiles(files)
    setExportData(null)
    setExportError('')
    if (!files.length) return
    try {
      const parsed = await parseInstagramExportFiles(files)
      if (version === exportSelectionVersion.current) setExportData(parsed)
    } catch (error) {
      if (version === exportSelectionVersion.current) setExportError(error instanceof Error ? error.message : 'Não consegui ler estes arquivos.')
    }
  }
  const importExport = async () => {
    try {
      if (!exportData) throw new Error('Selecione arquivos JSON válidos antes de continuar.')
      if (exportBusy) throw new Error('Aguarde o fim da importação atual.')
      await onImportExport(validateImportProfile(exportHandle), exportData)
    } catch (error) { setExportError(error instanceof Error ? error.message : 'Não consegui importar esta exportação.') }
  }
  if (!isOpen) return null
  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section ref={dialogRef} tabIndex={-1} className="dialog-card data-dialog" role="dialog" aria-modal="true" aria-labelledby="data-title" onKeyDown={(event) => trapDialogKeys(event, onClose)}>
        <div className="dialog-header">
          <div><span className="dialog-icon"><HardDrive size={17} /></span><div><h2 id="data-title">Dados e backup</h2><p>Perfis, verificações e listas neste computador.</p></div></div>
          <IconButton label="Fechar" onClick={onClose}><X size={18} /></IconButton>
        </div>
        <div className="dialog-content">
          <div className="storage-summary"><div><span>Perfis</span><strong>{count(accountsCount)}</strong></div><div><span>Verificações guardadas</span><strong>{count(snapshotCount)}</strong></div></div>
          <div className="data-explanation"><ShieldCheck size={17} /><p>Os dados ficam em <code>data/argos.db</code>, neste computador. As listas não são enviadas para outro serviço. Exporte um backup antes de trocar de computador ou limpar os dados locais.</p></div>
          <label className="backup-upload">
            <Archive size={17} /><span><strong>Restaurar um backup</strong><small>Adiciona ao histórico atual sem substituir os dados.</small></span><input ref={backupInputRef} type="file" accept=".json,application/json" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) onRestoreFile(file); event.target.value = '' }} /><span className="backup-upload__action">Escolher</span>
          </label>
          <section className="instagram-import" aria-labelledby="instagram-import-title">
            <h3 id="instagram-import-title">Importar exportação oficial do Instagram</h3>
            <p>Selecione os JSON de seguidores e seguindo baixados da sua própria conta. Para listas divididas, selecione todas as partes (followers_1.json, followers_2.json etc.); o Argos aponta partes com lacunas.</p>
            <label className="sweep-field"><span>Perfil dono dos dados</span><input value={exportHandle} data-privacy-handle onChange={(event) => setExportHandle(event.target.value)} placeholder="@seu_perfil" autoComplete="off" /></label>
            {exportHandle.trim() && !normalizedExportHandle && <p className="form-error" role="alert">Digite um @ válido para identificar esta conta.</p>}
            {!exportHandle.trim() && exportData && <p className="form-error" role="alert">Informe o @ dono dos dados para habilitar a confirmação.</p>}
            <label className="backup-upload"><Archive size={17} /><span><strong>Arquivos JSON</strong><small>{exportFiles.length ? `${exportFiles.length} arquivo(s) selecionado(s)` : 'followers_1…N.json e following.json · até 25 MB cada'}</small></span><input type="file" accept=".json,application/json" multiple onChange={(event) => { void selectExportFiles(Array.from(event.target.files ?? [])); event.target.value = '' }} /><span className="backup-upload__action">Escolher</span></label>
            {exportError && <p className="form-error" role="alert">{exportError}</p>}
            {exportData && <p className="import-preview" role="status">Prévia de @{normalizedExportHandle ?? '…'} · {count(exportData.followers.length)} seguidores · {count(exportData.following.length)} seguindo. Duplicados removidos.</p>}
            <button className="button button--primary" type="button" disabled={!exportData || !normalizedExportHandle || exportBusy} onClick={() => { setExportBusy(true); void importExport().finally(() => setExportBusy(false)) }}>{exportBusy ? 'Importando…' : 'Confirmar importação'}</button>
          </section>
          {activeHandle && <div className="remove-profile-row"><div><strong>Apagar @{activeHandle}</strong><span>Remove este perfil e todas as verificações dele.</span></div>{confirmRemove ? <div className="confirm-actions"><button className="button button--quiet button--small" onClick={() => setConfirmRemove(false)}>Cancelar</button><button className="button button--danger button--small" onClick={onRemove}>Apagar histórico</button></div> : <button className="button button--quiet button--small" onClick={() => setConfirmRemove(true)}><Trash2 size={14} /> Apagar</button>}</div>}
        </div>
        <div className="dialog-footer"><div><button className="button button--quiet" onClick={onClose}>Fechar</button><button className="button button--primary" onClick={onExport}><Download size={15} /> Baixar backup</button></div></div>
      </section>
    </div>
  )
}

function Overview({
  latest,
  previous,
  account,
  latestLists,
  previousLists,
  history,
  onGoToHistory,
  onScan,
  connection,
  onOpenConnection,
}: {
  latest: Snapshot | undefined
  previous: Snapshot | undefined
  account?: ProfileAccount
  latestLists: SnapshotLists | undefined
  previousLists: SnapshotLists | undefined
  history: ProfileHistory | null
  onGoToHistory: () => void
  onScan: () => void
  connection: ConnectionStatus
  onOpenConnection: () => void
}) {
  const privateCallout = account?.private ? (
    <div className="private-profile-callout">
      <span className="private-profile-callout__icon"><Lock size={17} /></span>
      <div>
        <strong>Perfil privado</strong>
        <p>{latest ? 'Os dados salvos podem estar desatualizados; novas verificações podem falhar enquanto a conta continuar privada.' : 'Adicionado manualmente. Seguidores e seguindo não foram importados; ele aparece no grafo como ponto de referência e fica salvo nos perfis acompanhados.'}</p>
      </div>
    </div>
  ) : null
  if (!latest) {
    return (
      <div className="overview-page">
        {privateCallout}
        <EmptyWorkspace
          onScan={onScan}
          connection={connection}
          onOpenConnection={onOpenConnection}
          title={account?.private ? 'Perfil privado sem dados' : undefined}
          description={account?.private ? 'O @ já está nos perfis acompanhados e no grafo. Se a conta liberar acesso, faça uma verificação para importar seguidores e seguindo.' : undefined}
        />
      </div>
    )
  }
  const followerChange = previous ? latest.followersCount - previous.followersCount : undefined
  const followingChange = previous ? latest.followingCount - previous.followingCount : undefined
  return (
    <div className="overview-page">
      {privateCallout}
      <div className="metrics-strip">
        <SnapshotMetric label="Seguidores" value={latest.followersCount} change={followerChange} />
        <SnapshotMetric label="Seguindo" value={latest.followingCount} change={followingChange} />
        <article className="metric-panel metric-panel--date">
          <span className="metric-label">Última verificação</span>
          <strong className="metric-date">{formatDate(latest.capturedAt)}</strong>
          <span className="metric-delta">{new Date(latest.capturedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
        </article>
      </div>
      {(latest.truncated || latest.limitedByInstagram) && (
        <div className="scan-limit-note"><Info size={15} /><div><strong>Listas parciais</strong><p>{latest.limitedByInstagram ? 'O Instagram limitou quantos perfis desta conta podem ser vistos.' : 'O Instagram não devolveu todos os perfis desta conta ou o limite escolhido foi atingido.'} Tente verificar de novo ou aumente o limite.</p></div></div>
      )}
      <SnapshotComparison current={latest} previous={previous} currentLists={latestLists} previousLists={previousLists} onGoToHistory={onGoToHistory} />
      <ProfileCharts history={history} />
    </div>
  )
}

function AlertMark({ className = '' }: { className?: string }) {
  return (
    <span className={`alert-mark ${className}`.trim()} title="Perfil sinalizado para atenção" aria-label="Perfil sinalizado">
      <TriangleAlert size={11} />
    </span>
  )
}

function ProfilesPage({
  accounts,
  snapshots,
  favorites,
  flagged,
  archived,
  onOpenProfile,
  onToggleFavorite,
  onToggleFlag,
  onArchive,
  onOpenArchived,
  onScan,
  onScanProfile,
  connection,
  onOpenConnection,
}: {
  accounts: ProfileAccount[]
  snapshots: Snapshot[]
  favorites: string[]
  flagged: string[]
  archived: string[]
  onOpenProfile: (handle: string) => void
  onToggleFavorite: (handle: string) => void
  onToggleFlag: (handle: string) => void
  onArchive: (handle: string) => void
  onOpenArchived: () => void
  onScan: () => void
  onScanProfile: (handle: string) => void
  connection: ConnectionStatus
  onOpenConnection: () => void
}) {
  const favoriteSet = useMemo(() => new Set(favorites), [favorites])
  const flaggedSet = useMemo(() => new Set(flagged), [flagged])
  const [coverage, setCoverage] = useState<CoverageSuggestion[]>([])
  useEffect(() => {
    if (accounts.length === 0) return
    let cancelled = false
    loadCoverage(6).then((result) => { if (!cancelled) setCoverage(result.suggestions) }).catch(() => { /* sugestões são opcionais */ })
    return () => { cancelled = true }
  }, [accounts.length, snapshots.length])
  const profiles = useMemo(() => accounts.map((account) => {
    const history = snapshots
      .filter((snapshot) => snapshot.accountHandle === account.handle)
      .sort((a, b) => b.capturedAt - a.capturedAt)
    return { account, history, latest: history[0], previous: history[1] }
  }).sort((a, b) => (b.latest?.capturedAt ?? 0) - (a.latest?.capturedAt ?? 0)), [accounts, snapshots])
  const favoriteRows = useMemo(() => favorites.filter((handle) => !archived.includes(handle)).map((handle) => {
    const history = snapshots
      .filter((snapshot) => snapshot.accountHandle === handle)
      .sort((a, b) => b.capturedAt - a.capturedAt)
    return {
      handle,
      account: accounts.find((item) => item.handle === handle),
      latest: history[0],
    }
  }).sort((a, b) => (b.latest?.capturedAt ?? 0) - (a.latest?.capturedAt ?? 0) || a.handle.localeCompare(b.handle)), [accounts, archived, favorites, snapshots])

  if (profiles.length === 0 && favoriteRows.length === 0 && archived.length === 0) {
    return <EmptyWorkspace onScan={onScan} connection={connection} onOpenConnection={onOpenConnection} title="Nenhum perfil acompanhado" description="Faça a primeira verificação ou favorite um perfil para começar a acompanhar." />
  }

  return (
    <div className="profiles-page">
      <div className="profiles-toolbar">
        <span>{count(profiles.length)} {profiles.length === 1 ? 'perfil ativo' : 'perfis ativos'}</span>
        <button className="text-button" onClick={onOpenArchived}><Archive size={14} /> Arquivados{archived.length ? ` (${count(archived.length)})` : ''}</button>
      </div>

      {profiles.length === 0 && favoriteRows.length === 0 ? (
        <div className="profiles-empty-state">
          <strong>Todos os perfis estão arquivados</strong>
          <span>Eles continuam salvos e podem ser desarquivados a qualquer momento.</span>
          <button className="text-button" onClick={onOpenArchived}>Ver arquivados</button>
        </div>
      ) : null}

      {profiles.length > 0 && (
        <div className="profiles-grid">
          {profiles.map(({ account, history, latest, previous }) => {
            const followerDelta = latest && previous ? latest.followersCount - previous.followersCount : null
            const followingDelta = latest && previous ? latest.followingCount - previous.followingCount : null
            const isFavorite = favoriteSet.has(account.handle)
            const isFlagged = flaggedSet.has(account.handle)
            return (
              <article className="profile-card" key={account.handle}>
                <div className="profile-card__top">
                  <span className="profile-card__avatar">{account.handle.slice(0, 1).toUpperCase()}{isFlagged && <AlertMark className="alert-mark--avatar" />}</span>
                  <span className="profile-card__identity">
                    <strong>@{account.handle}{account.private && <Lock size={12} className="profile-private-icon" aria-label="Perfil privado" />}</strong>
                    <small>{account.private ? (latest ? 'Perfil privado · dados podem estar desatualizados' : 'Perfil privado · seguidores e seguindo não importados') : latest ? `Atualizado em ${formatDate(latest.capturedAt)} · ${formatTime(latest.capturedAt)}` : 'Nenhuma verificação ainda'}</small>
                  </span>
                  <div className="profile-card__top-actions">
                    <button className={`profile-alert ${isFlagged ? 'is-active' : ''}`} onClick={() => onToggleFlag(account.handle)} aria-label={isFlagged ? `Remover alerta de @${account.handle}` : `Sinalizar @${account.handle} para atenção`} title={isFlagged ? 'Remover alerta' : 'Sinalizar para atenção'}>
                      <TriangleAlert size={15} />
                    </button>
                    <button className={`profile-star ${isFavorite ? 'is-active' : ''}`} onClick={() => onToggleFavorite(account.handle)} aria-label={isFavorite ? `Remover @${account.handle} dos favoritos` : `Favoritar @${account.handle}`} title={isFavorite ? 'Remover dos favoritos' : 'Favoritar'}>
                      <Star size={16} fill={isFavorite ? 'currentColor' : 'none'} />
                    </button>
                    <button className="profile-archive" onClick={() => onArchive(account.handle)} aria-label={`Arquivar @${account.handle}`} title="Arquivar perfil">
                      <Archive size={15} />
                    </button>
                  </div>
                </div>
                <div className="profile-card__metrics">
                  <span className="profile-metric">
                    <span className="profile-metric__label">Seguidores</span>
                    <strong>{latest ? count(latest.followersCount) : account.private ? '—' : count(0)}</strong>
                    <span className={`profile-metric__delta ${followerDelta === null ? '' : followerDelta > 0 ? 'is-up' : followerDelta < 0 ? 'is-down' : ''}`}>{account.private && !latest ? 'Sem dados importados' : followerDelta === null ? 'Referência inicial' : followerDelta === 0 ? 'Sem mudança' : `${followerDelta > 0 ? '+' : '−'}${count(Math.abs(followerDelta))} desde a última`}</span>
                  </span>
                  <span className="profile-metric">
                    <span className="profile-metric__label">Seguindo</span>
                    <strong>{latest ? count(latest.followingCount) : account.private ? '—' : count(0)}</strong>
                    <span className={`profile-metric__delta ${followingDelta === null ? '' : followingDelta > 0 ? 'is-up' : followingDelta < 0 ? 'is-down' : ''}`}>{account.private && !latest ? 'Sem dados importados' : followingDelta === null ? 'Referência inicial' : followingDelta === 0 ? 'Sem mudança' : `${followingDelta > 0 ? '+' : '−'}${count(Math.abs(followingDelta))} desde a última`}</span>
                  </span>
                </div>
                <div className="profile-card__footer">
                  <span>{count(history.length)} {history.length === 1 ? 'verificação' : 'verificações'}</span>
                  <div className="profile-card__actions">
                    <button className="text-button" onClick={() => onOpenProfile(account.handle)}>Abrir painel <span aria-hidden="true">→</span></button>
                    <button className="button button--outline button--small" onClick={() => onScanProfile(account.handle)}><ScanLine size={14} /> Verificar</button>
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}

      <section className="favorites-section">
        <div className="favorites-head">
          <div><h2>Favoritos</h2><p>Perfis que você marcou para acompanhar de perto.</p></div>
          <span>{count(favorites.length)}</span>
        </div>
        {favoriteRows.length === 0 ? (
          <div className="favorites-empty">Favorite perfis na visualização de uma lista para destacá-los aqui e no grafo.</div>
        ) : (
          <div className="favorites-list">
            {favoriteRows.map(({ handle, account, latest }) => (
              <div className="favorite-row" key={handle}>
                <span className="favorite-row__icon"><Star size={13} fill="currentColor" /></span>
                <span className="favorite-row__handle">@{handle}{flaggedSet.has(handle) && <AlertMark />}</span>
                <span className="favorite-row__meta">{latest ? `Última verificação em ${formatDate(latest.capturedAt)} · ${formatTime(latest.capturedAt)}` : account?.private ? 'Privado · seguidores e seguindo não importados' : account ? 'Salvo nos favoritos' : 'Ainda sem verificação própria'}</span>
                <div className="favorite-row__actions">
                  {account && <button className="text-button" onClick={() => onOpenProfile(handle)}>Abrir painel</button>}
                  <button className="button button--outline button--small" onClick={() => onScanProfile(handle)}><ScanLine size={13} /> Verificar</button>
                  <button className={`icon-button ${flaggedSet.has(handle) ? 'is-alert' : ''}`} onClick={() => onToggleFlag(handle)} aria-label={flaggedSet.has(handle) ? `Remover alerta de @${handle}` : `Sinalizar @${handle} para atenção`} title={flaggedSet.has(handle) ? 'Remover alerta' : 'Sinalizar para atenção'}><TriangleAlert size={15} /></button>
                  <button className="icon-button" onClick={() => onToggleFavorite(handle)} aria-label={`Remover @${handle} dos favoritos`}><Star size={15} fill="currentColor" /></button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {coverage.length > 0 && (
        <section className="coverage-section">
          <div className="coverage-head">
            <div><h2>Cobertura da rede</h2><p>Perfis que podem revelar mais conexões, pontes e comunidades se forem monitorados.</p></div>
            <span>{coverage.length}</span>
          </div>
          <div className="coverage-grid">
            {coverage.map((suggestion) => (
              <article className="coverage-card" key={suggestion.handle}>
                <header>
                  <span className="profile-card__avatar">{suggestion.handle.slice(0, 1).toUpperCase()}</span>
                  <div><strong>@{suggestion.handle}</strong><small>{suggestion.reason}</small></div>
                  <span className="coverage-score">{suggestion.score}</span>
                </header>
                <div className="coverage-anchors">{suggestion.anchors.map((anchor) => <span key={anchor}>@{anchor}</span>)}</div>
                <footer>
                  <button type="button" className="button button--outline button--small" onClick={() => onScanProfile(suggestion.handle)}><ScanLine size={13} /> Verificar</button>
                  <a href={`https://www.instagram.com/${encodeURIComponent(suggestion.handle)}/`} target="_blank" rel="noreferrer" className="text-button">Instagram <ArrowUpRight size={12} /></a>
                </footer>
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

function ArchivedPage({
  archived,
  flagged,
  accounts,
  snapshots,
  onUnarchive,
  onBack,
}: {
  archived: string[]
  flagged: string[]
  accounts: ProfileAccount[]
  snapshots: Snapshot[]
  onUnarchive: (handle: string) => void
  onBack: () => void
}) {
  const flaggedSet = useMemo(() => new Set(flagged), [flagged])
  const rows = archived.map((handle) => {
    const history = snapshots
      .filter((snapshot) => snapshot.accountHandle === handle)
      .sort((a, b) => b.capturedAt - a.capturedAt)
    return {
      handle,
      account: accounts.find((item) => item.handle === handle),
      latest: history[0],
    }
  }).sort((a, b) => a.handle.localeCompare(b.handle))

  return (
    <div className="archived-page">
      <section className="archived-card">
        <div className="archived-head">
          <button className="text-button" onClick={onBack}><ArrowLeft size={14} /> Perfis</button>
          <div><h2>Perfis arquivados</h2><p>{count(rows.length)} {rows.length === 1 ? 'perfil guardado' : 'perfis guardados'} fora do grafo e das relações.</p></div>
        </div>
        {rows.length === 0 ? (
          <div className="archived-empty"><strong>Nenhum perfil arquivado</strong><span>Perfis arquivados continuam salvos e podem voltar a qualquer momento.</span></div>
        ) : (
          <div className="archived-list">
            {rows.map(({ handle, account, latest }) => (
              <div className="archived-row" key={handle}>
                <span className="profile-card__avatar">{handle.slice(0, 1).toUpperCase()}{flaggedSet.has(handle) && <AlertMark className="alert-mark--avatar" />}</span>
                <span className="archived-row__main">
                  <strong>@{handle}{flaggedSet.has(handle) && <AlertMark />}</strong>
                  <small>{latest ? `Última verificação em ${formatDate(latest.capturedAt)} · ${formatTime(latest.capturedAt)}` : account ? 'Salvo no arquivo local' : 'Ainda sem verificação própria'}</small>
                </span>
                {latest && (
                  <span className="archived-row__counts">
                    <span>{count(latest.followersCount)} seguidores</span>
                    <span>{count(latest.followingCount)} seguindo</span>
                  </span>
                )}
                <button className="button button--outline button--small" onClick={() => onUnarchive(handle)}><Archive size={14} /> Desarquivar</button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

function HistoryPage({
  snapshots,
  olderKey,
  newerKey,
  setOlderKey,
  setNewerKey,
  lists,
  onOpenSnapshot,
  onScan,
}: {
  snapshots: Snapshot[]
  olderKey: string
  newerKey: string
  setOlderKey: (key: string) => void
  setNewerKey: (key: string) => void
  lists: Record<string, SnapshotLists>
  onOpenSnapshot: (key: string) => void
  onScan: () => void
}) {
  const chronological = [...snapshots].sort((a, b) => a.capturedAt - b.capturedAt)
  const older = chronological.find((snapshot) => snapshot.snapshotKey === olderKey) ?? chronological.at(-2)
  const newer = chronological.find((snapshot) => snapshot.snapshotKey === newerKey) ?? chronological.at(-1)
  const oldLists = older ? lists[older.snapshotKey] : undefined
  const newLists = newer ? lists[newer.snapshotKey] : undefined
  const diff = oldLists && newLists ? compareSnapshots(newLists, oldLists) : null
  return (
    <div className="history-page">
      {snapshots.length >= 2 && (
        <section className="history-compare">
          <div className="history-compare__top"><h2>Comparar verificações</h2></div>
          <div className="compare-selects">
            <label><span>Anterior</span><select value={older?.snapshotKey ?? ''} onChange={(event) => setOlderKey(event.target.value)}>{chronological.map((snapshot) => <option key={snapshot.snapshotKey} value={snapshot.snapshotKey}>{formatDateTime(snapshot.capturedAt)} · {count(snapshot.followersCount)} seguidores</option>)}</select></label>
            <span className="compare-link"><ArrowLeftRight size={15} /></span>
            <label><span>Atual</span><select value={newer?.snapshotKey ?? ''} onChange={(event) => setNewerKey(event.target.value)}>{chronological.map((snapshot) => <option key={snapshot.snapshotKey} value={snapshot.snapshotKey}>{formatDateTime(snapshot.capturedAt)} · {count(snapshot.followersCount)} seguidores</option>)}</select></label>
          </div>
          {older && newer && older.snapshotKey === newer.snapshotKey ? <p className="comparison-select-error">Escolha duas verificações diferentes.</p> : null}
          {older?.snapshotKey !== newer?.snapshotKey && !diff && <div className="history-diff-loading"><span className="spinner" /> Carregando listas…</div>}
          {diff && older?.snapshotKey !== newer?.snapshotKey && (
            <div className="change-grid history-change-grid">
              <ChangeGroup title="Novos seguidores" icon={<ArrowDownLeft size={15} />} entries={diff.newFollowers} tone="positive" emptyLabel="Nenhum novo seguidor" />
              <ChangeGroup title="Saíram dos seguidores" icon={<ArrowUpRight size={15} />} entries={diff.missingFollowers} tone="negative" emptyLabel="Nenhuma saída" />
              <ChangeGroup title="Passou a seguir" icon={<ArrowUpRight size={15} />} entries={diff.newFollowing} tone="positive" emptyLabel="Nenhum perfil novo" />
              <ChangeGroup title="Deixou de seguir" icon={<ArrowDownLeft size={15} />} entries={diff.stoppedFollowing} tone="negative" emptyLabel="Nenhuma mudança" />
            </div>
          )}
        </section>
      )}
      <section className="timeline-section">
        <div className="timeline-section__header"><h2>Verificações</h2>{snapshots.length > 0 && <span className="timeline-section__range">{count(snapshots.length)} {snapshots.length === 1 ? 'registro' : 'registros'}</span>}</div>
        {snapshots.length === 0 ? (
          <div className="timeline-empty">
            <strong>Nenhuma verificação</strong>
            <span>As verificações aparecem aqui depois da primeira leitura.</span>
            <button className="button button--outline button--small" onClick={onScan}><ScanLine size={14} /> Nova verificação</button>
          </div>
        ) : (
          <div className="timeline-list">
            {[...snapshots].sort((a, b) => b.capturedAt - a.capturedAt).map((snapshot, index, ordered) => {
              const previousSnapshot = ordered[index + 1]
              const followerDelta = previousSnapshot ? snapshot.followersCount - previousSnapshot.followersCount : null
              const followingDelta = previousSnapshot ? snapshot.followingCount - previousSnapshot.followingCount : null
              return (
                <article className="timeline-row" key={snapshot.snapshotKey}>
                  <div className="timeline-row__date"><span className={`timeline-dot ${index === 0 ? 'is-current' : ''}`} /><time>{formatDate(snapshot.capturedAt)}</time><span>{new Date(snapshot.capturedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span></div>
                  <div className="timeline-row__counts"><span><UsersRound size={14} /> {count(snapshot.followersCount)} <small>seguidores</small></span><span><ArrowUpRight size={14} /> {count(snapshot.followingCount)} <small>seguindo</small></span></div>
                  <div className="timeline-row__delta">{followerDelta === null ? <span className="reference-pill">Referência inicial</span> : <><span className={followerDelta >= 0 ? 'delta-positive' : 'delta-negative'}>{followerDelta >= 0 ? '+' : '−'}{count(Math.abs(followerDelta))} seguidores</span><span className={followingDelta! >= 0 ? 'delta-positive' : 'delta-negative'}>{followingDelta! >= 0 ? '+' : '−'}{count(Math.abs(followingDelta!))} seguindo</span></>}</div>
                  <div className="timeline-actions">
                    <button className="timeline-compare-button" onClick={() => onOpenSnapshot(snapshot.snapshotKey)} aria-label={`Ver listas da verificação de ${formatDate(snapshot.capturedAt)}`} title="Ver as listas desta verificação"><UsersRound size={15} /></button>
                    <button className={`timeline-compare-button ${snapshot.snapshotKey === newer?.snapshotKey ? 'is-selected' : ''}`} onClick={() => { if (previousSnapshot) { setOlderKey(previousSnapshot.snapshotKey); setNewerKey(snapshot.snapshotKey) } }} disabled={!previousSnapshot} aria-label="Comparar com a verificação anterior" title={previousSnapshot ? 'Comparar com a verificação anterior' : 'Primeira verificação'}><ArrowLeftRight size={15} /></button>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}

function NetworkPage({
  snapshots,
  selectedKey,
  selectedLists,
  favorites,
  flagged,
  onToggleFavorite,
  onToggleFlag,
  onSelectSnapshot,
  onBack,
  onScan,
  connection,
  onOpenConnection,
}: {
  snapshots: Snapshot[]
  selectedKey: string
  selectedLists: SnapshotLists | undefined
  favorites: string[]
  flagged: string[]
  onToggleFavorite: (handle: string) => void
  onToggleFlag: (handle: string) => void
  onSelectSnapshot: (key: string) => void
  onBack: () => void
  onScan: () => void
  connection: ConnectionStatus
  onOpenConnection: () => void
}) {
  const [profileFilter, setProfileFilter] = useState('all')
  const [dayFilter, setDayFilter] = useState('all')
  const flaggedSet = useMemo(() => new Set(flagged), [flagged])
  const sorted = useMemo(() => [...snapshots].sort((a, b) => b.capturedAt - a.capturedAt), [snapshots])
  const selectedSnapshot = selectedKey ? sorted.find((snapshot) => snapshot.snapshotKey === selectedKey) : undefined
  const profiles = useMemo(() => [...new Set(sorted.map((snapshot) => snapshot.accountHandle))].sort(), [sorted])
  const days = useMemo(() => {
    const found = new Map<string, number>()
    for (const snapshot of sorted) {
      const key = dayKey(snapshot.capturedAt)
      if (!found.has(key)) found.set(key, snapshot.capturedAt)
    }
    return [...found.entries()].map(([key, timestamp]) => ({ key, timestamp })).sort((a, b) => b.timestamp - a.timestamp)
  }, [sorted])
  const filtered = useMemo(() => sorted.filter((snapshot) => (
    (profileFilter === 'all' || snapshot.accountHandle === profileFilter)
    && (dayFilter === 'all' || dayKey(snapshot.capturedAt) === dayFilter)
  )), [dayFilter, profileFilter, sorted])

  if (selectedSnapshot) {
    if (!selectedLists) {
      return (
        <div className="network-loading">
          <button className="text-button network-back" onClick={onBack}><ArrowLeft size={14} /> Todas as análises</button>
          <span className="spinner spinner--large" />
          <span>Abrindo a lista salva…</span>
        </div>
      )
    }
    return <SnapshotListView snapshot={selectedSnapshot} lists={selectedLists} favorites={favorites} flagged={flagged} onToggleFavorite={onToggleFavorite} onToggleFlag={onToggleFlag} onBack={onBack} />
  }

  if (sorted.length === 0) return <EmptyWorkspace onScan={onScan} connection={connection} onOpenConnection={onOpenConnection} />

  const clearFilters = () => {
    setProfileFilter('all')
    setDayFilter('all')
  }

  return (
    <div className="archive-page">
      <section className="archive-card">
        <div className="archive-toolbar">
          <div>
            <h2>Análises</h2>
            <p>{count(filtered.length)} de {count(sorted.length)} {sorted.length === 1 ? 'verificação' : 'verificações'}</p>
          </div>
          <div className="archive-filters">
            <label><span>Perfil</span><select value={profileFilter} onChange={(event) => setProfileFilter(event.target.value)}><option value="all">Todos os perfis</option>{profiles.map((profile) => <option key={profile} value={profile}>@{profile}</option>)}</select></label>
            <label><span>Dia</span><select value={dayFilter} onChange={(event) => setDayFilter(event.target.value)}><option value="all">Todos os dias</option>{days.map((day) => <option key={day.key} value={day.key}>{formatDate(day.timestamp)}</option>)}</select></label>
          </div>
        </div>
        {filtered.length === 0 ? (
          <div className="archive-empty">
            <strong>Nenhuma análise encontrada</strong>
            <span>Ajuste os filtros para ver outras verificações.</span>
            <button className="text-button" onClick={clearFilters}>Limpar filtros</button>
          </div>
        ) : (
          <div className="archive-list">
            {filtered.map((snapshot) => (
              <button type="button" className="archive-row" key={snapshot.snapshotKey} onClick={() => onSelectSnapshot(snapshot.snapshotKey)}>
                <span className="archive-row__avatar">{snapshot.accountHandle.slice(0, 1).toUpperCase()}{flaggedSet.has(snapshot.accountHandle) && <AlertMark className="alert-mark--avatar" />}</span>
                <span className="archive-row__main">
                  <strong>@{snapshot.accountHandle}</strong>
                  <small>{formatDate(snapshot.capturedAt)} · {formatTime(snapshot.capturedAt)}</small>
                </span>
                <span className="archive-row__counts">
                  <span><UsersRound size={14} /> {count(snapshot.followersCount)} <small>seguidores</small></span>
                  <span><ArrowUpRight size={14} /> {count(snapshot.followingCount)} <small>seguindo</small></span>
                </span>
                <span className="archive-row__open"><ChevronRight size={16} /></span>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

function SnapshotListView({
  snapshot,
  lists,
  favorites,
  flagged,
  onToggleFavorite,
  onToggleFlag,
  onBack,
}: {
  snapshot: Snapshot
  lists: SnapshotLists
  favorites: string[]
  flagged: string[]
  onToggleFavorite: (handle: string) => void
  onToggleFlag: (handle: string) => void
  onBack: () => void
}) {
  const [listType, setListType] = useState<'followers' | 'following'>('followers')
  const [searchTerm, setSearchTerm] = useState('')
  const favoriteSet = useMemo(() => new Set(favorites), [favorites])
  const flaggedSet = useMemo(() => new Set(flagged), [flagged])
  const listRef = useRef<HTMLDivElement>(null)
  const currentList = lists[listType]
  const filtered = useMemo(() => {
    const query = searchTerm.trim().toLowerCase().replace(/^@/, '')
    return query ? currentList.filter((handle) => handle.includes(query)) : currentList
  }, [currentList, searchTerm])
  const rowVirtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => 48,
    overscan: 12,
  })

  return (
    <div className="network-page">
      <section className="network-card">
        <div className="network-card__head">
          <button className="text-button" onClick={onBack}><ArrowLeft size={14} /> Todas as análises</button>
          <div className="network-card__identity"><strong>@{snapshot.accountHandle}</strong><span>{formatDateTime(snapshot.capturedAt)}</span></div>
        </div>
        <div className="network-toolbar">
          <div className="network-toolbar__main">
            <div className="segmented-control" role="tablist" aria-label="Tipo de conexão">
              <button role="tab" aria-selected={listType === 'followers'} className={listType === 'followers' ? 'is-active' : ''} onClick={() => { setListType('followers'); setSearchTerm('') }}>Seguidores <span>{count(snapshot.followersCount)}</span></button>
              <button role="tab" aria-selected={listType === 'following'} className={listType === 'following' ? 'is-active' : ''} onClick={() => { setListType('following'); setSearchTerm('') }}>Seguindo <span>{count(snapshot.followingCount)}</span></button>
            </div>
            <label className="network-search"><Search size={15} /><input value={searchTerm} data-privacy-handle onChange={(event) => setSearchTerm(event.target.value)} placeholder="Buscar @..." /></label>
          </div>
        </div>
        {filtered.length === 0 ? <div className="network-empty"><Search size={20} /><strong>{searchTerm ? 'Nenhum perfil encontrado' : 'Esta lista está vazia'}</strong><span>{searchTerm ? 'Tente outro nome.' : 'Esta verificação não tem perfis nesta lista.'}</span></div> : (
          <div className="network-list-viewport" ref={listRef} style={{ height: Math.min(620, Math.max(96, filtered.length * 48)) }}>
            <ul className="network-list" style={{ height: rowVirtualizer.getTotalSize() }}>
              {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                const handle = filtered[virtualRow.index]
                const isFavorite = favoriteSet.has(handle)
                const isFlagged = flaggedSet.has(handle)
                return (
                  <li key={handle} style={{ transform: `translateY(${virtualRow.start}px)` }}>
                    <span className="network-handle">@{handle}{isFlagged && <AlertMark />}</span>
                    <button className={`network-alert ${isFlagged ? 'is-active' : ''}`} onClick={() => onToggleFlag(handle)} aria-label={isFlagged ? `Remover alerta de @${handle}` : `Sinalizar @${handle} para atenção`} title={isFlagged ? 'Remover alerta' : 'Sinalizar para atenção'}>
                      <TriangleAlert size={14} />
                    </button>
                    <button className={`network-star ${isFavorite ? 'is-active' : ''}`} onClick={() => onToggleFavorite(handle)} aria-label={isFavorite ? `Remover @${handle} dos favoritos` : `Favoritar @${handle}`} title={isFavorite ? 'Remover dos favoritos' : 'Favoritar'}>
                      <Star size={14} fill={isFavorite ? 'currentColor' : 'none'} />
                    </button>
                    <a href={`https://www.instagram.com/${encodeURIComponent(handle)}/`} target="_blank" rel="noreferrer" aria-label={`Abrir @${handle} no Instagram`} className="network-external"><ArrowUpRight size={15} /></a>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
        <div className="network-footer"><span>Exibindo {count(filtered.length)} de {count(currentList.length)} perfis</span></div>
      </section>
    </div>
  )
}

export default function App() {
  const [accounts, setAccounts] = useState<ProfileAccount[]>([])
  const [snapshots, setSnapshots] = useState<Snapshot[]>([])
  const [profileHistory, setProfileHistory] = useState<ProfileHistory | null>(null)
  const [listsByKey, setListsByKey] = useState<Record<string, SnapshotLists>>({})
  const [activeHandle, setActiveHandle] = useState('')
  const [view, setView] = useState<View>('overview')
  const [ready, setReady] = useState(false)
  const [privacyMode, setPrivacyMode] = useState(readPrivacyMode)
  const [updateOpen, setUpdateOpen] = useState(false)
  const updates = useUpdates()
  const updateNoticeVersion = useRef('')
  const [favorites, setFavorites] = useState<string[]>([])
  const [flagged, setFlagged] = useState<string[]>([])
  const [archived, setArchived] = useState<string[]>([])
  const [scanOpen, setScanOpen] = useState(false)
  const [scanTarget, setScanTarget] = useState('')
  const [scanning, setScanning] = useState(false)
  const [scanError, setScanError] = useState('')
  const [scanJobId, setScanJobId] = useState('')
  const [progress, setProgress] = useState<ScanProgress>(initialProgress)
  const [connectionOpen, setConnectionOpen] = useState(false)
  const [connection, setConnection] = useState<ConnectionStatus>(initialConnection)
  const [connectionBusy, setConnectionBusy] = useState(false)
  const [connectionError, setConnectionError] = useState('')
  const [helpOpen, setHelpOpen] = useState(false)
  const [dataOpen, setDataOpen] = useState(false)
  const [restoreBusy, setRestoreBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [olderKey, setOlderKey] = useState('')
  const [newerKey, setNewerKey] = useState('')
  const [networkSnapshotKey, setNetworkSnapshotKey] = useState('')
  const [paletteOpen, setPaletteOpen] = useState(false)
  const restoreInputRef = useRef<HTMLInputElement>(null)

  const reload = async () => {
    const data = await loadAccountData()
    setAccounts(data.accounts)
    setSnapshots(data.snapshots)
    return data
  }

  useEffect(() => {
    loadAccountData().then((data) => {
      setAccounts(data.accounts)
      setSnapshots(data.snapshots)
      let saved = ''
      try { saved = localStorage.getItem('argos.activeHandle') ?? '' } catch { /* A seleção pode permanecer só em memória. */ }
      const nextHandle = data.accounts.some((account) => account.handle === saved) ? saved ?? '' : data.accounts[0]?.handle ?? ''
      setActiveHandle(nextHandle)
      setReady(true)
    }).catch(() => {
      setNotice({ kind: 'error', message: 'Não consegui abrir o arquivo de dados local. Verifique se a API do Argos está rodando.' })
      setReady(true)
    })
  }, [])

  useEffect(() => {
    loadFavorites().then(setFavorites).catch(() => { /* O grafo funciona sem favoritos. */ })
    loadFlagged().then(setFlagged).catch(() => { /* O app funciona sem alertas. */ })
    loadArchived().then(setArchived).catch(() => { /* Nenhum perfil arquivado. */ })
  }, [])

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteOpen((value) => !value)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    if (activeHandle) {
      try { localStorage.setItem('argos.activeHandle', activeHandle) } catch { /* O histórico funciona sem persistir a seleção. */ }
    }
  }, [activeHandle])

  useEffect(() => {
    document.body.classList.toggle('privacy-mode', privacyMode)
    try { localStorage.setItem(PRIVACY_KEY, privacyMode ? '1' : '0') } catch { /* O modo continua só nesta sessão. */ }
    return () => document.body.classList.remove('privacy-mode')
  }, [privacyMode])

  useEffect(() => {
    if (!activeHandle) {
      setProfileHistory(null)
      return
    }
    let cancelled = false
    setProfileHistory(null)
    loadProfileHistory(activeHandle)
      .then((history) => { if (!cancelled) setProfileHistory(history) })
      .catch(() => { if (!cancelled) setProfileHistory({ handle: activeHandle, series: [], identity: null }) })
    return () => { cancelled = true }
  }, [activeHandle, snapshots])

  useEffect(() => {
    if (!activeHandle || !archived.includes(activeHandle)) return
    const next = accounts.find((account) => !archived.includes(account.handle))?.handle ?? ''
    setActiveHandle(next)
    setNetworkSnapshotKey('')
    setView('profiles')
  }, [accounts, activeHandle, archived])

  useEffect(() => {
    let cancelled = false
    getConnection()
      .then((status) => { if (!cancelled) setConnection(status) })
      .catch((error) => {
        if (cancelled) return
        setConnection({ ...initialConnection, message: error instanceof ApiError ? error.message : initialConnection.message })
      })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    setListsByKey({})
  }, [activeHandle])

  const activeSnapshots = useMemo(() => snapshots
    .filter((snapshot) => snapshot.accountHandle === activeHandle)
    .sort((a, b) => b.capturedAt - a.capturedAt), [activeHandle, snapshots])
  const activeAccounts = useMemo(() => accounts.filter((account) => !archived.includes(account.handle)), [accounts, archived])
  const activeAccount = useMemo(() => accounts.find((account) => account.handle === activeHandle), [accounts, activeHandle])
  const latest = activeSnapshots[0]
  const previous = activeSnapshots[1]
  const networkSnapshot = networkSnapshotKey ? activeSnapshots.find((snapshot) => snapshot.snapshotKey === networkSnapshotKey) : undefined
  const pageTitle = view === 'overview' ? 'Painel' : view === 'profiles' ? 'Perfis' : view === 'archived' ? 'Arquivados' : view === 'graph' ? 'Grafo' : view === 'history' ? 'Histórico' : view === 'activity' ? 'Atividade' : view === 'compare' ? 'Comparar' : view === 'alerts' ? 'Alertas' : view === 'radar' ? 'Radar' : view === 'rules' ? 'Regras' : view === 'cases' ? 'Casos' : view === 'sweeps' ? 'Varreduras' : 'Listas'
  const topbarContext = view === 'profiles'
    ? `${count(activeAccounts.length)} ${activeAccounts.length === 1 ? 'acompanhado' : 'acompanhados'}`
    : view === 'archived' ? `${count(archived.length)} ${archived.length === 1 ? 'arquivado' : 'arquivados'}`
      : view === 'graph' ? 'Relações entre perfis'
        : view === 'activity' ? 'Mudanças e insights'
          : view === 'compare' ? 'Audiências lado a lado'
            : view === 'alerts' ? `${count(flagged.length)} ${flagged.length === 1 ? 'sinalizado' : 'sinalizados'}`
              : view === 'radar' ? 'Handles sob observação'
                : view === 'rules' ? 'Automações do arquivo'
                  : view === 'cases' ? 'Investigações organizadas'
                    : view === 'sweeps' ? 'Agendamentos e execuções'
                      : activeHandle ? `@${activeHandle}` : ''

  useEffect(() => {
    const historyNewer = activeSnapshots.find((snapshot) => snapshot.snapshotKey === newerKey) ?? activeSnapshots[0]
    const historyOlder = activeSnapshots.find((snapshot) => snapshot.snapshotKey === olderKey) ?? activeSnapshots[1]
    const keys = view === 'profiles' || view === 'graph' || view === 'sweeps' || view === 'activity' || view === 'compare' || view === 'alerts' || view === 'radar' || view === 'rules' || view === 'cases'
      ? []
      : view === 'history'
        ? [historyOlder?.snapshotKey, historyNewer?.snapshotKey]
        : view === 'network'
          ? [networkSnapshot?.snapshotKey]
          : [latest?.snapshotKey, previous?.snapshotKey]
    const missing = [...new Set(keys.filter((key): key is string => Boolean(key) && !listsByKey[key!]))]
    if (missing.length === 0) return

    let cancelled = false
    Promise.all(missing.map(async (key) => [key, await loadSnapshotLists(key)] as const))
      .then((entries) => {
        if (cancelled) return
        setListsByKey((current) => {
          const updated = { ...current }
          for (const [key, lists] of entries) if (lists) updated[key] = lists
          return updated
        })
      })
      .catch(() => {
        if (!cancelled) setNotice({ kind: 'error', message: 'Não consegui carregar uma das listas salvas.' })
      })
    return () => { cancelled = true }
  }, [activeHandle, activeSnapshots, latest, listsByKey, newerKey, networkSnapshot, networkSnapshotKey, olderKey, previous, view])

  const setAccount = (handle: string) => {
    setActiveHandle(handle)
    setNetworkSnapshotKey('')
    setView('overview')
  }

  const markSessionProblem = (message: string) => {
    setConnection({ connected: false, source: null, browserName: null, expiresAt: null, cookieCount: 0, message })
  }

  const beginScan = () => {
    setScanTarget(activeHandle)
    setScanError('')
    setScanOpen(true)
    getConnection().then(setConnection).catch(() => { /* O diálogo mostra o estado da última consulta. */ })
  }

  const beginScanFor = (handle: string) => {
    setScanTarget(handle)
    setScanError('')
    setScanOpen(true)
    getConnection().then(setConnection).catch(() => { /* O diálogo mostra o estado da última consulta. */ })
  }

  const togglePrivacy = () => {
    setPrivacyMode((value) => !value)
  }

  useEffect(() => {
    const version = updates.snapshot?.availableVersion
    if (updates.snapshot?.status !== 'available' || !version || updateNoticeVersion.current === version) return
    updateNoticeVersion.current = version
    setNotice({ kind: 'info', message: `Atualização v${version} disponível. Abra “Atualizações” na barra lateral para instalar.` })
  }, [updates.snapshot?.status, updates.snapshot?.availableVersion])

  const toggleFavorite = async (handle: string) => {
    const normalized = normalizeHandle(handle)
    if (!normalized) return
    const wasFavorite = favorites.includes(normalized)
    const previousFavorites = favorites
    setFavorites((current) => wasFavorite
      ? current.filter((item) => item !== normalized)
      : [...current, normalized].sort((a, b) => a.localeCompare(b)))
    try {
      setFavorites(wasFavorite ? await removeFavorite(normalized) : await addFavorite(normalized))
    } catch (error) {
      setFavorites(previousFavorites)
      setNotice({ kind: 'error', message: error instanceof ApiError ? error.message : 'Não consegui atualizar os favoritos.' })
    }
  }

  const toggleFlag = async (handle: string) => {
    const normalized = normalizeHandle(handle)
    if (!normalized) return
    const wasFlagged = flagged.includes(normalized)
    const previousFlagged = flagged
    setFlagged((current) => wasFlagged
      ? current.filter((item) => item !== normalized)
      : [...current, normalized].sort((a, b) => a.localeCompare(b)))
    try {
      setFlagged(wasFlagged ? await unflagProfile(normalized) : await flagProfile(normalized))
    } catch (error) {
      setFlagged(previousFlagged)
      setNotice({ kind: 'error', message: error instanceof ApiError ? error.message : 'Não consegui atualizar o alerta.' })
    }
  }

  const reloadFlags = async () => {
    try { setFlagged(await loadFlagged()) } catch { /* o painel de alertas continua com os dados locais */ }
  }

  const handleArchive = async (handle: string) => {
    try {
      const next = await archiveProfile(handle)
      setArchived(next)
      if (activeHandle === handle) {
        setActiveHandle(accounts.find((account) => account.handle !== handle && !next.includes(account.handle))?.handle ?? '')
        setNetworkSnapshotKey('')
        setView('profiles')
      }
      setNotice({ kind: 'success', message: `@${handle} foi arquivado. Você pode desarquivar em Arquivados.` })
    } catch (error) {
      setNotice({ kind: 'error', message: error instanceof ApiError ? error.message : 'Não consegui arquivar este perfil.' })
    }
  }

  const handleUnarchive = async (handle: string) => {
    try {
      setArchived(await unarchiveProfile(handle))
      setNotice({ kind: 'success', message: `@${handle} voltou para os perfis ativos.` })
    } catch (error) {
      setNotice({ kind: 'error', message: error instanceof ApiError ? error.message : 'Não consegui desarquivar este perfil.' })
    }
  }

  const closeScan = () => {
    if (scanning) return
    setScanOpen(false)
    setScanError('')
  }

  const refreshConnection = async () => {
    setConnectionBusy(true)
    setConnectionError('')
    try {
      setConnection(await detectConnection())
    } catch (error) {
      setConnectionError(error instanceof ApiError ? error.message : 'Não consegui consultar a sessão local. Tente de novo.')
    } finally {
      setConnectionBusy(false)
    }
  }

  const openConnection = () => {
    setHelpOpen(false)
    setConnectionOpen(true)
    void refreshConnection()
  }

  const handleSaveManual = async (value: string, csrfToken: string, browser: 'firefox' | 'chrome') => {
    if (!value.trim()) {
      setConnectionError('Cole o sessionid ou o cookie do Instagram.')
      return
    }
    setConnectionBusy(true)
    setConnectionError('')
    try {
      setConnection(await saveManualConnection(value, csrfToken, browser))
      setNotice({ kind: 'success', message: 'Sessão manual salva neste computador.' })
    } catch (error) {
      setConnectionError(error instanceof ApiError ? error.message : 'Não consegui salvar esta sessão. Confira o valor e tente de novo.')
    } finally {
      setConnectionBusy(false)
    }
  }

  const handleClearManual = async () => {
    setConnectionBusy(true)
    setConnectionError('')
    try {
      setConnection(await clearManualConnection())
      setNotice({ kind: 'info', message: 'Sessão manual removida. O Argos voltou a procurar a sessão do Firefox ou Chrome.' })
    } catch (error) {
      setConnectionError(error instanceof ApiError ? error.message : 'Não consegui remover a sessão manual.')
    } finally {
      setConnectionBusy(false)
    }
  }

  const handleAddManual = async (handleInput: string) => {
    const handle = normalizeHandle(handleInput)
    if (!handle) return
    try {
      await addManualProfile(handle, true)
      const nextArchived = await loadArchived()
      setArchived(nextArchived)
      await reload()
      setActiveHandle(handle)
      setScanOpen(false)
      setScanError('')
      setNotice({
        kind: 'success',
        message: `@${handle} adicionado como perfil privado. Ele aparece nos perfis acompanhados e no grafo, mas sem seguidores/seguindo importados.`,
      })
    } catch (error) {
      setScanError(error instanceof ApiError ? error.message : 'Não consegui adicionar este perfil.')
    }
  }

  const handleStartScan = async (handleInput: string, limit: number) => {
    const handle = normalizeHandle(handleInput)
    if (!handle) {
      setScanError('Digite um @ válido, sem espaços ou símbolos especiais.')
      return
    }
    if (!connection.connected) {
      setScanError('Conecte sua sessão do Instagram antes de iniciar a verificação.')
      return
    }
    setScanError('')
    setProgress(initialProgress)
    setScanning(true)
    try {
      const started = await startScan(handle, limit)
      setProgress(started.job.progress)
      setScanJobId(started.jobId)
    } catch (error) {
      const message = error instanceof ApiError ? error.message : 'Não consegui iniciar a verificação.'
      setScanError(message)
      if (error instanceof ApiError && (error.code === 'session_expired' || error.code === 'no_session')) markSessionProblem(message)
      setScanning(false)
    }
  }

  useEffect(() => {
    if (!scanning || !scanJobId) return
    let cancelled = false
    let timer: number | undefined

    const poll = async () => {
      try {
        const job = await getScan(scanJobId)
        if (cancelled) return
        setProgress(job.progress)
        if (job.status === 'done' && job.result) {
          const result = job.result
          const handle = normalizeHandle(result.profile.username) ?? result.profile.username
          try {
            await saveSnapshot(handle, {
              followers: result.followers,
              following: result.following,
              sourceFiles: ['varredura ao vivo'],
              truncated: result.truncated,
              limitedByInstagram: result.limitedByInstagram,
              userId: result.profile.userId,
            })
            await reload()
            setActiveHandle(handle)
            setNetworkSnapshotKey('')
            setView('overview')
            setOlderKey('')
            setNewerKey('')
            setScanOpen(false)
            setScanError('')
            const partial = result.truncated || result.limitedByInstagram ? ' Listas parciais: aumente o limite na próxima verificação.' : ''
            setNotice({
              kind: 'success',
              message: `Verificação de @${handle} salva · ${count(result.followers.length)} seguidores e ${count(result.following.length)} seguindo.${partial}`,
            })
          } catch (error) {
            const quotaExceeded = error instanceof DOMException && error.name === 'QuotaExceededError'
            setScanError(quotaExceeded
              ? 'O armazenamento local está cheio. Baixe um backup e libere espaço antes de verificar de novo.'
              : 'A verificação terminou, mas não consegui salvar as listas no arquivo local.')
          } finally {
            setScanning(false)
            setScanJobId('')
          }
          return
        }
        if (job.status === 'error') {
          const message = job.error?.message ?? 'A verificação não foi concluída. Tente novamente em alguns instantes.'
          setScanError(message)
          if (job.error?.code === 'session_expired' || job.error?.code === 'no_session') markSessionProblem(message)
          setScanning(false)
          setScanJobId('')
          return
        }
        timer = window.setTimeout(poll, 1200)
      } catch (error) {
        if (cancelled) return
        const message = error instanceof ApiError ? error.message : 'Perdi contato com a verificação em andamento.'
        setScanError(message)
        if (error instanceof ApiError && (error.code === 'session_expired' || error.code === 'no_session')) markSessionProblem(message)
        setScanning(false)
        setScanJobId('')
      }
    }

    timer = window.setTimeout(poll, 700)
    return () => {
      cancelled = true
      if (timer) window.clearTimeout(timer)
    }
  }, [scanJobId, scanning])

  const handleExport = async () => {
    try {
      const backup = await createBackup()
      const content = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
      const today = new Date().toISOString().slice(0, 10)
      saveBlob(`argos-backup-${today}.json`, content)
      setDataOpen(false)
      setNotice({ kind: 'success', message: 'Backup completo baixado.' })
    } catch {
      setDataOpen(false)
      setNotice({ kind: 'error', message: 'Não consegui preparar o backup. Tente novamente.' })
    }
  }

  const handleRestore = async (file: File) => {
    setRestoreBusy(true)
    try {
      const backup = JSON.parse(await file.text()) as unknown
      const restored = await restoreBackup(backup)
      const data = await reload()
      const [nextFavorites, nextArchived] = await Promise.all([loadFavorites(), loadArchived()])
      setFavorites(nextFavorites)
      setArchived(nextArchived)
      if (!activeHandle && data.accounts[0]) setActiveHandle(data.accounts[0].handle)
      setNotice({ kind: 'success', message: `${count(restored)} verificação(ões) restaurada(s) no histórico local.` })
      setDataOpen(false)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não consegui restaurar este backup.'
      setDataOpen(false)
      setNotice({ kind: 'error', message })
    } finally {
      setRestoreBusy(false)
    }
  }

  const handleImportExport = async (handle: string, data: import('./relationships').ParsedRelationships) => {
    try {
      const saved = await saveSnapshot(handle, data)
      await reload()
      setActiveHandle(handle)
      setDataOpen(false)
      setView('overview')
      setNetworkSnapshotKey('')
      setNotice(saved.importDuplicate
        ? { kind: 'info', message: `Esta exportação de @${handle} já está no histórico; nenhum registro duplicado foi criado.` }
        : { kind: 'success', message: `Exportação de @${handle} salva · ${count(data.followers.length)} seguidores e ${count(data.following.length)} seguindo.` })
    } catch (error) {
      setNotice({ kind: 'error', message: error instanceof Error ? error.message : 'Não consegui importar esta exportação.' })
      throw error
    }
  }

  const handleRemoveAccount = async () => {
    if (!activeHandle) return
    const removedHandle = activeHandle
    try {
      await removeAccount(removedHandle)
      const data = await reload()
      const nextHandle = data.accounts[0]?.handle ?? ''
      setActiveHandle(nextHandle)
      setDataOpen(false)
      setView('overview')
      setNotice({ kind: 'success', message: `O histórico de @${removedHandle} foi apagado deste computador.` })
    } catch {
      setDataOpen(false)
      setNotice({ kind: 'error', message: `Não consegui apagar os dados de @${removedHandle}. Tente novamente.` })
    }
  }

  const goToHistory = () => {
    setView('history')
    if (activeSnapshots.length > 1) {
      setNewerKey(activeSnapshots[0].snapshotKey)
      setOlderKey(activeSnapshots[1].snapshotKey)
    }
  }

  const goToNetwork = () => {
    setNetworkSnapshotKey('')
    setView('network')
  }
  const openSnapshotLists = (key: string) => {
    const snapshot = snapshots.find((item) => item.snapshotKey === key)
    if (!snapshot) return
    setActiveHandle(snapshot.accountHandle)
    setNetworkSnapshotKey(key)
    setView('network')
  }
  const noticeIcon = notice?.kind === 'success' ? <Check size={15} /> : notice?.kind === 'error' ? <Info size={15} /> : <ShieldCheck size={15} />

  return (
    <div className={privacyMode ? 'app-shell privacy-mode' : 'app-shell'}>
      <PrivacyMasker active={privacyMode} />
      <aside className="sidebar">
        <a className="brand" href="#inicio" onClick={(event) => { event.preventDefault(); setView('overview') }}>
          <img className="brand-mark" src="/argos-mark.svg" alt="" aria-hidden="true" draggable={false} />
          <span className="brand-word">Argos</span>
        </a>
        {accounts.length > 0 && (
          <button className="sidebar-action" onClick={beginScan}><Plus size={16} /> Nova verificação</button>
        )}
        {activeAccounts.length > 0 && (
          <div className="account-switcher">
            <label className="account-select-wrap">
              <span className="account-avatar">{activeHandle ? activeHandle.slice(0, 1).toUpperCase() : <UserRound size={15} />}</span>
              <select value={activeHandle} onChange={(event) => setAccount(event.target.value)} aria-label="Selecionar conta">
                {activeAccounts.map((account) => <option key={account.handle} value={account.handle}>@{account.handle}{account.private ? ' (privado)' : ''}</option>)}
              </select>
              <ChevronDown size={14} />
            </label>
          </div>
        )}
        <button className="sidebar-search" onClick={() => setPaletteOpen(true)}>
          <Search size={14} /><span>Buscar</span><kbd>Ctrl K</kbd>
        </button>
        <nav className="primary-nav" aria-label="Navegação principal">
          <button className={`nav-link ${view === 'overview' ? 'is-active' : ''}`} onClick={() => setView('overview')}><Activity size={16} /><span>Painel</span></button>
          <button className={`nav-link ${view === 'profiles' || view === 'archived' ? 'is-active' : ''}`} onClick={() => setView('profiles')}><Users size={16} /><span>Perfis</span></button>
          <button className={`nav-link ${view === 'graph' ? 'is-active' : ''}`} onClick={() => setView('graph')}><Network size={16} /><span>Grafo</span></button>
          <button className={`nav-link ${view === 'history' ? 'is-active' : ''}`} onClick={goToHistory}><History size={16} /><span>Histórico</span>{activeSnapshots.length > 0 && <span className="nav-count">{count(activeSnapshots.length)}</span>}</button>
          <button className={`nav-link ${view === 'activity' ? 'is-active' : ''}`} onClick={() => setView('activity')}><Rss size={16} /><span>Atividade</span></button>
          <button className={`nav-link ${view === 'compare' ? 'is-active' : ''}`} onClick={() => setView('compare')}><GitCompareArrows size={16} /><span>Comparar</span></button>
          <button className={`nav-link ${view === 'alerts' ? 'is-active' : ''}`} onClick={() => setView('alerts')}><TriangleAlert size={16} /><span>Alertas</span>{flagged.length > 0 && <span className="nav-count">{count(flagged.length)}</span>}</button>
          <button className={`nav-link ${view === 'radar' ? 'is-active' : ''}`} onClick={() => setView('radar')}><Radar size={16} /><span>Radar</span></button>
          <button className={`nav-link ${view === 'rules' ? 'is-active' : ''}`} onClick={() => setView('rules')}><WandSparkles size={16} /><span>Regras</span></button>
          <button className={`nav-link ${view === 'cases' ? 'is-active' : ''}`} onClick={() => setView('cases')}><Briefcase size={16} /><span>Casos</span></button>
          <button className={`nav-link ${view === 'sweeps' ? 'is-active' : ''}`} onClick={() => setView('sweeps')}><CalendarClock size={16} /><span>Varreduras</span></button>
          <button className={`nav-link ${view === 'network' ? 'is-active' : ''}`} onClick={goToNetwork}><UsersRound size={16} /><span>Listas</span></button>
        </nav>
        <div className="sidebar-bottom">
          <button className={`nav-link nav-link--subtle ${privacyMode ? 'is-active' : ''}`} onClick={togglePrivacy} aria-pressed={privacyMode} aria-label={privacyMode ? 'Desativar modo privacidade' : 'Ativar modo privacidade'} title={privacyMode ? 'Desativar modo privacidade' : 'Censurar @ para prints'}>
            {privacyMode ? <EyeOff size={16} /> : <Eye size={16} />}<span>Modo privacidade</span>
          </button>
          <button className="nav-link nav-link--subtle" onClick={() => setUpdateOpen(true)} aria-label={updates.snapshot?.status === 'available' ? `Atualizações: versão ${updates.snapshot.availableVersion} disponível` : 'Atualizações'} title={updates.snapshot?.status === 'available' ? `Atualização v${updates.snapshot.availableVersion} disponível` : 'Verificar atualizações'}>
            <RefreshCw size={16} className={updates.snapshot?.status === 'checking' || updates.snapshot?.status === 'downloading' || updates.snapshot?.status === 'applying' ? 'sweep-spin' : undefined} /><span>Atualizações</span>
            {updates.snapshot?.status === 'available' && <span className="update-nav-dot" aria-hidden="true" />}
          </button>
          <button className="nav-link nav-link--subtle" onClick={openConnection}><PlugZap size={16} /><span>Conexão</span></button>
          <button className="nav-link nav-link--subtle" onClick={() => setDataOpen(true)}><HardDrive size={16} /><span>Dados e backup</span></button>
          <button className="nav-link nav-link--subtle" onClick={() => setHelpOpen(true)}><CircleHelp size={16} /><span>Ajuda</span></button>
        </div>
      </aside>
      <main className={view === 'graph' ? 'main-area main-area--graph' : 'main-area'}>
        {view !== 'graph' && (
          <header className="topbar">
            <div className="topbar-title">
              <h1>{pageTitle}</h1>
              {topbarContext && <span>{topbarContext}</span>}
              {privacyMode && <span className="privacy-pill" title="Os @ estão censurados nesta tela"><EyeOff size={11} /> Privacidade</span>}
              {updates.snapshot?.status === 'available' && <button className="update-pill" onClick={() => setUpdateOpen(true)} title={`Atualização v${updates.snapshot.availableVersion} disponível`}><RefreshCw size={11} /> v{updates.snapshot.availableVersion}</button>}
            </div>
            {accounts.length > 0 && <button className="button button--accent topbar-action" onClick={beginScan}><Plus size={15} /> Nova verificação</button>}
          </header>
        )}
        {!ready ? <div className="loading-page"><span className="spinner spinner--large" /><p>Abrindo o arquivo local…</p></div> : (
          <div className={view === 'graph' ? 'page-content page-content--graph' : 'page-content'}>
            {notice && <div className={`notice notice--${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>{noticeIcon}<span>{notice.message}</span><button aria-label="Dispensar aviso" onClick={() => setNotice(null)}><X size={14} /></button></div>}
            {view === 'overview' && <Overview latest={latest} previous={previous} account={activeAccount} latestLists={latest ? listsByKey[latest.snapshotKey] : undefined} previousLists={previous ? listsByKey[previous.snapshotKey] : undefined} history={profileHistory} onGoToHistory={goToHistory} onScan={beginScan} connection={connection} onOpenConnection={openConnection} />}
            {view === 'profiles' && <ProfilesPage accounts={activeAccounts} snapshots={snapshots} favorites={favorites} flagged={flagged} archived={archived} onOpenProfile={setAccount} onToggleFavorite={toggleFavorite} onToggleFlag={toggleFlag} onArchive={handleArchive} onOpenArchived={() => setView('archived')} onScan={beginScan} onScanProfile={beginScanFor} connection={connection} onOpenConnection={openConnection} />}
            {view === 'archived' && <ArchivedPage archived={archived} flagged={flagged} accounts={accounts} snapshots={snapshots} onUnarchive={handleUnarchive} onBack={() => setView('profiles')} />}
            {view === 'graph' && <GraphPage privacyMode={privacyMode} accounts={activeAccounts} favorites={favorites.filter((handle) => !archived.includes(handle))} flagged={flagged} archived={archived} snapshots={snapshots} onScan={beginScan} onScanProfile={beginScanFor} onToggleFavorite={toggleFavorite} onToggleFlag={toggleFlag} onOpenProfile={setAccount} />}
            {view === 'history' && <HistoryPage snapshots={activeSnapshots} olderKey={olderKey} newerKey={newerKey} setOlderKey={setOlderKey} setNewerKey={setNewerKey} lists={listsByKey} onOpenSnapshot={openSnapshotLists} onScan={beginScan} />}
            {view === 'activity' && <ActivityPage accounts={activeAccounts.map((account) => account.handle)} onOpenProfile={setAccount} />}
            {view === 'compare' && <ComparePage accounts={activeAccounts.map((account) => account.handle)} favorites={favorites.filter((handle) => !archived.includes(handle))} />}
            {view === 'alerts' && <AlertsPage accounts={activeAccounts.map((account) => account.handle)} onFlagsChanged={reloadFlags} />}
            {view === 'radar' && <RadarPage accounts={activeAccounts.map((account) => account.handle)} onOpenProfile={setAccount} />}
            {view === 'rules' && <RulesPage accounts={activeAccounts.map((account) => account.handle)} />}
            {view === 'cases' && <CasesPage accounts={activeAccounts.map((account) => account.handle)} onOpenProfile={setAccount} />}
            {view === 'sweeps' && <SweepsPage profiles={activeAccounts.map((account) => account.handle)} favorites={favorites.filter((handle) => !archived.includes(handle))} />}
            {view === 'network' && <NetworkPage snapshots={snapshots.filter((snapshot) => !archived.includes(snapshot.accountHandle))} selectedKey={networkSnapshot?.snapshotKey ?? ''} selectedLists={networkSnapshot ? listsByKey[networkSnapshot.snapshotKey] : undefined} favorites={favorites} flagged={flagged} onToggleFavorite={toggleFavorite} onToggleFlag={toggleFlag} onSelectSnapshot={openSnapshotLists} onBack={() => setNetworkSnapshotKey('')} onScan={beginScan} connection={connection} onOpenConnection={openConnection} />}
          </div>
        )}
      </main>
      <ScanDialog isOpen={scanOpen} initialHandle={scanTarget || activeHandle} onClose={closeScan} onScan={handleStartScan} onAddManual={handleAddManual} scanning={scanning} error={scanError} progress={progress} connection={connection} onOpenConnection={openConnection} />
      <CommandPalette
        open={paletteOpen}
        accounts={activeAccounts.map((account) => account.handle)}
        onClose={() => setPaletteOpen(false)}
        onNavigate={(next) => setView(next as View)}
        onOpenProfile={setAccount}
        onNewScan={beginScan}
        onOpenData={() => setDataOpen(true)}
        onOpenConnection={openConnection}
        onOpenHelp={() => setHelpOpen(true)}
      />
      <ConnectionDialog isOpen={connectionOpen} onClose={() => setConnectionOpen(false)} connection={connection} busy={connectionBusy} error={connectionError} onDetect={refreshConnection} onSaveManual={handleSaveManual} onClearManual={handleClearManual} />
      <HelpDialog isOpen={helpOpen} onClose={() => setHelpOpen(false)} onOpenConnection={openConnection} />
      <UpdateDialog
        isOpen={updateOpen}
        onClose={() => setUpdateOpen(false)}
        snapshot={updates.snapshot}
        error={updates.error}
        busy={updates.busy}
        connectionLost={updates.connectionLost}
        appliedVersion={updates.appliedVersion}
        onCheck={() => { void updates.check() }}
        onDownload={() => { void updates.download() }}
        onApply={() => { void updates.apply() }}
        onReload={updates.reload}
      />
      <DataDialog isOpen={dataOpen} onClose={() => setDataOpen(false)} onExport={handleExport} onRestoreFile={handleRestore} onImportExport={handleImportExport} onRemove={handleRemoveAccount} activeHandle={activeHandle} snapshotCount={activeSnapshots.length} accountsCount={accounts.length} backupInputRef={restoreInputRef} />
      {restoreBusy && <div className="restore-overlay"><span className="spinner spinner--large" /><strong>Restaurando o backup…</strong><span>As verificações estão sendo adicionadas ao arquivo local.</span></div>}
    </div>
  )
}
