'use client'

import { useState } from 'react'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field'
import { Slider } from '@/components/ui/slider'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { BASE_FEE_PERCENT } from '@/lib/config'
import { formatInr, formatTon } from '@/lib/format'
import { GPU_OPTIONS, TON_INR_RATE } from '@/lib/mock-data'

const MIN_TASKS = 10
const MAX_TASKS = 500
const DAYS_PER_MONTH = 30
const OPERATOR_SHARE_PERCENT = 100 - BASE_FEE_PERCENT

function EarningsStat({ label, ton }: { label: string; ton: number }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border bg-muted/40 p-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="font-mono text-xl font-semibold tabular-nums">
        {formatTon(ton, 2)} <span className="text-sm font-normal">TON</span>
      </span>
      <span className="font-mono text-sm text-muted-foreground tabular-nums">
        ≈ {formatInr(ton * TON_INR_RATE)}
      </span>
    </div>
  )
}

export function EarningsCalculator() {
  const [gpuId, setGpuId] = useState(GPU_OPTIONS[0].id)
  const [dailyTasks, setDailyTasks] = useState(120)

  const gpu = GPU_OPTIONS.find((option) => option.id === gpuId) ?? GPU_OPTIONS[0]
  const grossDaily = dailyTasks * gpu.avgTaskPriceTon
  const operatorDaily = (grossDaily * OPERATOR_SHARE_PERCENT) / 100
  const platformDaily = grossDaily - operatorDaily

  return (
    <Card>
      <CardHeader>
        <CardTitle>GPU Earnings Calculator</CardTitle>
        <CardDescription>
          Estimate payouts from completed, proof-verified tasks.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <FieldGroup>
          <FieldSet>
            <FieldLegend variant="label">GPU</FieldLegend>
            <ToggleGroup
              variant="outline"
              className="w-full flex-wrap"
              value={[gpuId]}
              onValueChange={(value) => {
                const next = value[0]
                if (typeof next === 'string') setGpuId(next)
              }}
            >
              {GPU_OPTIONS.map((option) => (
                <ToggleGroupItem
                  key={option.id}
                  value={option.id}
                  className="h-auto flex-1 flex-col items-start gap-0 px-3 py-2 aria-pressed:border-primary aria-pressed:bg-primary/10"
                >
                  <span>{option.name}</span>
                  <span className="font-mono text-xs font-normal text-muted-foreground">
                    {option.vram}
                  </span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <FieldDescription className="text-xs">
              Avg. task price for {gpu.name}:{' '}
              <span className="font-mono">
                {formatTon(gpu.avgTaskPriceTon, 2)} TON
              </span>
            </FieldDescription>
          </FieldSet>

          <Field>
            <div className="flex items-center justify-between gap-3">
              <FieldLabel id="daily-tasks-label">
                Daily completed tasks
              </FieldLabel>
              <span className="font-mono text-sm tabular-nums">{dailyTasks}</span>
            </div>
            <Slider
              aria-labelledby="daily-tasks-label"
              min={MIN_TASKS}
              max={MAX_TASKS}
              step={5}
              value={[dailyTasks]}
              onValueChange={(value) =>
                setDailyTasks(Array.isArray(value) ? value[0] : value)
              }
            />
            <div className="flex justify-between font-mono text-xs text-muted-foreground">
              <span>{MIN_TASKS}</span>
              <span>{MAX_TASKS}</span>
            </div>
          </Field>
        </FieldGroup>

        <div className="grid gap-3 sm:grid-cols-2">
          <EarningsStat label="Estimated daily earnings" ton={operatorDaily} />
          <EarningsStat
            label="Estimated monthly earnings"
            ton={operatorDaily * DAYS_PER_MONTH}
          />
        </div>

        <div className="flex flex-col gap-2.5">
          <div
            className="flex h-2 overflow-hidden rounded-full bg-muted"
            aria-hidden="true"
          >
            <span
              className="bg-success"
              style={{ width: `${OPERATOR_SHARE_PERCENT}%` }}
            />
            <span
              className="bg-muted-foreground/50"
              style={{ width: `${BASE_FEE_PERCENT}%` }}
            />
          </div>
          <dl className="flex flex-col gap-1.5 text-sm">
            <div className="flex items-center justify-between gap-3">
              <dt className="flex items-center gap-2">
                <span
                  className="size-2 rounded-full bg-success"
                  aria-hidden="true"
                />
                Operator share ({OPERATOR_SHARE_PERCENT}%)
              </dt>
              <dd className="font-mono tabular-nums">
                {formatTon(operatorDaily, 2)} TON / day
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 text-muted-foreground">
              <dt className="flex items-center gap-2">
                <span
                  className="size-2 rounded-full bg-muted-foreground/50"
                  aria-hidden="true"
                />
                Platform fee ({BASE_FEE_PERCENT}%)
              </dt>
              <dd className="font-mono tabular-nums">
                {formatTon(platformDaily, 2)} TON / day
              </dd>
            </div>
          </dl>
          <p className="text-xs text-muted-foreground">
            Illustrative estimate at base fee, assuming 1 TON ≈{' '}
            {formatInr(TON_INR_RATE)} and {DAYS_PER_MONTH} active days per month.
          </p>
        </div>
      </CardContent>
    </Card>
  )
}
