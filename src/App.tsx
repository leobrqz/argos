import { useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { KeyboardEvent, ReactNode } from 'react'
import {
  Activity,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Archive,
  CalendarDays,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  Download,
  HardDrive,
  History,
  Info,
  KeyRound,
  LockKeyhole,
  PlugZap,
  Plus,
  RefreshCw,
  ScanLine,
  Search,
  ShieldCheck,
  Trash2,
  UserRound,
  UsersRound,
  WifiOff,
  X,
} from 'lucide-react'
import {
  createBackup,
  loadAccountData,
  removeAccount,
  restoreBackup,
  saveSnapshot,
  loadSnapshotLists,
  type ProfileAccount,
  type Snapshot,
  type SnapshotLists,
} from './db'
import { normalizeHandle } from './relationships'
import { compareSnapshots } from './diff'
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

type View = 'overview' | 'history' | 'network'
type Notice = { kind: 'success' | 'error' | 'info'; message: string }
const numberFormatter = new Intl.NumberFormat('pt-BR')
const initialProgress: ScanProgress = { stage: 'starting', followers: 0, following: 0, message: 'Preparando a verificação…' }
const initialConnection: ConnectionStatus = {
  connected: false,
  source: null,
  expiresAt: null,
  cookieCount: 0,
  message: 'Procurando uma sessão do Instagram neste computador…',
}
const dateFormatter = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' })
const dateTimeFormatter = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
})

function formatDate(timestamp: number): string {
  return dateFormatter.format(new Date(timestamp))
}

function formatDateTime(timestamp: number): string {
  return dateTimeFormatter.format(new Date(timestamp))
}

function count(value: number): string {
  return numberFormatter.format(value)
}

function sourceLabel(snapshot: Snapshot): string {
  if (snapshot.sourceFiles.includes('varredura ao vivo')) return 'Varredura ao vivo'
  const files = snapshot.sourceFiles.filter(Boolean)
  return files.length ? files.slice(0, 2).join(', ') : 'Backup restaurado'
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
    if (isOpen) ref.current?.focus()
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
  caption,
}: {
  label: string
  value: number
  change?: number
  caption: string
}) {
  const captionText = change === undefined ? `Primeira verificação · ${caption}` : caption
  return (
    <article className="metric-panel">
      <div className="metric-panel__top">
        <p className="metric-label">{label}</p>
        {change !== undefined && <span className={`metric-change ${change >= 0 ? 'is-up' : 'is-down'}`}>{change >= 0 ? '+' : '−'}{count(Math.abs(change))} desde a anterior</span>}
      </div>
      <strong className="metric-value">{count(value)}</strong>
      <p className="metric-caption">{captionText}</p>
    </article>
  )
}

