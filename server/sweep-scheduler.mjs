import { buildRunSummary, computeRunSchedule, manualRunSchedule, summarizeChange, webhookPayload } from './sweep-core.mjs'
import { radarPayload } from './radar-core.mjs'

const BUSY_RETRY_MS = 5000

function sleep(ms) {
  return new Promise((resolve) => { setTimeout(resolve, ms) })
}

export function createSweepScheduler({
  archive,
  startScan,
  deliver = async () => {},
  evaluateRules = async () => {},
  logger = console,
  tickMs = 15000,
}) {
  const activeRuns = new Map()
  const queue = []
  let scanBusy = false
  let ticking = false
  let timer = null
  let stopped = false

  function activeForSweep(sweepId) {
    for (const state of activeRuns.values()) {
      if (state.sweep.id === sweepId) return state
    }
    return null
  }

  async function send(event, sweep, run, items, extra = {}) {
    try {
      await deliver(event, webhookPayload({ event, sweep, run, items, ...extra }))
    } catch (error) {
      logger.error?.('[argos] falha ao entregar webhook:', error)
    }
  }

  function startDueSweeps() {
    const now = Date.now()
    const due = archive.findDueSweeps(now)
    for (const sweep of due) {
      if (activeForSweep(sweep.id)) continue
      const scheduledFor = sweep.nextRunAt ?? now
      const schedule = computeRunSchedule(sweep.items, scheduledFor)
      const run = archive.createSweepRun({ sweep, trigger: 'scheduled', scheduledFor, items: schedule })
      archive.advanceSweepSchedule(sweep.id, now)
      const state = { sweep, run, items: run.items, cancelRequested: false, errorMessage: '' }
      activeRuns.set(run.id, state)
      logger.log?.(`[argos] varredura "${sweep.name}" iniciada (${run.items.length} perfis)`)
      void send('started', sweep, run, run.items)
    }
  }

  function enqueueDueItems() {
    const now = Date.now()
    for (const state of activeRuns.values()) {
      if (state.cancelRequested) continue
      for (const item of state.items) {
        if (item.status !== 'pending') continue
        if (item.scheduledAt && item.scheduledAt > now + 750) continue
        if (queue.some((entry) => entry.runItemId === item.id)) continue
        archive.updateSweepRunItem(item.id, { status: 'queued' })
        item.status = 'queued'
        queue.push({
          runId: state.run.id,
          runItemId: item.id,
          handle: item.handle,
          limit: item.limit,
          attempts: 0,
        })
      }
    }
  }

  async function finalizeRuns() {
    for (const [runId, state] of [...activeRuns.entries()]) {
      const run = archive.loadSweepRun(runId)
      if (!run) {
        activeRuns.delete(runId)
        continue
      }
      const terminal = run.items.every((item) => ['done', 'error', 'skipped'].includes(item.status))
      if (!terminal) continue

      const summary = buildRunSummary(run.items)
      const cancelled = Boolean(run.cancelRequested)
      const status = state.errorMessage ? 'error' : cancelled ? 'cancelled' : summary.status
      const updated = archive.updateSweepRun(runId, {
        status,
        finishedAt: Date.now(),
        summary,
        error: state.errorMessage ?? null,
      })
      if (!updated) {
        activeRuns.delete(runId)
        continue
      }
      if (state.sweep.recurrence === 'once' && state.run.trigger === 'scheduled') {
        archive.setSweepEnabled(state.sweep.id, false)
      }
      activeRuns.delete(runId)
      logger.log?.(`[argos] varredura "${state.sweep.name}" ${status} (${summary.done}/${summary.total} ok)`)
      void send('finished', state.sweep, updated, updated.items, {
        error: state.errorMessage ?? (status === 'error' ? 'Todos os perfis falharam.' : ''),
      })
    }
  }

  function setStateStatus(state, itemId, status) {
    const item = state?.items.find((entry) => entry.id === itemId)
    if (item) item.status = status
  }

  async function processQueue() {
    if (stopped || scanBusy) return
    const next = queue.shift()
    if (!next) return
    const state = activeRuns.get(next.runId)
    if (!state || state.cancelRequested) {
      archive.updateSweepRunItem(next.runItemId, {
        status: 'skipped',
        finishedAt: Date.now(),
        error: state?.cancelRequested ? 'Cancelada pelo usuário.' : 'Varredura encerrada.',
      })
      void processQueue()
      return
    }

    scanBusy = true
    archive.updateSweepRunItem(next.runItemId, { status: 'running', startedAt: Date.now() })
    setStateStatus(state, next.runItemId, 'running')
    try {
      const job = await startScan({ username: next.handle, limit: next.limit })
      if (!job || job.status !== 'done' || !job.result) {
        const error = job?.error
        const failure = new Error(error?.message ?? 'A verificação não terminou.')
        failure.code = error?.code ?? 'scan_failed'
        throw failure
      }
      const result = job.result
      const previous = archive.getLatestSnapshot(next.handle)
      const previousLists = previous ? archive.loadSnapshotLists(previous.snapshotKey) : null
      const snapshot = archive.saveSnapshot(next.handle, {
        followers: result.followers,
        following: result.following,
        sourceFiles: ['varredura agendada'],
        truncated: result.truncated,
        limitedByInstagram: result.limitedByInstagram,
        userId: result.profile?.userId,
      })
      const summary = summarizeChange({
        handle: next.handle,
        before: previous,
        after: snapshot,
        previousLists,
        lists: { followers: result.followers, following: result.following },
        truncated: result.truncated,
        limitedByInstagram: result.limitedByInstagram,
      })
      archive.updateSweepRunItem(next.runItemId, {
        status: 'done',
        finishedAt: Date.now(),
        summary,
      })
      setStateStatus(state, next.runItemId, 'done')
      const snapshotEvents = archive.buildSnapshotEvents(next.handle, snapshot.snapshotKey)
      if (snapshot.identityChange) {
        snapshotEvents.push({
          type: 'identity-change',
          handle: snapshot.identityChange.to,
          account: snapshot.identityChange.to,
          at: snapshot.identityChange.detectedAt,
          from: snapshot.identityChange.from,
          to: snapshot.identityChange.to,
        })
      }
      if (snapshotEvents.length > 0) void evaluateRules(snapshotEvents)
      const radar = archive.refreshRadar()
      if (radar.changes.length > 0) {
        void deliver('radar', radarPayload(radar))
        void evaluateRules(radar.changes.map((change) => ({
          type: change.type === 'appeared' ? 'radar-appeared' : change.type === 'disappeared' ? 'radar-disappeared' : 'radar-relation',
          handle: change.handle,
          account: change.account,
          at: radar.at,
          from: change.from,
          to: change.to,
        })))
      }
    } catch (error) {
      const code = error?.code ?? ''
      if (code === 'scan_busy' && next.attempts < 6) {
        next.attempts += 1
        const item = state.items.find((entry) => entry.id === next.runItemId)
        if (item) item.status = 'queued'
        setTimeout(() => {
          queue.unshift(next)
          void processQueue()
        }, BUSY_RETRY_MS)
        return
      }
      const message = error instanceof Error ? error.message : 'Erro desconhecido na verificação.'
      archive.updateSweepRunItem(next.runItemId, {
        status: 'error',
        finishedAt: Date.now(),
        error: message,
      })
      setStateStatus(state, next.runItemId, 'error')
      const failedRun = archive.loadSweepRun(next.runId)
      const failedItem = failedRun?.items.find((entry) => entry.id === next.runItemId) ?? null
      logger.error?.(`[argos] varredura "${state.sweep.name}": @${next.handle} falhou — ${message}`)
      void send('error', state.sweep, failedRun ?? state.run, failedRun?.items ?? state.items, {
        item: failedItem,
        error: message,
      })
      if (code === 'no_session' || code === 'session_expired') {
        state.errorMessage = message
        archive.updateSweepRun(next.runId, { cancelRequested: true })
        state.cancelRequested = true
        for (const item of state.items) {
          if (item.status === 'pending' || item.status === 'queued') {
            archive.updateSweepRunItem(item.id, {
              status: 'skipped',
              finishedAt: Date.now(),
              error: 'Sessão do Instagram indisponível.',
            })
            item.status = 'skipped'
          }
        }
        for (let index = queue.length - 1; index >= 0; index -= 1) {
          if (queue[index].runId === next.runId) queue.splice(index, 1)
        }
      }
    } finally {
      scanBusy = false
      await finalizeRuns()
      void processQueue()
    }
  }

  async function tick() {
    if (stopped || ticking) return
    ticking = true
    try {
      startDueSweeps()
      enqueueDueItems()
      await finalizeRuns()
      void processQueue()
    } catch (error) {
      logger.error?.('[argos] falha no agendador de varreduras:', error)
    } finally {
      ticking = false
    }
  }

  function start() {
    stopped = false
    const interrupted = archive.markInterruptedSweepRuns()
    if (interrupted > 0) logger.log?.(`[argos] ${interrupted} varredura(s) interrompida(s) marcada(s) como erro.`)
    void tick()
    timer = setInterval(() => { void tick() }, tickMs)
    timer.unref?.()
  }

  function stop() {
    stopped = true
    if (timer) clearInterval(timer)
    timer = null
  }

  function runNow(sweepId) {
    const sweep = archive.loadSweep(sweepId)
    if (!sweep) throw new Error('Varredura não encontrada.')
    if (activeForSweep(sweepId)) throw new Error('Esta varredura já está em execução.')
    const schedule = manualRunSchedule(sweep.items)
    const run = archive.createSweepRun({ sweep, trigger: 'manual', scheduledFor: Date.now(), items: schedule })
    const state = { sweep, run, items: run.items, cancelRequested: false, errorMessage: '' }
    activeRuns.set(run.id, state)
    logger.log?.(`[argos] varredura "${sweep.name}" iniciada manualmente`)
    void send('started', sweep, run, run.items)
    void tick()
    return run
  }

  function cancel(runId) {
    const run = archive.cancelSweepRun(runId)
    const state = activeRuns.get(runId)
    if (state) state.cancelRequested = true
    if (run) {
      for (const item of state?.items ?? []) {
        if (item.status === 'pending' || item.status === 'queued') item.status = 'skipped'
      }
    }
    return run
  }

  return { start, stop, tick, runNow, cancel }
}
