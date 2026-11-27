'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { WS_URL } from '@/lib/config'

export const INFERENCE_EVENTS = [
  'escrow_locked',
  'task_dispatched',
  'proof_generating',
  'task_completed',
  'task_slashed',
] as const

export type InferenceEventName = (typeof INFERENCE_EVENTS)[number]

export type InferenceSocketEvent = {
  event: InferenceEventName
  requestId: string
  payload: Record<string, unknown>
}

export type SocketStatus = 'idle' | 'connecting' | 'open' | 'closed'

export type InferenceEventListener = (event: InferenceSocketEvent) => void
export type SubscribeToRequest = (
  requestId: string,
  listener: InferenceEventListener,
) => () => void

const RECONNECT_BASE_MS = 1_000
const RECONNECT_MAX_MS = 30_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isInferenceEvent(name: unknown): name is InferenceEventName {
  return (
    typeof name === 'string' &&
    (INFERENCE_EVENTS as readonly string[]).includes(name)
  )
}

/**
 * Accepts `{ event, requestId, ... }` as well as `{ type, data: { requestId, ... } }`
 * so the hook tolerates either common server envelope.
 */
function parseSocketMessage(raw: unknown): InferenceSocketEvent | null {
  if (typeof raw !== 'string') return null

  let message: unknown
  try {
    message = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(message)) return null

  const nested = isRecord(message.data)
    ? message.data
    : isRecord(message.payload)
      ? message.payload
      : {}
  const payload = { ...message, ...nested }
  const name = message.event ?? message.type
  const requestId = payload.requestId

  if (!isInferenceEvent(name) || typeof requestId !== 'string') return null
  return { event: name, requestId, payload }
}

export function useInferenceSocket({
  enabled = true,
  url = WS_URL,
}: { enabled?: boolean; url?: string } = {}) {
  const [status, setStatus] = useState<SocketStatus>('idle')
  const listenersRef = useRef(new Map<string, Set<InferenceEventListener>>())
  const socketRef = useRef<WebSocket | null>(null)
  const retryTimerRef = useRef<number | undefined>(undefined)
  const attemptRef = useRef(0)
  const activeRef = useRef(false)

  const openConnection = useCallback(() => {
    if (typeof window === 'undefined' || !activeRef.current) return
    const current = socketRef.current
    if (
      current &&
      (current.readyState === WebSocket.OPEN ||
        current.readyState === WebSocket.CONNECTING)
    ) {
      return
    }

    window.clearTimeout(retryTimerRef.current)
    setStatus('connecting')

    let socket: WebSocket
    try {
      socket = new WebSocket(url)
      socketRef.current = socket
    } catch {
      // e.g. a ws:// URL blocked as mixed content from an https:// page.
      setStatus('closed')
      if (activeRef.current) {
        const backoff = Math.min(
          RECONNECT_BASE_MS * 2 ** attemptRef.current,
          RECONNECT_MAX_MS,
        )
        attemptRef.current += 1
        retryTimerRef.current = window.setTimeout(openConnection, backoff)
      }
      return
    }

    socket.onopen = () => {
      if (socketRef.current !== socket) return
      attemptRef.current = 0
      setStatus('open')
    }

    socket.onmessage = (message) => {
      const event = parseSocketMessage(message.data)
      if (!event) return
      listenersRef.current
        .get(event.requestId)
        ?.forEach((listener) => listener(event))
    }

    socket.onerror = () => {
      socket.close()
    }

    socket.onclose = () => {
      if (socketRef.current === socket) {
        socketRef.current = null
      }
      if (!activeRef.current) return
      setStatus('closed')
      const backoff = Math.min(
        RECONNECT_BASE_MS * 2 ** attemptRef.current,
        RECONNECT_MAX_MS,
      )
      const jitter = Math.random() * 0.3 * backoff
      attemptRef.current += 1
      retryTimerRef.current = window.setTimeout(openConnection, backoff + jitter)
    }
  }, [url])

  useEffect(() => {
    if (typeof window === 'undefined') return
    activeRef.current = enabled

    if (!enabled) {
      window.clearTimeout(retryTimerRef.current)
      socketRef.current?.close()
      socketRef.current = null
      attemptRef.current = 0
      setStatus('idle')
      return
    }

    openConnection()

    return () => {
      activeRef.current = false
      window.clearTimeout(retryTimerRef.current)
      socketRef.current?.close()
      socketRef.current = null
      setStatus('idle')
    }
  }, [enabled, openConnection])

  /**
   * Opens the WebSocket synchronously ahead of an in-flight POST /inference even
   * when /metrics polling has not yet marked the backend live.
   */
  const connectNow = useCallback(() => {
    activeRef.current = true
    openConnection()
  }, [openConnection])

  const subscribe = useCallback<SubscribeToRequest>((requestId, listener) => {
    const listeners = listenersRef.current
    const forRequest = listeners.get(requestId) ?? new Set()
    forRequest.add(listener)
    listeners.set(requestId, forRequest)

    return () => {
      forRequest.delete(listener)
      if (forRequest.size === 0) listeners.delete(requestId)
    }
  }, [])

  return { status, subscribe, connectNow }
}
