import { useCallback, useEffect, useRef, useState } from 'react'
import {
  applyUpdate,
  checkForUpdates,
  downloadUpdate,
  loadUpdateState,
  updateErrorText,
  type UpdateSnapshot,
} from './updates'

export type UpdateOperation = '' | 'check' | 'download' | 'apply'

const POLL_BUSY_MS = 1200
const POLL_IDLE_MS = 30000
const APPLY_TIMEOUT_MS = 90_000

export function useUpdates() {
  const [snapshot, setSnapshot] = useState<UpdateSnapshot | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<UpdateOperation>('')
  const [connectionLost, setConnectionLost] = useState(false)
  const [appliedVersion, setAppliedVersion] = useState('')
  const applyingRef = useRef(false)
  const targetVersionRef = useRef('')
  const applyStartedAtRef = useRef(0)

  const refresh = useCallback(async () => {
    try {
      const next = await loadUpdateState()
      setSnapshot(next)
      setConnectionLost(false)
      setError('')
      if (applyingRef.current) {
        if (next.currentVersion === targetVersionRef.current) {
          applyingRef.current = false
          setConnectionLost(false)
          setAppliedVersion(next.currentVersion)
          setBusy('')
        } else if (Date.now() - applyStartedAtRef.current > APPLY_TIMEOUT_MS) {
          applyingRef.current = false
          setBusy('')
          setError('A atualização não foi concluída a tempo. O Argos continua na versão anterior.')
        }
      }
      return next
    } catch (cause) {
      if (applyingRef.current) {
        setConnectionLost(true)
        if (Date.now() - applyStartedAtRef.current > APPLY_TIMEOUT_MS) {
          applyingRef.current = false
          setBusy('')
          setError('Não consegui reconectar depois da atualização. Confira se o Argos ainda está aberto.')
        }
        return null
      }
      setError(updateErrorText(cause))
      return null
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    const waiting = applyingRef.current
      || snapshot?.status === 'checking'
      || snapshot?.status === 'downloading'
      || snapshot?.status === 'applying'
    const timer = window.setInterval(() => { void refresh() }, waiting ? POLL_BUSY_MS : POLL_IDLE_MS)
    return () => window.clearInterval(timer)
  }, [refresh, snapshot?.status, connectionLost])

  const check = useCallback(async () => {
    if (busy) return
    setBusy('check')
    setError('')
    try {
      setSnapshot(await checkForUpdates())
    } catch (cause) {
      setError(updateErrorText(cause))
    } finally {
      setBusy('')
    }
  }, [busy])

  const download = useCallback(async () => {
    if (busy) return
    setBusy('download')
    setError('')
    try {
      setSnapshot(await downloadUpdate())
    } catch (cause) {
      setError(updateErrorText(cause))
    } finally {
      setBusy('')
    }
  }, [busy])

  const apply = useCallback(async () => {
    if (busy || !snapshot?.availableVersion) return
    targetVersionRef.current = snapshot.availableVersion
    applyStartedAtRef.current = Date.now()
    applyingRef.current = true
    setBusy('apply')
    setError('')
    setConnectionLost(false)
    try {
      setSnapshot(await applyUpdate())
    } catch (cause) {
      applyingRef.current = false
      setBusy('')
      setError(updateErrorText(cause))
    }
  }, [busy, snapshot?.availableVersion])

  const reload = useCallback(() => {
    window.location.reload()
  }, [])

  const dismissError = useCallback(() => setError(''), [])

  return {
    snapshot,
    error,
    busy,
    connectionLost,
    appliedVersion,
    refresh,
    check,
    download,
    apply,
    reload,
    dismissError,
  }
}
