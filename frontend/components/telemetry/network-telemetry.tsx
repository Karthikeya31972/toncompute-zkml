'use client'

import { PageHeading } from '@/components/page-heading'
import { useNetwork } from '@/components/providers/network-provider'
import { KpiCards } from '@/components/telemetry/kpi-cards'
import { LeaderboardTable } from '@/components/telemetry/leaderboard-table'
import { VolumeChart } from '@/components/telemetry/volume-chart'
import { Badge } from '@/components/ui/badge'
import { METRICS_POLL_INTERVAL_MS } from '@/lib/config'

export function NetworkTelemetry() {
  const { isLive } = useNetwork()

  return (
    <div className="flex flex-col gap-6">
      <PageHeading
        title="Network Telemetry & Leaderboard"
        description="Marketplace health from the Prometheus /metrics endpoint, plus node reputation earned through verified proofs."
      >
        <Badge variant={isLive ? 'success' : 'outline'} className="font-mono">
          {isLive
            ? `GET /metrics · every ${METRICS_POLL_INTERVAL_MS / 1000}s`
            : 'Mock data · backend offline'}
        </Badge>
      </PageHeading>

      <KpiCards />
      <VolumeChart />
      <LeaderboardTable />
    </div>
  )
}
