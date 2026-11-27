'use client'

import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts'
import { useNetwork } from '@/components/providers/network-provider'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart'
import { METRICS_HISTORY_SIZE, METRICS_POLL_INTERVAL_MS } from '@/lib/config'
import { MOCK_VOLUME_SERIES } from '@/lib/mock-data'

const chartConfig = {
  volume: { label: 'Inference Volume', color: 'var(--chart-1)' },
  nodes: { label: 'Connected Nodes', color: 'var(--chart-1)' },
  queue: { label: 'Queue Depth', color: 'var(--chart-2)' },
} satisfies ChartConfig

type ChartPoint = {
  label: string
  queue: number
  volume?: number
  nodes?: number
}

export function VolumeChart() {
  const { isLive, history } = useNetwork()

  // /metrics exposes no volume counter, so live mode plots the two gauges it does report.
  const primaryKey = isLive ? 'nodes' : 'volume'
  const data: ChartPoint[] = isLive
    ? history.map((point) => ({
        label: point.label,
        nodes: point.connectedNodes ?? 0,
        queue: point.tasksInQueue ?? 0,
      }))
    : MOCK_VOLUME_SERIES

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {isLive
            ? 'Live Queue Depth vs. Connected Nodes'
            : '24-Hour Inference Volume vs. Queue Depth'}
        </CardTitle>
        <CardDescription>
          {isLive
            ? `Rolling window of the last ${METRICS_HISTORY_SIZE} polls, one every ${METRICS_POLL_INTERVAL_MS / 1000} seconds.`
            : 'Sample data shown while the backend is offline.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ChartContainer config={chartConfig} className="aspect-auto h-72 w-full">
          <AreaChart
            accessibilityLayer
            data={data}
            margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
          >
            <defs>
              <linearGradient id="fill-primary-series" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="5%"
                  stopColor={`var(--color-${primaryKey})`}
                  stopOpacity={0.35}
                />
                <stop
                  offset="95%"
                  stopColor={`var(--color-${primaryKey})`}
                  stopOpacity={0.02}
                />
              </linearGradient>
              <linearGradient id="fill-queue-series" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="5%"
                  stopColor="var(--color-queue)"
                  stopOpacity={0.3}
                />
                <stop
                  offset="95%"
                  stopColor="var(--color-queue)"
                  stopOpacity={0.02}
                />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="label"
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              minTickGap={32}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              tickMargin={4}
              width={40}
              allowDecimals={false}
            />
            <ChartTooltip content={<ChartTooltipContent indicator="dot" />} />
            <ChartLegend content={<ChartLegendContent />} />
            <Area
              type="monotone"
              dataKey={primaryKey}
              stroke={`var(--color-${primaryKey})`}
              strokeWidth={2}
              fill="url(#fill-primary-series)"
              dot={data.length === 1}
            />
            <Area
              type="monotone"
              dataKey="queue"
              stroke="var(--color-queue)"
              strokeWidth={2}
              fill="url(#fill-queue-series)"
              dot={data.length === 1}
            />
          </AreaChart>
        </ChartContainer>
      </CardContent>
    </Card>
  )
}