function EmptyWorkspace({
  onScan,
  connection,
  onOpenConnection,
}: {
  onScan: () => void
  connection: ConnectionStatus
  onOpenConnection: () => void
}) {
  return (
    <div className="empty-workspace">
      <div className="empty-workspace__art" aria-hidden="true">
        <div className="archive-sheet archive-sheet--back"><span /><span /><span /></div>
        <div className="archive-sheet archive-sheet--front">
          <div className="archive-sheet__seal"><Activity size={17} /></div>
          <span /><span /><span />
        </div>
        <div className="archive-pin"><span /></div>
      </div>
      <div className="empty-workspace__copy">
        <h2>Comece com a primeira verificação.</h2>
        <p>Informe o @ ou o link de um perfil. O Fio lê seguidores e seguindo, guarda as listas neste navegador e compara com a próxima verificação.</p>
        <div className="empty-workspace__actions">
          <button className="button button--primary" onClick={onScan}><ScanLine size={16} /> Verificar um perfil</button>
          {!connection.connected && <button className="button button--outline" onClick={onOpenConnection}><PlugZap size={15} /> Conectar Instagram</button>}
        </div>
      </div>
      <div className="export-guide">
        <div className="export-guide__header">
          <div className="export-guide__icon"><ScanLine size={17} /></div>
          <div><h3>Como funciona</h3><p>Três passos, sem exportar arquivo</p></div>
        </div>
        <ol>
          <li><span>1</span><p>Deixe sua sessão do <strong>Instagram ativa no Firefox</strong>. O Fio usa esse login só neste computador.</p></li>
          <li><span>2</span><p>Digite o <strong>@ ou link do perfil</strong> e escolha um limite por lista.</p></li>
          <li><span>3</span><p>O Fio lê as listas e <strong>compara automaticamente</strong> com a verificação anterior.</p></li>
        </ol>
        <div className="export-guide__note"><Info size={14} /> Funciona com perfis públicos. Perfis privados só aparecem se a conta conectada já os seguir.</div>
      </div>
      <div className="privacy-strip"><ShieldCheck size={16} /><span>A sessão é lida localmente e as listas ficam no seu navegador. Nada é enviado para outro serviço.</span><LockKeyhole size={14} /></div>
    </div>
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
          <div className="section-heading-inline"><span className="section-icon"><Activity size={17} /></span><div><h2>Variações entre verificações</h2><p>Esta é a primeira verificação desta conta.</p></div></div>
          <span className="status-label"><span /> Referência criada</span>
        </div>
        <div className="first-capture-note"><span className="first-capture-note__mark"><Check size={16} /></span><div><strong>Próximo passo: comparar</strong><p>Ao fazer outra verificação, as novas conexões e as que deixaram de aparecer serão listadas aqui.</p></div></div>
      </section>
    )
  }

  if (!currentLists || !previousLists) {
    return <section className="comparison-card comparison-loading"><span className="spinner spinner--large" /><span>Carregando as listas desta comparação…</span></section>
  }

  const changes = compareSnapshots(currentLists, previousLists)
  const total = changes.newFollowers.length + changes.missingFollowers.length + changes.newFollowing.length + changes.stoppedFollowing.length
  return (
    <section className="comparison-card">
      <div className="comparison-card__header">
        <div className="section-heading-inline"><span className="section-icon"><ArrowLeftRight size={17} /></span><div><h2>Variações entre verificações</h2><p><strong>{formatDate(current.capturedAt)}</strong><span className="comparison-arrow">comparada a</span>{formatDate(previous.capturedAt)}</p></div></div>
        <button className="text-button" onClick={onGoToHistory}>Ver histórico <span aria-hidden="true">→</span></button>
      </div>
      {total === 0 ? (
        <div className="no-change-state"><span><Check size={16} /></span><div><strong>Nenhuma diferença encontrada</strong><p>As duas listas de conexões estão iguais.</p></div></div>
      ) : (
        <div className="change-grid">
          <ChangeGroup title="Novos seguidores" icon={<ArrowDownLeft size={15} />} entries={changes.newFollowers} tone="positive" emptyLabel="Nenhum novo seguidor" />
          <ChangeGroup title="Deixaram de aparecer" icon={<ArrowUpRight size={15} />} entries={changes.missingFollowers} tone="negative" emptyLabel="Nenhum perfil saiu da lista" />
          <ChangeGroup title="Começou a seguir" icon={<ArrowUpRight size={15} />} entries={changes.newFollowing} tone="positive" emptyLabel="Nenhum perfil novo" />
          <ChangeGroup title="Deixou de seguir" icon={<ArrowDownLeft size={15} />} entries={changes.stoppedFollowing} tone="negative" emptyLabel="Nenhuma mudança nessa lista" />
        </div>
      )}
      <p className="comparison-footnote"><Info size={13} /> “Deixaram de aparecer” descreve a diferença entre as verificações; não indica o motivo da mudança.</p>
    </section>
  )
}

