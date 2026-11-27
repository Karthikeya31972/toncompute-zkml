'use client'

import { Flame, Gauge, Layers, Server, ShieldCheck } from 'lucide-react'
import type { ComponentType } from 'react'
import { feeModeLabel } from '@/components/network-status'
import { useNetwork } from '@/components/providers/network-provider'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { SURGE_QUEUE_THRESHOLD } from '@/lib/config'
import { formatInteger } from '@/lib/format'
import { MARKETPLACE_METRIC_NAMES } from '@/lib/parsePrometheus'
import { cn } from '@/lib/utils'

type Kpi = {
  label: string
  value: string
  footnote: string
  icon: ComponentType<{ className?: string }>
  tone?: 'default' | 'warning'
}

const formatCount = (value: number | null) =>
  value === null ? '—' : formatInteger(value)

export function KpiCards() {
  const { metrics, surge } = useNetwork()

  const kpis: Kpi[] = [
    {
      label: 'Connected GPU Nodes',
      value: formatCount(metrics.connectedNodes),
      footnote: MARKETPLACE_METRIC_NAMES.connectedNodes,
      icon: Server,
    },
    {
      label: 'Tasks in RabbitMQ Queue',
      value: formatCount(metrics.tasksInQueue),
      footnote: MARKETPLACE_METRIC_NAMES.tasksInQueue,
      icon: Layers,
      tone: surge ? 'warning' : 'default',
    },
    {
      label: 'Escrow Release Success Rate',
      value:
        metrics.escrowSuccessRatePct === null
          ? '—'
          : `${metrics.escrowSuccessRatePct.toFixed(1)}%`,
      footnote: MARKETPLACE_METRIC_NAMES.escrowSuccessRate,
      icon: ShieldCheck,
    },
    {
      label: 'Active Dynamic Fee Mode',
      value: feeModeLabel(surge),
      footnote: `surge when queue > ${SURGE_QUEUE_THRESHOLD}`,
      icon: surge ? Flame : Gauge,
      tone: surge ? 'warning' : 'default',
    },
  ]

  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {kpis.map((kpi) => (
        <Card key={kpi.label}>
          <CardHeader>
            <CardDescription>{kpi.label}</CardDescription>
            <CardTitle
              className={cn(
                'font-mono text-2xl font-semibold tracking-tight tabular-nums',
                kpi.tone === 'warning' && 'text-warning',
              )}
            >
              {kpi.value}
            </CardTitle>
            <CardAction>
              <kpi.icon
                className={cn(
                  'size-4',
                  kpi.tone === 'warning'
                    ? 'text-warning'
                    : 'text-muted-foreground',
                )}
              />
            </CardAction>
          </CardHeader>
          <CardContent>
            <p className="truncate font-mono text-xs text-muted-foreground">
              {kpi.footnote}
            </p>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}
