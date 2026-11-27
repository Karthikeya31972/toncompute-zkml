import { Check, Cpu, Lock, ShieldCheck, Waypoints, X } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import type { InferenceRun } from '@/hooks/use-inference'
import { cn } from '@/lib/utils'

type StepStatus = 'pending' | 'active' | 'done' | 'failed'

const STEPS = [
  { title: 'Escrow Locked', detail: 'TON', icon: Lock },
  { title: 'Routed', detail: 'RabbitMQ', icon: Waypoints },
  { title: 'Local Inference + EZKL Proof', detail: 'Worker GPU', icon: Cpu },
  { title: 'Verified & Settled', detail: 'On-chain', icon: ShieldCheck },
] as const

const STATUS_TEXT: Record<StepStatus, string> = {
  pending: 'Pending',
  active: 'In progress',
  done: 'Complete',
  failed: 'Failed',
}

function getStepStatus(run: InferenceRun, index: number): StepStatus {
  if (run.phase === 'completed') return 'done'
  if (index < run.activeStep) return 'done'
  if (index > run.activeStep) return 'pending'
  return run.phase === 'slashed' || run.phase === 'error' ? 'failed' : 'active'
}

export function StepTracker({ run }: { run: InferenceRun }) {
  return (
    <ol className="flex flex-col gap-4 sm:flex-row sm:gap-3">
      {STEPS.map((step, index) => {
        const status = getStepStatus(run, index)
        const Icon = step.icon

        return (
          <li
            key={step.title}
            aria-current={status === 'active' ? 'step' : undefined}
            className="flex items-center gap-3 sm:flex-1 sm:flex-col sm:items-stretch"
          >
            <div className="flex items-center gap-3">
              <span
                className={cn(
                  'flex size-9 shrink-0 items-center justify-center rounded-full border transition-colors',
                  status === 'pending' &&
                    'border-border bg-muted/40 text-muted-foreground',
                  status === 'active' &&
                    'border-primary bg-primary/10 text-primary',
                  status === 'done' &&
                    'border-success/50 bg-success/10 text-success',
                  status === 'failed' &&
                    'border-destructive/50 bg-destructive/10 text-destructive',
                )}
              >
                {status === 'active' && <Spinner />}
                {status === 'done' && (
                  <Check className="size-4" aria-hidden="true" />
                )}
                {status === 'failed' && <X className="size-4" aria-hidden="true" />}
                {status === 'pending' && (
                  <Icon className="size-4" aria-hidden="true" />
                )}
              </span>
              {index < STEPS.length - 1 && (
                <span
                  aria-hidden="true"
                  className={cn(
                    'hidden h-px flex-1 transition-colors sm:block',
                    status === 'done' ? 'bg-success/50' : 'bg-border',
                  )}
                />
              )}
            </div>

            <div className="flex min-w-0 flex-col gap-0.5">
              <span
                className={cn(
                  'text-sm leading-snug font-medium text-pretty',
                  status === 'pending' && 'text-muted-foreground',
                )}
              >
                <span className="font-mono text-xs text-muted-foreground">
                  {index + 1}.
                </span>{' '}
                {step.title}
              </span>
              <span className="font-mono text-xs text-muted-foreground">
                {step.detail}
                <span className="sr-only"> — {STATUS_TEXT[status]}</span>
              </span>
            </div>
          </li>
        )
      })}
    </ol>
  )
}
