import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import {
  Check,
  CircleAlert,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  X,
} from 'lucide-react'
import type { UpdateMode, UpdateSnapshot } from './updates'
import { formatUpdateBytes, formatUpdateDate } from './updates'
import type { UpdateOperation } from './useUpdates'

const MODE_LABELS: Record<UpdateMode, string> = {
  installed: 'Instalado',
  portable: 'Portátil',
  development: 'Desenvolvimento',
  docker: 'Docker',
  file: 'Modo arquivo',
  disabled: 'Desativado',
  unknown: 'Manual',
}

function useDialogFocus(isOpen: boolean) {
  const ref = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (!isOpen) return
    const dialog = ref.current
    if (!dialog) return
    const target = dialog.querySelector<HTMLElement>('[autofocus]:not([disabled]), button:not([disabled])')
    ;(target ?? dialog).focus()
  }, [isOpen])
  return ref
}

function trapDialogKeys(event: KeyboardEvent<HTMLElement>, onClose: () => void): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    onClose()
    return
  }
  if (event.key !== 'Tab') return
  const dialog = event.currentTarget
  const focusable = [...dialog.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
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

function IconButton({ children, label, onClick }: { children: ReactNode; label: string; onClick: () => void }) {
  return <button aria-label={label} title={label} className="icon-button" onClick={onClick}>{children}</button>
}

export function UpdateDialog({
  isOpen,
  onClose,
  snapshot,
  error,
  busy,
  connectionLost,
  appliedVersion,
  onCheck,
  onDownload,
  onApply,
  onReload,
}: {
  isOpen: boolean
  onClose: () => void
  snapshot: UpdateSnapshot | null
  error: string
  busy: UpdateOperation
  connectionLost: boolean
  appliedVersion: string
  onCheck: () => void
  onDownload: () => void
  onApply: () => void
  onReload: () => void
}) {
  const dialogRef = useDialogFocus(isOpen)
  const [confirmApply, setConfirmApply] = useState(false)
  useEffect(() => { setConfirmApply(false) }, [isOpen, snapshot?.status, snapshot?.availableVersion])

  if (!isOpen) return null

  const status = appliedVersion ? 'applied' : snapshot?.status ?? 'idle'
  const checking = busy === 'check' || status === 'checking'
  const downloading = busy === 'download' || status === 'downloading'
  const applying = busy === 'apply' || status === 'applying' || connectionLost
  const available = status === 'available' && snapshot?.availableVersion
  const downloaded = status === 'downloaded'
  const canApply = snapshot?.canApply ?? false
  const percent = Math.max(0, Math.min(100, snapshot?.progress?.percent ?? 0))
  const notes = (snapshot?.notes ?? '').replace(/^#{1,6}\s+/gm, '').trim()
  const mode = snapshot?.mode ? MODE_LABELS[snapshot.mode] : '—'
  const errorMessage = error
  const loading = !snapshot && !error
  const disabled = Boolean(snapshot) && (!snapshot?.canCheck || status === 'disabled')

  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !applying) onClose() }}>
      <section ref={dialogRef} tabIndex={-1} className="dialog-card update-dialog" role="dialog" aria-modal="true" aria-labelledby="update-title" onKeyDown={(event) => trapDialogKeys(event, onClose)}>
        <div className="dialog-header">
          <div><span className="dialog-icon"><RefreshCw size={17} /></span><div><h2 id="update-title">Atualizações</h2><p>Mantenha o Argos atualizado sem perder seus dados.</p></div></div>
          <IconButton label="Fechar" onClick={onClose}><X size={18} /></IconButton>
        </div>
        <div className="dialog-content update-dialog__content">
          <div className="update-versions">
            <div><span>Versão instalada</span><strong>v{snapshot?.currentVersion ?? '—'}</strong></div>
            <div><span>Versão disponível</span><strong>{snapshot?.availableVersion ? `v${snapshot.availableVersion}` : '—'}</strong></div>
            <div><span>Instalação</span><strong>{mode}</strong></div>
          </div>

          {errorMessage && !applying && (
            <div className="update-alert" role="alert"><CircleAlert size={15} /><span>{errorMessage}</span></div>
          )}

          {applying && (
            <div className="update-state update-state--busy" role="status" aria-live="polite">
              <Loader2 size={18} className="sweep-spin" />
              <div><strong>{connectionLost ? 'Reconectando ao Argos…' : 'Aplicando a atualização…'}</strong><p>{connectionLost ? 'O servidor foi reiniciado. O painel deve voltar sozinho em instantes.' : 'O Argos vai fechar e reabrir. Não feche o terminal que está rodando o servidor.'}</p></div>
            </div>
          )}

          {!applying && appliedVersion && (
            <div className="update-state update-state--success" role="status" aria-live="polite">
              <Check size={18} />
              <div><strong>Atualizado para v{appliedVersion}</strong><p>Recarregue o painel para usar a nova versão.</p></div>
              <button className="button button--primary button--small" onClick={onReload}>Recarregar painel</button>
            </div>
          )}

          {loading && (
            <div className="update-state update-state--busy" role="status" aria-live="polite">
              <Loader2 size={18} className="sweep-spin" />
              <div><strong>Carregando o estado das atualizações…</strong><p>Consultando o servidor local do Argos.</p></div>
            </div>
          )}

          {!applying && !appliedVersion && disabled && (
            <div className="update-state">
              <ShieldCheck size={18} />
              <div><strong>Atualização automática indisponível</strong><p>{snapshot?.reason ?? 'Baixe a release mais recente pelo GitHub.'}</p></div>
            </div>
          )}

          {!applying && !appliedVersion && !disabled && status === 'idle' && (
            <div className="update-state">
              <RefreshCw size={18} />
              <div><strong>Verifique se há uma nova versão</strong><p>O Argos consulta apenas a release oficial no GitHub. Nada é instalado sem sua confirmação.</p></div>
            </div>
          )}

          {!applying && !appliedVersion && !disabled && checking && (
            <div className="update-state update-state--busy" role="status" aria-live="polite">
              <Loader2 size={18} className="sweep-spin" />
              <div><strong>Verificando atualizações…</strong><p>Consultando a release mais recente no GitHub.</p></div>
            </div>
          )}

          {!applying && !appliedVersion && !disabled && status === 'upToDate' && (
            <div className="update-state update-state--success" role="status" aria-live="polite">
              <Check size={18} />
              <div><strong>Você está na versão mais recente</strong><p>O Argos já está atualizado.</p></div>
            </div>
          )}

          {!applying && !appliedVersion && !disabled && available && (
            <>
              <div className="update-release-heading">
                <div><strong>Versão v{snapshot.availableVersion} disponível</strong>{snapshot.publishedAt && <span>{formatUpdateDate(snapshot.publishedAt)}</span>}</div>
                <a className="update-link" href={snapshot.releaseUrl} target="_blank" rel="noreferrer">Ver no GitHub <ExternalLink size={13} /></a>
              </div>
              {notes && <pre className="update-notes" aria-label="Notas da versão">{notes}</pre>}
              {!canApply && <p className="update-hint">{snapshot.reason ?? 'Esta instalação não pode aplicar a atualização automaticamente. Baixe a release pelo GitHub.'}</p>}
            </>
          )}

          {!applying && !appliedVersion && !disabled && downloaded && (
            <div className="update-state update-state--success">
              <ShieldCheck size={18} />
              <div><strong>Atualização baixada e verificada</strong><p>O pacote foi conferido pelo SHA-256 da release. Seus dados locais não são alterados.</p></div>
            </div>
          )}

          {!applying && !appliedVersion && !disabled && downloading && (
            <div className="update-download" role="status" aria-live="polite">
              <div className="update-download__top"><span><Download size={14} /> Baixando e verificando o pacote…</span><strong>{percent}%</strong></div>
              <div className="update-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label="Progresso do download"><span style={{ width: `${percent}%` }} /></div>
              <span className="update-download__bytes">{formatUpdateBytes(snapshot?.progress?.transferredBytes ?? null)}{snapshot?.progress?.totalBytes ? ` de ${formatUpdateBytes(snapshot.progress.totalBytes)}` : ''}</span>
            </div>
          )}

          {!applying && !appliedVersion && status === 'error' && !disabled && (
            <div className="update-state">
              <CircleAlert size={18} />
              <div><strong>Não foi possível concluir</strong><p>{snapshot?.error?.message ?? 'Tente verificar novamente.'}</p></div>
            </div>
          )}

          {confirmApply && !applying && !appliedVersion && (
            <div className="update-consent" role="group" aria-label="Confirmar atualização">
              <strong>Instalar e reiniciar agora?</strong>
              <p>O Argos será fechado e reaberto na versão v{snapshot?.availableVersion}. O banco, as sessões e o perfil do Playwright continuam na pasta de dados.</p>
              <div className="update-actions">
                <button className="button button--primary button--small" onClick={() => { setConfirmApply(false); onApply() }}><RotateCw size={14} /> Instalar e reiniciar</button>
                <button className="button button--quiet button--small" onClick={() => setConfirmApply(false)}>Cancelar</button>
              </div>
            </div>
          )}

          <div className="update-actions update-actions--main">
            {!appliedVersion && !applying && !disabled && !loading && (
              <button className="button button--outline button--small" onClick={onCheck} disabled={busy !== '' || checking || downloading || downloaded}>
                <RefreshCw size={14} className={checking ? 'sweep-spin' : undefined} /> {checking ? 'Verificando…' : 'Verificar atualizações'}
              </button>
            )}
            {disabled && !appliedVersion && (
              <a className="button button--outline button--small" href={snapshot?.releaseUrl ?? 'https://github.com/leobrqz/argos/releases'} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Abrir releases no GitHub</a>
            )}
            {!snapshot && error && !applying && (
              <button className="button button--outline button--small" onClick={onCheck} disabled={busy !== ''}><RefreshCw size={14} /> Tentar novamente</button>
            )}
            {available && !confirmApply && canApply && (
              <button className="button button--primary button--small" onClick={onDownload} disabled={busy !== '' || downloading}><Download size={14} /> Baixar atualização</button>
            )}
            {available && !canApply && (
              <a className="button button--primary button--small" href={snapshot.releaseUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Baixar pelo GitHub</a>
            )}
            {downloaded && !confirmApply && (
              <button className="button button--primary button--small" onClick={() => setConfirmApply(true)} disabled={busy !== ''}><RotateCw size={14} /> Instalar e reiniciar</button>
            )}
            {available && !confirmApply && (
              <button className="button button--quiet button--small" onClick={onClose}>Agora não</button>
            )}
          </div>

          <p className="update-footnote"><ShieldCheck size={13} /> A atualização só é aplicada depois da sua confirmação. O histórico, as notas e o layout do grafo ficam intactos.</p>
        </div>
      </section>
    </div>
  )
}