function ScanDialog({
  isOpen,
  initialHandle,
  onClose,
  onScan,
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
          <div className="handle-input"><span>@</span><input id="profile-handle" value={handle} onChange={(event) => setHandle(event.target.value)} placeholder="nasa ou instagram.com/nasa" autoFocus disabled={scanning} /></div>
          <p className="field-hint">Aceita o @, o nome de usuário ou o link completo do perfil.</p>
          {invalid && <p className="field-validation" role="alert">Use de 1 a 30 letras, números, pontos ou sublinhados, ou cole um link do Instagram.</p>}
          <div className="scan-limits">
            <label className="field-label" htmlFor="scan-limit">Limite por lista</label>
            <div className="scan-limit-row">
              <select id="scan-limit" value={limit} onChange={(event) => setLimit(Number(event.target.value))} disabled={scanning}>
                <option value={1000}>1.000 perfis</option>
                <option value={5000}>5.000 perfis</option>
                <option value={10000}>10.000 perfis</option>
                <option value={50000}>50.000 perfis</option>
              </select>
              <span>Perfis com mais conexões que o limite serão registrados parcialmente.</span>
            </div>
          </div>
          {!connection.connected && (
            <div className="session-callout">
              <span className="session-callout__icon"><WifiOff size={16} /></span>
              <div><strong>Conecte sua sessão do Instagram</strong><p>O Fio usa o login já aberto no seu Firefox, sem sair deste computador.</p></div>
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
          <details className="inline-help">
            <summary><CircleHelp size={15} /> Como a verificação funciona?</summary>
            <p>O Fio abre o perfil em um navegador local, usando a sessão do Instagram do seu Firefox. Ele pagina as listas de seguidores e seguindo, salva tudo neste navegador e compara com a verificação anterior. Nada é publicado e nenhuma ação é feita no perfil.</p>
          </details>
        </div>
        <div className="dialog-footer">
          <span className="dialog-secure"><LockKeyhole size={13} /> Executado no seu computador</span>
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
  onSaveManual: (value: string, csrfToken: string) => void
  onClearManual: () => void
}) {
  const [manualOpen, setManualOpen] = useState(false)
  const [sessionInput, setSessionInput] = useState('')
  const [csrfToken, setCsrfToken] = useState('')
  const dialogRef = useDialogFocus(isOpen)
  useEffect(() => {
    if (isOpen) {
      setManualOpen(false)
      setSessionInput('')
      setCsrfToken('')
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
              {connection.connected && <small>{connection.source === 'firefox' ? `Lida do Firefox · expira em ${formatExpiry(connection.expiresAt)}` : 'Sessão manual salva · sem data de expiração'}</small>}
            </div>
          </div>
          <div className="connection-actions">
            <button className="button button--primary button--small" onClick={onDetect} disabled={busy}>{busy ? <span className="spinner" /> : <RefreshCw size={14} />} Verificar o Firefox de novo</button>
            {connection.source === 'manual' && <button className="button button--quiet button--small" onClick={onClearManual} disabled={busy}>Remover sessão manual</button>}
          </div>
          <div className="connection-steps">
            <h3>Como conectar</h3>
            <ol>
              <li><span>1</span><p>Abra o <strong>instagram.com no Firefox</strong> e confirme que você está logado.</p></li>
              <li><span>2</span><p>Volte aqui e clique em <strong>Verificar o Firefox de novo</strong>. O Fio lê o cookie de sessão local.</p></li>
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
              <p className="field-hint">Fica salvo só em <code>data/session.json</code>, neste computador. Você pode apagar quando quiser.</p>
              <button className="button button--outline button--small" onClick={() => onSaveManual(sessionInput, csrfToken)} disabled={busy || !sessionInput.trim()}>Salvar sessão manual</button>
            </div>
          )}
          {error && <div className="inline-error" role="alert"><Info size={15} />{error}</div>}
          <p className="connection-footnote"><Info size={13} /> O Instagram pode limitar listas muito grandes ou leituras muito frequentes. Use com moderação. Perfis privados só aparecem se a conta conectada já os seguir.</p>
        </div>
        <div className="dialog-footer"><span className="dialog-secure"><LockKeyhole size={13} /> Sessão local</span><div><button className="button button--primary" onClick={onClose}>Fechar</button></div></div>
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
          <div><span className="dialog-icon"><CircleHelp size={17} /></span><div><h2 id="help-title">Como funciona</h2><p>Uma verificação local, sem exportar dados.</p></div></div>
          <IconButton label="Fechar" onClick={onClose}><X size={18} /></IconButton>
        </div>
        <div className="dialog-content">
          <div className="connection-steps">
            <ol>
              <li><span>1</span><p>Deixe a sessão do Instagram ativa no <strong>Firefox</strong>. O Fio lê o cookie local, só neste computador.</p></li>
              <li><span>2</span><p>Digite um <strong>@ ou link de perfil público</strong> e escolha o limite por lista. O navegador de verificação abre o perfil e pagina seguidores e seguindo.</p></li>
              <li><span>3</span><p>As listas são salvas no <strong>IndexedDB do seu navegador</strong> e comparadas com a verificação anterior. Nada é publicado.</p></li>
            </ol>
          </div>
          <p className="connection-footnote"><Info size={13} /> O Instagram pode limitar listas muito grandes ou leituras muito frequentes. Perfis privados só aparecem se a conta conectada já os seguir.</p>
        </div>
        <div className="dialog-footer"><span className="dialog-secure"><LockKeyhole size={13} /> Sessão e listas locais</span><div><button className="button button--quiet" onClick={onOpenConnection}><PlugZap size={14} /> Conexão</button><button className="button button--primary" onClick={onClose}>Entendi</button></div></div>
      </section>
    </div>
  )
}

function DataDialog({
  isOpen,
  onClose,
  onExport,
  onRestoreFile,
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
  onRemove: () => void
  activeHandle: string
  snapshotCount: number
  accountsCount: number
  backupInputRef: React.RefObject<HTMLInputElement | null>
}) {
  const [confirmRemove, setConfirmRemove] = useState(false)
  const dialogRef = useDialogFocus(isOpen)
  useEffect(() => { if (isOpen) setConfirmRemove(false) }, [isOpen])
  if (!isOpen) return null
  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section ref={dialogRef} tabIndex={-1} className="dialog-card data-dialog" role="dialog" aria-modal="true" aria-labelledby="data-title" onKeyDown={(event) => trapDialogKeys(event, onClose)}>
        <div className="dialog-header">
          <div><span className="dialog-icon"><HardDrive size={17} /></span><div><h2 id="data-title">Dados neste navegador</h2><p>As listas ficam apenas neste navegador.</p></div></div>
          <IconButton label="Fechar" onClick={onClose}><X size={18} /></IconButton>
        </div>
        <div className="dialog-content">
          <div className="storage-summary"><div><span>Perfis</span><strong>{count(accountsCount)}</strong></div><div><span>Verificações guardadas</span><strong>{count(snapshotCount)}</strong></div></div>
          <div className="data-explanation"><ShieldCheck size={17} /><p>Os dados ficam no IndexedDB deste perfil do navegador. A verificação consulta o Instagram usando a sua sessão local; as listas não são enviadas para outro serviço. Exporte um backup antes de limpar os dados do navegador ou trocar de dispositivo.</p></div>
          <label className="backup-upload">
            <Archive size={17} /><span><strong>Restaurar um backup</strong><small>Adiciona ao histórico atual sem substituir os dados.</small></span><input ref={backupInputRef} type="file" accept=".json,application/json" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) onRestoreFile(file); event.target.value = '' }} /><span className="backup-upload__action">Escolher</span>
          </label>
          {activeHandle && <div className="remove-profile-row"><div><strong>Apagar @{activeHandle}</strong><span>Remove este perfil e todas as verificações dele.</span></div>{confirmRemove ? <div className="confirm-actions"><button className="button button--quiet button--small" onClick={() => setConfirmRemove(false)}>Cancelar</button><button className="button button--danger button--small" onClick={onRemove}>Apagar histórico</button></div> : <button className="button button--quiet button--small" onClick={() => setConfirmRemove(true)}><Trash2 size={14} /> Apagar</button>}</div>}
        </div>
        <div className="dialog-footer"><span className="dialog-secure"><LockKeyhole size={13} /> Armazenamento local</span><div><button className="button button--quiet" onClick={onClose}>Fechar</button><button className="button button--primary" onClick={onExport}><Download size={15} /> Baixar backup completo</button></div></div>
      </section>
    </div>
  )
}

