'use client'

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import useSWR from 'swr'
import {
  API_URL,
  BASE_FEE_PERCENT,
  METRICS_HISTORY_SIZE,
  METRICS_POLL_INTERVAL_MS,
  METRICS_REQUEST_TIMEOUT_MS,
  SURGE_FEE_PERCENT,
  SURGE_QUEUE_THRESHOLD,
} from '@/lib/config'
import { MOCK_METRICS } from '@/lib/mock-data'
import {
  parseMarketplaceMetrics,
  type MarketplaceMetrics,
} from '@/lib/parsePrometheus'

export type BackendStatus = 'checking' | 'live' | 'demo'

export type MetricsPoint = MarketplaceMetrics & {
  at: number
  label: string
}

type MetricsResult =
  | { live: true; at: number; metrics: MarketplaceMetrics }
  | { live: false; at: number }

type NetworkContextValue = {
  status: BackendStatus
  isLive: boolean
  metrics: MarketplaceMetrics
  history: MetricsPoint[]
  surge: boolean
  feePercent: number
  toggleDemoSurge: () => void
}

const NetworkContext = createContext<NetworkContextValue | null>(null)

const timeFormatter = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

/**
 * Never throws: SWR pauses interval polling while a key is in an error state,
 * and the dashboard must keep probing so it can recover when the backend returns.
 */
async function fetchMetrics(): Promise<MetricsResult> {
  try {
    const response = await fetch(`${API_URL}/metrics`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(METRICS_REQUEST_TIMEOUT_MS),
    })
    if (response.status !== 200) return { live: false, at: Date.now() }

    const metrics = parseMarketplaceMetrics(await response.text())
    return { live: true, at: Date.now(), metrics }
  } catch {
    return { live: false, at: Date.now() }
  }
}

export function NetworkProvider({ children }: { children: ReactNode }) {
  const [history, setHistory] = useState<MetricsPoint[]>([])
  const [demoSurge, setDemoSurge] = useState(false)

  const { data } = useSWR('marketplace-metrics', fetchMetrics, {
    refreshInterval: METRICS_POLL_INTERVAL_MS,
    revalidateOnFocus: false,
    onSuccess: (result) => {
      if (!result.live) {
        setHistory((previous) => (previous.length === 0 ? previous : []))
        return
      }
      setHistory((previous) => {
        if (previous.at(-1)?.at === result.at) return previous
        const point: MetricsPoint = {
          ...result.metrics,
          at: result.at,
          label: timeFormatter.format(result.at),
        }
        return [...previous, point].slice(-METRICS_HISTORY_SIZE)
      })
    },
  })

  const toggleDemoSurge = useCallback(
    () => setDemoSurge((previous) => !previous),
    [],
  )

  const value = useMemo<NetworkContextValue>(() => {
    const status: BackendStatus = !data
      ? 'checking'
      : data.live
        ? 'live'
        : 'demo'

    if (data?.live) {
      const surge = (data.metrics.tasksInQueue ?? 0) > SURGE_QUEUE_THRESHOLD
      return {
        status,
        isLive: true,
        metrics: data.metrics,
        history,
        surge,
        feePercent: surge ? SURGE_FEE_PERCENT : BASE_FEE_PERCENT,
        toggleDemoSurge,
      }
    }

    return {
      status,
      isLive: false,
      metrics: {
        connectedNodes: MOCK_METRICS.connectedNodes,
        tasksInQueue: demoSurge
          ? MOCK_METRICS.tasksInQueueSurge
          : MOCK_METRICS.tasksInQueue,
        escrowSuccessRatePct: MOCK_METRICS.escrowSuccessRatePct,
      },
      history,
      surge: demoSurge,
      feePercent: demoSurge ? SURGE_FEE_PERCENT : BASE_FEE_PERCENT,
      toggleDemoSurge,
    }
  }, [data, demoSurge, history, toggleDemoSurge])

  return (
    <NetworkContext.Provider value={value}>{children}</NetworkContext.Provider>
  )
}

export function useNetwork(): NetworkContextValue {
  const context = useContext(NetworkContext)
  if (!context) {
    throw new Error('useNetwork must be used within a NetworkProvider')
  }
  return context
}
