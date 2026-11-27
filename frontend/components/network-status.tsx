'use client'

import { Flame, Gauge } from 'lucide-react'
import {
  useNetwork,
  type BackendStatus,
} from '@/components/providers/network-provider'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  BASE_FEE_PERCENT,
  SURGE_FEE_PERCENT,
  SURGE_QUEUE_THRESHOLD,
} from '@/lib/config'
import { cn } from '@/lib/utils'

const STATUS_LABELS: Record<BackendStatus, string> = {
  checking: 'Checking backend',
  live: 'Live Backend',
  demo: 'Demo Fallback',
}

export function feeModeLabel(surge: boolean): string {
  return surge
    ? `Surge Mode: ${SURGE_FEE_PERCENT}%`
    : `Base Fee: ${BASE_FEE_PERCENT}%`
}

function ConnectionIndicator() {
  const { status, isLive } = useNetwork()

  return (
    <div
      role="status"
      className="flex items-center gap-2 text-xs text-muted-foreground"
    >
      <span className="relative flex size-2" aria-hidden="true">
        {isLive && (
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60 motion-reduce:hidden" />
        )}
        <span
          className={cn(
            'relative inline-flex size-2 rounded-full',
            isLive ? 'bg-success' : 'bg-muted-foreground/60',
          )}
        />
      </span>
      <span className={cn(isLive && 'text-success')}>
        {STATUS_LABELS[status]}
      </span>
    </div>
  )
}

function FeePill() {
  const { surge, isLive, toggleDemoSurge } = useNetwork()
  const Icon = surge ? Flame : Gauge
  const label = feeModeLabel(surge)

  if (isLive) {
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <Badge
              variant={surge ? 'warning' : 'outline'}
              className="h-7 cursor-default px-2.5 tabular-nums"
              tabIndex={0}
            />
          }
        >
          <Icon aria-hidden="true" />
          {label}
        </TooltipTrigger>
        <TooltipContent>
          Surge pricing applies while the queue exceeds {SURGE_QUEUE_THRESHOLD}{' '}
          tasks.
        </TooltipContent>
      </Tooltip>
    )
  }

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            aria-pressed={surge}
            onClick={toggleDemoSurge}
            className={cn(
              'rounded-full tabular-nums',
              surge &&
                'border-warning/40 bg-warning/10 text-warning hover:bg-warning/15 hover:text-warning',
            )}
          />
        }
      >
        <Icon data-icon="inline-start" />
        {label}
      </TooltipTrigger>
      <TooltipContent>Demo mode — click to toggle surge pricing.</TooltipContent>
    </Tooltip>
  )
}

export function NetworkStatus({ className }: { className?: string }) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <ConnectionIndicator />
      <FeePill />
    </div>
  )
}
