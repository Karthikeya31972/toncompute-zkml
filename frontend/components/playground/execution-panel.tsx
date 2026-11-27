'use client'

import { CircleAlert, ShieldAlert, Sparkles } from 'lucide-react'
import { ProofDetails } from '@/components/playground/proof-details'
import { StepTracker } from '@/components/playground/step-tracker'
import { useNetwork } from '@/components/providers/network-provider'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import type { InferenceRun } from '@/hooks/use-inference'
import type { SocketStatus } from '@/hooks/use-inference-socket'
import { PROMPT_PRICE_TON } from '@/lib/config'
import { truncateAddress } from '@/lib/format'

const PROGRESS_MESSAGES = [
  'Locking TON in the escrow contract…',
  'Routing the task to an eligible GPU node…',
  'Running local inference and generating the EZKL proof…',
  'Verifying the proof and settling escrow…',
]

function progressMessage(run: InferenceRun): string {
  if (run.phase === 'submitting' || run.activeStep < 0) {
    return 'Submitting request to the marketplace…'
  }
  return PROGRESS_MESSAGES[run.activeStep] ?? PROGRESS_MESSAGES[0]
}

function RunModeBadge({
  run,
  socketStatus,
}: {
  run: InferenceRun
  socketStatus: SocketStatus
}) {
  const { isLive } = useNetwork()

  if (run.mode === 'live') return <Badge variant="success">Live backend</Badge>
  if (run.mode === 'simulated') {
    return <Badge variant="secondary">Simulated flow</Badge>
  }
  if (!isLive) return <Badge variant="outline">Simulation ready</Badge>

  return socketStatus === 'open' ? (
    <Badge variant="success">WebSocket connected</Badge>
  ) : (
    <Badge variant="outline">WebSocket connecting…</Badge>
  )
}

function SlashedBanner({ run }: { run: InferenceRun }) {
  const worker = run.slash?.workerAddress

  return (
    <Alert
      variant="destructive"
      className="border-destructive/40 bg-destructive/10"
    >
      <ShieldAlert />
      <AlertTitle>Node failed EZKL verification</AlertTitle>
      <AlertDescription>
        {worker ? (
          <>
            Worker <span className="font-mono">{truncateAddress(worker)}</span>{' '}
            submitted
          </>
        ) : (
          'The assigned worker submitted'
        )}{' '}
        a proof that did not verify. Its staked collateral was slashed and your{' '}
        {PROMPT_PRICE_TON} TON escrow was refunded to your wallet.
        {run.slash?.reason ? ` Reason: ${run.slash.reason}` : null}
      </AlertDescription>
    </Alert>
  )
}

function ResponseBody({ run }: { run: InferenceRun }) {
  switch (run.phase) {
    case 'idle':
      return (
        <Empty className="border py-10">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Sparkles />
            </EmptyMedia>
            <EmptyTitle>No inference yet</EmptyTitle>
            <EmptyDescription>
              Lock TON and run a prompt to see the model output with its
              zk-SNARK proof.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )

    case 'submitting':
    case 'running':
      return (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">{progressMessage(run)}</p>
          <div className="flex flex-col gap-2" aria-hidden="true">
            <Skeleton className="h-4 w-11/12" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-3/5" />
          </div>
        </div>
      )

    case 'error':
      return (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>Inference request failed</AlertTitle>
          <AlertDescription>
            {run.error ?? 'The backend returned an unexpected error.'}
          </AlertDescription>
        </Alert>
      )

    case 'slashed':
      return (
        <p className="text-sm leading-relaxed text-muted-foreground">
          No output was released because the proof was rejected. Run the prompt
          again to route it to a different node.
        </p>
      )

    case 'completed':
      return (
        <div className="flex flex-col gap-4">
          <div className="rounded-lg border bg-muted/40 p-3 text-sm leading-relaxed whitespace-pre-wrap">
            {run.result ?? 'The node returned an empty result.'}
          </div>
          {run.proof && <ProofDetails proof={run.proof} />}
        </div>
      )
  }
}

export function ExecutionPanel({
  run,
  socketStatus,
}: {
  run: InferenceRun
  socketStatus: SocketStatus
}) {
  return (
    <div className="flex flex-col gap-4">
      {run.phase === 'slashed' && <SlashedBanner run={run} />}

      <Card>
        <CardHeader>
          <CardTitle>Live Execution</CardTitle>
          <CardDescription>
            {run.requestId ? (
              <>
                Request{' '}
                <span className="font-mono">{run.requestId.slice(0, 8)}</span>
              </>
            ) : (
              'Each stage updates as the backend emits events.'
            )}
          </CardDescription>
          <CardAction>
            <RunModeBadge run={run} socketStatus={socketStatus} />
          </CardAction>
        </CardHeader>
        <CardContent>
          <StepTracker run={run} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Response</CardTitle>
          <CardDescription>
            Output is released only after the proof verifies.
          </CardDescription>
        </CardHeader>
        <CardContent aria-live="polite">
          <ResponseBody run={run} />
        </CardContent>
      </Card>
    </div>
  )
}