function Overview({
  latest,
  previous,
  latestLists,
  previousLists,
  onGoToHistory,
  onScan,
  connection,
  onOpenConnection,
}: {
  latest: Snapshot | undefined
  previous: Snapshot | undefined
  latestLists: SnapshotLists | undefined
  previousLists: SnapshotLists | undefined
  onGoToHistory: () => void
  onScan: () => void
  connection: ConnectionStatus
  onOpenConnection: () => void
}) {
  if (!latest) return <EmptyWorkspace onScan={onScan} connection={connection} onOpenConnection={onOpenConnection} />
  const followerChange = previous ? latest.followersCount - previous.followersCount : undefined
  const followingChange = previous ? latest.followingCount - previous.followingCount : undefined
  return (
    <div className="overview-page">
      <div className="page-intro">
        <div><h2>Suas conexões, no tempo.</h2><p>Contagens da verificação mais recente e as mudanças desde a anterior.</p></div>
        <button className="button button--outline" onClick={onGoToHistory}><History size={15} /> Todas as verificações</button>
      </div>
      <div className="metrics-strip">
        <SnapshotMetric label="Seguidores" value={latest.followersCount} change={followerChange} caption="na verificação atual" />
        <SnapshotMetric label="Seguindo" value={latest.followingCount} change={followingChange} caption="na verificação atual" />
        <article className="capture-panel">
          <div className="capture-panel__head"><span className="capture-live"><span /> REGISTRADO</span></div>
          <p className="metric-label">Última verificação</p>
          <strong>{formatDate(latest.capturedAt)}</strong>
          <p className="metric-caption"><Clock3 size={13} /> {new Date(latest.capturedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} <span>·</span> comparação pronta</p>
        </article>
      </div>
      {(latest.truncated || latest.limitedByInstagram) && (
        <div className="scan-limit-note"><Info size={15} /><div><strong>Esta verificação foi limitada</strong><p>{latest.limitedByInstagram ? 'O Instagram limitou quantos perfis desta conta podem ser vistos.' : 'O limite escolhido por lista foi atingido.'} Aumente o limite na próxima verificação para capturar mais perfis.</p></div></div>
      )}
      <SnapshotComparison current={latest} previous={previous} currentLists={latestLists} previousLists={previousLists} onGoToHistory={onGoToHistory} />
      <div className="local-data-note"><span className="local-data-note__icon"><Archive size={16} /></span><p><strong>Salvo no dispositivo</strong><span>Verificação de {formatDateTime(latest.capturedAt)} · {sourceLabel(latest)}</span></p><button className="text-button" onClick={onGoToHistory}>Ver sequência <span aria-hidden="true">→</span></button></div>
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
      <div className="page-intro">
        <div><h2>Linha do tempo</h2><p>{count(snapshots.length)} {snapshots.length === 1 ? 'verificação guardada' : 'verificações guardadas'} para esta conta.</p></div>
        <button className="button button--primary" onClick={onScan}><Plus size={16} /> Nova verificação</button>
      </div>
      {snapshots.length >= 2 && (
        <section className="history-compare">
          <div className="history-compare__top"><div className="section-heading-inline"><span className="section-icon"><ArrowLeftRight size={17} /></span><div><h2>Comparar duas verificações</h2><p>Escolha os registros que quer colocar lado a lado.</p></div></div><span className="compare-tag">DIFERENÇAS</span></div>
          <div className="compare-selects">
            <label><span>Verificação anterior</span><select value={older?.snapshotKey ?? ''} onChange={(event) => setOlderKey(event.target.value)}>{chronological.map((snapshot) => <option key={snapshot.snapshotKey} value={snapshot.snapshotKey}>{formatDateTime(snapshot.capturedAt)} · {count(snapshot.followersCount)} seguidores</option>)}</select></label>
            <span className="compare-link"><ArrowLeftRight size={15} /></span>
            <label><span>Verificação atual</span><select value={newer?.snapshotKey ?? ''} onChange={(event) => setNewerKey(event.target.value)}>{chronological.map((snapshot) => <option key={snapshot.snapshotKey} value={snapshot.snapshotKey}>{formatDateTime(snapshot.capturedAt)} · {count(snapshot.followersCount)} seguidores</option>)}</select></label>
          </div>
          {older && newer && older.snapshotKey === newer.snapshotKey ? <p className="comparison-select-error">Escolha duas verificações diferentes para ver as variações.</p> : null}
          {older?.snapshotKey !== newer?.snapshotKey && !diff && <div className="history-diff-loading"><span className="spinner" /> Carregando listas salvas…</div>}
          {diff && older?.snapshotKey !== newer?.snapshotKey && (
            <div className="change-grid history-change-grid">
              <ChangeGroup title="Novos seguidores" icon={<ArrowDownLeft size={15} />} entries={diff.newFollowers} tone="positive" emptyLabel="Nenhum novo seguidor" />
              <ChangeGroup title="Deixaram de aparecer" icon={<ArrowUpRight size={15} />} entries={diff.missingFollowers} tone="negative" emptyLabel="Nenhum perfil saiu da lista" />
              <ChangeGroup title="Começou a seguir" icon={<ArrowUpRight size={15} />} entries={diff.newFollowing} tone="positive" emptyLabel="Nenhum perfil novo" />
              <ChangeGroup title="Deixou de seguir" icon={<ArrowDownLeft size={15} />} entries={diff.stoppedFollowing} tone="negative" emptyLabel="Nenhuma mudança nessa lista" />
            </div>
          )}
          <p className="comparison-footnote"><Info size={13} /> Uma diferença mostra o que mudou entre as verificações; ela não revela a razão da mudança.</p>
        </section>
      )}
      <section className="timeline-section">
        <div className="timeline-section__header"><div><h2>Todas as verificações</h2><p>As listas completas ficam guardadas em cada registro.</p></div><span className="timeline-section__range"><Clock3 size={14} /> Mais recente primeiro</span></div>
        {snapshots.length === 0 ? <div className="timeline-empty"><Archive size={22} /><strong>Nenhuma verificação ainda</strong><span>Faça a primeira verificação para iniciar seu histórico.</span><button className="button button--outline button--small" onClick={onScan}><ScanLine size={14} /> Verificar um perfil</button></div> : (
          <div className="timeline-list">
            {[...snapshots].sort((a, b) => b.capturedAt - a.capturedAt).map((snapshot, index, ordered) => {
              const previousSnapshot = ordered[index + 1]
              const followerDelta = previousSnapshot ? snapshot.followersCount - previousSnapshot.followersCount : null
              const followingDelta = previousSnapshot ? snapshot.followingCount - previousSnapshot.followingCount : null
              return (
                <article className="timeline-row" key={snapshot.snapshotKey}>
                  <div className="timeline-row__date"><span className={`timeline-dot ${index === 0 ? 'is-current' : ''}`} /><time>{formatDate(snapshot.capturedAt)}</time><span>{new Date(snapshot.capturedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span></div>
                  <div className="timeline-row__main"><strong>{index === 0 ? 'Verificação mais recente' : 'Registro de conexões'}</strong><span>{sourceLabel(snapshot)}</span></div>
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
  onSelectSnapshot,
  onScan,
  connection,
  onOpenConnection,
}: {
  snapshots: Snapshot[]
  selectedKey: string
  selectedLists: SnapshotLists | undefined
  onSelectSnapshot: (key: string) => void
  onScan: () => void
  connection: ConnectionStatus
  onOpenConnection: () => void
}) {
  const [listType, setListType] = useState<'followers' | 'following'>('followers')
  const [searchTerm, setSearchTerm] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const selectedSnapshot = snapshots.find((snapshot) => snapshot.snapshotKey === selectedKey) ?? snapshots[0]
  const currentList = selectedLists ? selectedLists[listType] : []
  const filtered = useMemo(() => {
    const query = searchTerm.trim().toLowerCase().replace(/^@/, '')
    return query ? currentList.filter((handle) => handle.includes(query)) : currentList
  }, [currentList, searchTerm])
  const rowVirtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => 52,
    overscan: 12,
  })

  if (!selectedSnapshot) return <EmptyWorkspace onScan={onScan} connection={connection} onOpenConnection={onOpenConnection} />
  if (!selectedLists) return <div className="network-loading"><span className="spinner spinner--large" /><span>Abrindo a lista salva…</span></div>
  return (
    <div className="network-page">
      <div className="page-intro">
        <div><h2>Pessoas nesta verificação</h2><p>Listas completas salvas para esta conta, em cada data registrada.</p></div>
        <span className="network-capture-date"><CalendarDays size={14} /> {formatDate(selectedSnapshot.capturedAt)}</span>
      </div>
      <section className="network-card">
        <div className="network-toolbar">
          <div className="network-toolbar__main">
            <div className="segmented-control" role="tablist" aria-label="Tipo de conexão">
              <button role="tab" aria-selected={listType === 'followers'} className={listType === 'followers' ? 'is-active' : ''} onClick={() => { setListType('followers'); setSearchTerm('') }}>Seguidores <span>{count(selectedSnapshot.followersCount)}</span></button>
              <button role="tab" aria-selected={listType === 'following'} className={listType === 'following' ? 'is-active' : ''} onClick={() => { setListType('following'); setSearchTerm('') }}>Seguindo <span>{count(selectedSnapshot.followingCount)}</span></button>
            </div>
            <label className="network-search"><Search size={15} /><input value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} placeholder="Buscar por @..." /></label>
          </div>
          <label className="network-snapshot-picker"><span>LISTA DA VERIFICAÇÃO</span><select value={selectedSnapshot.snapshotKey} onChange={(event) => { setSearchTerm(''); onSelectSnapshot(event.target.value) }}>{snapshots.map((snapshot) => <option key={snapshot.snapshotKey} value={snapshot.snapshotKey}>{formatDateTime(snapshot.capturedAt)}</option>)}</select></label>
        </div>
        <div className="network-list-header"><span>PERFIL</span><span>ABRIR NO INSTAGRAM</span></div>
        {filtered.length === 0 ? <div className="network-empty"><Search size={20} /><strong>{searchTerm ? 'Nenhum perfil encontrado' : 'Esta lista está vazia'}</strong><span>{searchTerm ? 'Tente buscar por outro nome.' : 'A verificação salva não contém perfis nesta lista.'}</span></div> : (
          <div className="network-list-viewport" ref={listRef}>
            <ul className="network-list" style={{ height: rowVirtualizer.getTotalSize() }}>
              {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                const handle = filtered[virtualRow.index]
                return <li key={handle} style={{ transform: `translateY(${virtualRow.start}px)` }}><span className="network-index">{String(virtualRow.index + 1).padStart(2, '0')}</span><span className="mini-avatar">{handle.slice(0, 1).toUpperCase()}</span><span className="network-handle"><strong>@{handle}</strong><small>Na verificação de {formatDate(selectedSnapshot.capturedAt)}</small></span><a href={`https://www.instagram.com/${encodeURIComponent(handle)}/`} target="_blank" rel="noreferrer" aria-label={`Abrir @${handle} no Instagram`} className="network-external"><ArrowUpRight size={15} /></a></li>
              })}
            </ul>
          </div>
        )}
        <div className="network-footer"><span>Exibindo {count(filtered.length)} de {count(currentList.length)} perfis</span><span><LockKeyhole size={12} /> Lista armazenada localmente</span></div>
      </section>
    </div>
  )
}

export default function App() {
  const [accounts, setAccounts] = useState<ProfileAccount[]>([])
  const [snapshots, setSnapshots] = useState<Snapshot[]>([])
  const [listsByKey, setListsByKey] = useState<Record<string, SnapshotLists>>({})
  const [activeHandle, setActiveHandle] = useState('')
  const [view, setView] = useState<View>('overview')
  const [ready, setReady] = useState(false)
  const [scanOpen, setScanOpen] = useState(false)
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
      try { saved = localStorage.getItem('fio.activeHandle') ?? '' } catch { /* A seleção pode permanecer só em memória. */ }
      const nextHandle = data.accounts.some((account) => account.handle === saved) ? saved ?? '' : data.accounts[0]?.handle ?? ''
      setActiveHandle(nextHandle)
      setReady(true)
    }).catch(() => {
      setNotice({ kind: 'error', message: 'Não consegui abrir o armazenamento local deste navegador.' })
      setReady(true)
    })
  }, [])

  useEffect(() => {
    if (activeHandle) {
      try { localStorage.setItem('fio.activeHandle', activeHandle) } catch { /* O histórico funciona sem persistir a seleção. */ }
    }
  }, [activeHandle])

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
  const latest = activeSnapshots[0]
  const previous = activeSnapshots[1]
  const networkSnapshot = activeSnapshots.find((snapshot) => snapshot.snapshotKey === networkSnapshotKey) ?? latest
  const pageTitle = view === 'overview' ? 'Painel' : view === 'history' ? 'Histórico' : 'Listas salvas'

  useEffect(() => {
    const historyNewer = activeSnapshots.find((snapshot) => snapshot.snapshotKey === newerKey) ?? activeSnapshots[0]
    const historyOlder = activeSnapshots.find((snapshot) => snapshot.snapshotKey === olderKey) ?? activeSnapshots[1]
    const keys = view === 'history'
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
    setConnection({ connected: false, source: null, expiresAt: null, cookieCount: 0, message })
  }

  const beginScan = () => {
    setScanError('')
    setScanOpen(true)
    getConnection().then(setConnection).catch(() => { /* O diálogo mostra o estado da última consulta. */ })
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

  const handleSaveManual = async (value: string, csrfToken: string) => {
    if (!value.trim()) {
      setConnectionError('Cole o sessionid ou o cookie do Instagram.')
      return
    }
    setConnectionBusy(true)
    setConnectionError('')
    try {
      setConnection(await saveManualConnection(value, csrfToken))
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
      setNotice({ kind: 'info', message: 'Sessão manual removida. O Fio voltou a procurar a sessão do Firefox.' })
    } catch (error) {
      setConnectionError(error instanceof ApiError ? error.message : 'Não consegui remover a sessão manual.')
    } finally {
      setConnectionBusy(false)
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
              : 'A verificação terminou, mas não consegui salvar as listas neste navegador.')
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
      saveBlob(`fio-backup-${today}.json`, content)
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
      setNotice({ kind: 'success', message: `O histórico de @${removedHandle} foi apagado deste navegador.` })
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
    setNetworkSnapshotKey(latest?.snapshotKey ?? '')
    setView('network')
  }
  const openSnapshotLists = (key: string) => {
    setNetworkSnapshotKey(key)
    setView('network')
  }
  const noticeIcon = notice?.kind === 'success' ? <Check size={15} /> : notice?.kind === 'error' ? <Info size={15} /> : <ShieldCheck size={15} />

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#inicio" onClick={(event) => { event.preventDefault(); setView('overview') }}>
          <span className="brand-mark"><span /><span /><span /></span>
          <span className="brand-word">fio<span>.</span><small>HISTÓRICO DE CONEXÕES</small></span>
        </a>
        <div className="account-switcher">
          <span className="sidebar-label">CONTA ATIVA</span>
          <label className="account-select-wrap">
            <span className="account-avatar">{activeHandle ? activeHandle.slice(0, 1).toUpperCase() : <UserRound size={15} />}</span>
            <select value={activeHandle} onChange={(event) => setAccount(event.target.value)} aria-label="Selecionar conta">
              {accounts.length === 0 ? <option value="">Nenhuma conta</option> : accounts.map((account) => <option key={account.handle} value={account.handle}>@{account.handle}</option>)}
            </select>
            <ChevronDown size={14} />
          </label>
          <button className="add-account-button" onClick={beginScan}><Plus size={14} /> Verificar outro perfil</button>
        </div>
        <nav className="primary-nav" aria-label="Navegação principal">
          <span className="sidebar-label">VISÃO GERAL</span>
          <button className={`nav-link ${view === 'overview' ? 'is-active' : ''}`} onClick={() => setView('overview')}><Activity size={17} /><span>Painel</span><span className="nav-link__indicator" /></button>
          <button className={`nav-link ${view === 'history' ? 'is-active' : ''}`} onClick={goToHistory}><History size={17} /><span>Histórico</span>{activeSnapshots.length > 0 && <span className="nav-count">{count(activeSnapshots.length)}</span>}</button>
          <button className={`nav-link ${view === 'network' ? 'is-active' : ''}`} onClick={goToNetwork}><UsersRound size={17} /><span>Listas salvas</span></button>
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-status"><span className="sidebar-status__icon">{connection.connected ? <ShieldCheck size={16} /> : <WifiOff size={16} />}</span><div><strong>{connection.connected ? 'Sessão do Instagram' : 'Sem sessão ativa'}</strong><span>{connection.connected ? 'Pronta para verificar' : 'Conecte para verificar'}</span></div><span className={`online-dot ${connection.connected ? '' : 'is-offline'}`} /></div>
          <button className="nav-link nav-link--subtle" onClick={openConnection}><PlugZap size={16} /><span>Conexão Instagram</span></button>
          <button className="nav-link nav-link--subtle" onClick={() => setDataOpen(true)}><HardDrive size={16} /><span>Dados e backup</span></button>
          <button className="nav-link nav-link--subtle" onClick={() => setHelpOpen(true)}><CircleHelp size={16} /><span>Como funciona</span></button>
          <div className="sidebar-version">FIO / LOCAL 1.0 <span>·</span> {connection.connected ? `SESSÃO ${connection.source === 'firefox' ? 'FIREFOX' : 'MANUAL'}` : 'SEM SESSÃO'}</div>
        </div>
      </aside>
      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumbs"><span>Fio</span><span className="breadcrumb-slash">/</span><strong>{pageTitle}</strong></div>
          <div className="topbar-actions">
            <span className="local-indicator"><span /> LOCAL</span>
            <button className="button button--primary topbar-import" onClick={beginScan}><ScanLine size={15} /> Nova verificação</button>
          </div>
        </header>
        {!ready ? <div className="loading-page"><span className="spinner spinner--large" /><p>Abrindo seu histórico local…</p></div> : (
          <div className="page-content">
            {notice && <div className={`notice notice--${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>{noticeIcon}<span>{notice.message}</span><button aria-label="Dispensar aviso" onClick={() => setNotice(null)}><X size={14} /></button></div>}
            {!activeHandle && accounts.length > 0 && <div className="account-empty-state"><UserRound size={18} /><span>Selecione uma conta para abrir o histórico.</span><select value="" onChange={(event) => setAccount(event.target.value)}><option value="" disabled>Selecionar conta</option>{accounts.map((account) => <option key={account.handle} value={account.handle}>@{account.handle}</option>)}</select></div>}
            {view === 'overview' && <Overview latest={latest} previous={previous} latestLists={latest ? listsByKey[latest.snapshotKey] : undefined} previousLists={previous ? listsByKey[previous.snapshotKey] : undefined} onGoToHistory={goToHistory} onScan={beginScan} connection={connection} onOpenConnection={openConnection} />}
            {view === 'history' && <HistoryPage snapshots={activeSnapshots} olderKey={olderKey} newerKey={newerKey} setOlderKey={setOlderKey} setNewerKey={setNewerKey} lists={listsByKey} onOpenSnapshot={openSnapshotLists} onScan={beginScan} />}
            {view === 'network' && <NetworkPage snapshots={activeSnapshots} selectedKey={networkSnapshot?.snapshotKey ?? ''} selectedLists={networkSnapshot ? listsByKey[networkSnapshot.snapshotKey] : undefined} onSelectSnapshot={setNetworkSnapshotKey} onScan={beginScan} connection={connection} onOpenConnection={openConnection} />}
            <footer className="page-footer"><span>Fio guarda somente o que você verifica.</span><span><LockKeyhole size={12} /> Privado · local · seu</span></footer>
          </div>
        )}
      </main>
      <ScanDialog isOpen={scanOpen} initialHandle={activeHandle} onClose={closeScan} onScan={handleStartScan} scanning={scanning} error={scanError} progress={progress} connection={connection} onOpenConnection={openConnection} />
      <ConnectionDialog isOpen={connectionOpen} onClose={() => setConnectionOpen(false)} connection={connection} busy={connectionBusy} error={connectionError} onDetect={refreshConnection} onSaveManual={handleSaveManual} onClearManual={handleClearManual} />
      <HelpDialog isOpen={helpOpen} onClose={() => setHelpOpen(false)} onOpenConnection={openConnection} />
      <DataDialog isOpen={dataOpen} onClose={() => setDataOpen(false)} onExport={handleExport} onRestoreFile={handleRestore} onRemove={handleRemoveAccount} activeHandle={activeHandle} snapshotCount={activeSnapshots.length} accountsCount={accounts.length} backupInputRef={restoreInputRef} />
      {restoreBusy && <div className="restore-overlay"><span className="spinner spinner--large" /><strong>Restaurando o backup…</strong><span>Seu histórico está sendo adicionado ao armazenamento local.</span></div>}
    </div>
  )
}
