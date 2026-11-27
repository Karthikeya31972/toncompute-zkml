'use client'

import { useCallback, useState } from 'react'
import { PageHeading } from '@/components/page-heading'
import { ExecutionPanel } from '@/components/playground/execution-panel'
import { PromptPanel } from '@/components/playground/prompt-panel'
import { useNetwork } from '@/components/providers/network-provider'
import { useWallet } from '@/components/providers/wallet-provider'
import { useInference } from '@/hooks/use-inference'
import { useInferenceSocket } from '@/hooks/use-inference-socket'

export function InferencePlayground() {
  const { isLive } = useNetwork()
  const { isLiveWallet, lockEscrow } = useWallet()
  const [socketRequested, setSocketRequested] = useState(false)

  // Open when /metrics proves backend is up OR immediately when a live inference submit starts.
  const { status, subscribe, connectNow } = useInferenceSocket({
    enabled: isLive || socketRequested,
  })

  const handleLiveAttempt = useCallback(() => {
    setSocketRequested(true)
    connectNow()
  }, [connectNow])

  const handleSimulatedFallback = useCallback(() => {
    setSocketRequested(false)
  }, [])

  const { run, start } = useInference({
    subscribe,
    isLiveWallet,
    lockEscrow,
    onLiveAttempt: handleLiveAttempt,
    onSimulatedFallback: handleSimulatedFallback,
  })

  const isBusy = run.phase === 'submitting' || run.phase === 'running'

  return (
    <div className="flex flex-col gap-6">
      <PageHeading
        title="Inference Playground"
        description="Lock TON in escrow, route your prompt to a staked GPU node, and receive output backed by an EZKL zk-SNARK proof."
      />

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <PromptPanel isBusy={isBusy} onSubmit={start} />
        <ExecutionPanel run={run} socketStatus={status} />
      </div>
    </div>
  )
}
