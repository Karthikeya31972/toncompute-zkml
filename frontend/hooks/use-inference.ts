'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type {
  InferenceSocketEvent,
  SubscribeToRequest,
} from '@/hooks/use-inference-socket'
import { API_URL } from '@/lib/config'
import { LEADERBOARD } from '@/lib/mock-data'

const SUBMIT_TIMEOUT_MS = 10_000
const LIVE_EVENT_TIMEOUT_MS = 120_000
const VERIFICATION_STEP = 3

export type EscrowSplit = { node: number; treasury: number }

export type ProofDetails = {
  requestId: string
  workerAddress: string | null
  proofHash: string | null
  settlementMs: number | null
  split: EscrowSplit
}

export type SlashDetails = {
  workerAddress: string | null
  reason: string | null
}

export type InferencePhase =
  | 'idle'
  | 'submitting'
  | 'running'
  | 'completed'
  | 'slashed'
  | 'error'

export type InferenceRun = {
  phase: InferencePhase
  mode: 'live' | 'simulated' | null
  /** Index of the step currently highlighted; -1 before the first event. */
  activeStep: number
  requestId: string | null
  result: string | null
  proof: ProofDetails | null
  slash: SlashDetails | null
  error: string | null
  split: EscrowSplit
}

export type InferenceRequest = {
  prompt: string
  model: string
  minVram: number
  walletAddress: string | null
  feePercent: number
}

type ActiveRun = {
  requestId: string
  controller: AbortController
  timers: number[]
  unsubscribe: () => void
  sawEvent: boolean
}

const IDLE_RUN: InferenceRun = {
  phase: 'idle',
  mode: null,
  activeStep: -1,
  requestId: null,
  result: null,
  proof: null,
  slash: null,
  error: null,
  split: { node: 95, treasury: 5 },
}

