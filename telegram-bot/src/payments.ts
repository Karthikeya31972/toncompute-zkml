import { INFERENCE_PRICE_NANO, type EscrowReader } from './escrow'
import * as messages from './messages'
import type { RequestStatus } from './models'
import type { PendingRequest } from './store'

export const INFERENCE_MODEL = 'tiny_sequential.onnx'
export const INFERENCE_MIN_VRAM_GB = 2
export const MAX_DISPATCH_ATTEMPTS = 8

const POLL_INTERVAL_MS = 5_000
const RETRY_BASE_MS = 5_000
const RETRY_MAX_MS = 60_000
/** Keeps a keyless TonCenter client under its one-request-per-second limit. */
const CHAIN_READ_SPACING_MS = 1_100

export type InferenceJob = {
  requestId: string
  prompt: string
  model: string
  minVram: number
  telegramId: number
}

/** `rejected` is permanent (the backend refused the job); `unavailable` is retried. */
export type DispatchOutcome = 'accepted' | 'rejected' | 'unavailable'

export type PaymentStore = {
  listAwaitingPayment(): Promise<PendingRequest[]>
  listDispatchable(now: Date): Promise<PendingRequest[]>
  transition(requestId: string, from: RequestStatus, to: RequestStatus): Promise<boolean>
  scheduleDispatchRetry(requestId: string, nextDispatchAt: Date): Promise<void>
}

export type ReconcilerDeps = {
  store: PaymentStore
  escrow: EscrowReader
  submit(job: InferenceJob): Promise<DispatchOutcome>
  /** Must not reject; delivery failures are the caller's to log. */
  notify(chatId: number, html: string): Promise<void>
  chainReadSpacingMs?: number
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function confirmPayments(deps: ReconcilerDeps, now: Date) {
  const spacing = deps.chainReadSpacingMs ?? CHAIN_READ_SPACING_MS
  const awaiting = await deps.store.listAwaitingPayment()

  for (const [index, request] of awaiting.entries()) {
    if (index > 0 && spacing > 0) await sleep(spacing)

    let locked: bigint
    try {
      locked = await deps.escrow.lockedAmount(request.requestId)
    } catch (error) {
      // An unreadable chain is not evidence of non-payment, so never expire on it.
      console.error(`[payments] reading escrow for ${request.requestId}:`, (error as Error).message)
      continue
    }

    if (locked >= INFERENCE_PRICE_NANO) {
      if (await deps.store.transition(request.requestId, 'awaiting_payment', 'paid')) {
        await deps.notify(request.chatId, messages.paymentConfirmed(request.requestId))
      }
    } else if (request.paymentDeadline <= now) {
      if (await deps.store.transition(request.requestId, 'awaiting_payment', 'expired')) {
        await deps.notify(request.chatId, messages.paymentExpired(request.requestId))
      }
    }
  }
}

async function dispatch(deps: ReconcilerDeps, request: PendingRequest, now: Date) {
  const outcome = await deps
    .submit({
      requestId: request.requestId,
      prompt: request.prompt,
      model: INFERENCE_MODEL,
      minVram: INFERENCE_MIN_VRAM_GB,
      telegramId: request.telegramId,
    })
    .catch((): DispatchOutcome => 'unavailable')

  if (outcome === 'accepted') {
    // False when the completion webhook already arrived, which is fine.
    await deps.store.transition(request.requestId, 'paid', 'dispatched')
    return
  }

  const attempts = request.dispatchAttempts + 1
  if (outcome === 'rejected' || attempts >= MAX_DISPATCH_ATTEMPTS) {
    if (await deps.store.transition(request.requestId, 'paid', 'failed')) {
      await deps.notify(request.chatId, messages.dispatchFailed(request.requestId))
    }
    return
  }

  const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** request.dispatchAttempts)
  await deps.store.scheduleDispatchRetry(request.requestId, new Date(now.getTime() + delay))
}

/**
 * One pass over everything in flight. All state lives in MongoDB and on-chain,
 * so a restarted bot resumes paid requests instead of losing them.
 */
export async function reconcileOnce(deps: ReconcilerDeps, now = new Date()) {
  await confirmPayments(deps, now)
  for (const request of await deps.store.listDispatchable(now)) {
    await dispatch(deps, request, now)
  }
}

export function startReconciler(deps: ReconcilerDeps): () => void {
  let stopped = false
  let timer: NodeJS.Timeout | undefined

  const tick = async () => {
    try {
      await reconcileOnce(deps)
    } catch (error) {
      console.error('[payments] reconcile pass failed:', (error as Error).message)
    }
    if (!stopped) timer = setTimeout(tick, POLL_INTERVAL_MS)
  }
  void tick()

  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