function randomHex(byteLength: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function createRequestId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // randomUUID is unavailable on insecure (non-localhost http) origins.
  const hex = randomHex(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

function asString(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (value === undefined || value === null) return null
  return JSON.stringify(value, null, 2)
}

function asNumber(value: unknown): number | null {
  const parsed = typeof value === 'string' ? Number(value) : value
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const body = await response.clone().json()
    const detail = body?.error ?? body?.message
    if (typeof detail === 'string' && detail) return detail
  } catch {
    // Non-JSON error body; fall through to the status line.
  }
  return `Backend rejected the request (HTTP ${response.status}).`
}

function buildSimulatedResult(request: InferenceRequest): string {
  if (request.model.endsWith('.onnx')) {
    return [
      'Simulated zkML test run — no backend was reached.',
      '',
      `model: ${request.model}`,
      'output tensor: [0.1284, -0.4471, 0.9032, 0.0517]',
      'ezkl: witness generated, proof verified against the on-chain verifier key.',
    ].join('\n')
  }

  return [
    'Simulated response — start the Express backend to stream real model output.',
    '',
    'A zk-SNARK lets the node commit to the model and its inputs, then publish a short proof that the reported output is exactly what that committed circuit produces. The verifier checks the proof in milliseconds, so the weights stay private while a wrong or fabricated answer cannot pass verification.',
  ].join('\n')
}

export function useInference({
  subscribe,
  isLiveWallet = false,
  lockEscrow,
  onLiveAttempt,
  onSimulatedFallback,
}: {
  subscribe: SubscribeToRequest
  isLiveWallet?: boolean
  lockEscrow?: (requestId: string) => Promise<void>
  onLiveAttempt?: () => void
  onSimulatedFallback?: () => void
}) {
  const [run, setRun] = useState<InferenceRun>(IDLE_RUN)
  const activeRef = useRef<ActiveRun | null>(null)

  const teardown = useCallback(() => {
    const active = activeRef.current
    if (!active) return
    activeRef.current = null
    active.unsubscribe()
    active.controller.abort()
    active.timers.forEach((timer) => window.clearTimeout(timer))
  }, [])

  useEffect(() => teardown, [teardown])

  const start = useCallback(
    async (request: InferenceRequest) => {
      teardown()

      const requestId = createRequestId()
      const split: EscrowSplit = {
        node: 100 - request.feePercent,
        treasury: request.feePercent,
      }
      const active: ActiveRun = {
        requestId,
        controller: new AbortController(),
        timers: [],
        unsubscribe: () => {},
        sawEvent: false,
      }
      activeRef.current = active

      const isCurrent = () => activeRef.current === active
      const update = (patch: (previous: InferenceRun) => InferenceRun) =>
        setRun((previous) =>
          previous.requestId === requestId ? patch(previous) : previous,
        )
      const schedule = (delayMs: number, callback: () => void) => {
        const timer = window.setTimeout(() => {
          if (isCurrent()) callback()
        }, delayMs)
        active.timers.push(timer)
        return timer
      }
      const advance = (step: number, mode: 'live' | 'simulated') =>
        update((previous) => ({
          ...previous,
          phase: 'running',
          mode,
          activeStep: Math.max(previous.activeStep, step),
        }))
      const complete = (
        mode: 'live' | 'simulated',
        result: string | null,
        proof: Omit<ProofDetails, 'requestId' | 'split'>,
      ) => {
        update((previous) => ({
          ...previous,
          phase: 'completed',
          mode,
          activeStep: VERIFICATION_STEP,
          result,
          proof: { requestId, split, ...proof },
        }))
        teardown()
      }
      const startEventWatchdog = () =>
        schedule(LIVE_EVENT_TIMEOUT_MS, () => {
          update((previous) => ({
            ...previous,
            phase: 'error',
            error:
              'The backend accepted the request but no completion event arrived over the WebSocket.',
          }))
          teardown()
        })

      const handleEvent = ({ event, payload }: InferenceSocketEvent) => {
        if (!isCurrent()) return
        active.sawEvent = true

        switch (event) {
          case 'escrow_locked':
            advance(0, 'live')
            break
          case 'task_dispatched':
            advance(1, 'live')
            break
          case 'proof_generating':
            advance(2, 'live')
            break
          case 'task_completed':
            complete('live', asString(payload.result), {
              workerAddress: asString(payload.workerAddress),
              proofHash: asString(payload.proofHash),
              settlementMs: asNumber(payload.settlementMs),
            })
            break
          case 'task_slashed':
            update((previous) => ({
              ...previous,
              phase: 'slashed',
              mode: 'live',
              activeStep: VERIFICATION_STEP,
              slash: {
                workerAddress: asString(payload.workerAddress),
                reason: asString(payload.reason),
              },
            }))
            teardown()
            break
        }
      }

      const simulate = () => {
        const worker =
          LEADERBOARD.find((node) => node.status === 'Idle') ?? LEADERBOARD[0]

        advance(0, 'simulated')
        schedule(800, () => advance(1, 'simulated'))
        schedule(1_700, () => advance(2, 'simulated'))
        schedule(3_900, () =>
          complete('simulated', buildSimulatedResult(request), {
            workerAddress: worker.address,
            proofHash: `0x${randomHex(32)}`,
            settlementMs: 380 + Math.round(Math.random() * 45),
          }),
        )
      }

      setRun({ ...IDLE_RUN, phase: 'submitting', requestId, split })

      // Ensure the WebSocket starts connecting before POST /inference, even if /metrics is still pending.
      onLiveAttempt?.()
      active.unsubscribe = subscribe(requestId, handleEvent)

      if (isLiveWallet && lockEscrow) {
        try {
          await lockEscrow(requestId)
          if (!isCurrent()) return
        } catch (error) {
          if (!isCurrent()) return
          const message =
            error instanceof Error && error.message
              ? error.message
              : 'Escrow LockPayment transaction was not completed.'
          update((previous) => ({
            ...previous,
            phase: 'error',
            error: message,
          }))
          teardown()
          return
        }
      }

      const submitTimer = schedule(SUBMIT_TIMEOUT_MS, () =>
        active.controller.abort(),
      )

      try {
        const response = await fetch(`${API_URL}/inference`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requestId,
            prompt: request.prompt,
            model: request.model,
            minVram: request.minVram,
            walletAddress: request.walletAddress,
          }),
          signal: active.controller.signal,
        })
        window.clearTimeout(submitTimer)
        if (!isCurrent()) return

        if (!response.ok) {
          const message = await readErrorMessage(response)
          update((previous) => ({ ...previous, phase: 'error', error: message }))
          teardown()
          return
        }

        update((previous) =>
          previous.phase === 'submitting'
            ? { ...previous, phase: 'running', mode: 'live' }
            : previous,
        )
        startEventWatchdog()
      } catch {
        window.clearTimeout(submitTimer)
        if (!isCurrent()) return

        if (active.sawEvent) {
          // The POST stalled but the backend is clearly processing this request.
          startEventWatchdog()
          return
        }

        active.unsubscribe()
        active.unsubscribe = () => {}

        if (isLiveWallet) {
          update((previous) => ({
            ...previous,
            phase: 'error',
            error: `TON escrow transaction was sent for request ${requestId}, but the backend was unreachable. If unsettled, you can reclaim it from SurgeEscrow after 24 hours.`,
          }))
          teardown()
          return
        }

        onSimulatedFallback?.()
        toast.info('Backend unreachable — running simulated flow.')
        simulate()
      }
    },
    [isLiveWallet, lockEscrow, onLiveAttempt, onSimulatedFallback, subscribe, teardown],
  )

  return { run, start }
}
