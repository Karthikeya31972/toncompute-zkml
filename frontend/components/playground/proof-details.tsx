'use client'

import { ChevronDown, Copy, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import type { ProofDetails as ProofDetailsData } from '@/hooks/use-inference'
import { cn } from '@/lib/utils'

async function copyToClipboard(label: string, value: string) {
  try {
    await navigator.clipboard.writeText(value)
    toast.success(`${label} copied`)
  } catch {
    toast.error('Clipboard is unavailable in this context')
  }
}

function DetailRow({
  label,
  value,
  copyable = false,
  mono = true,
}: {
  label: string
  value: string | null
  copyable?: boolean
  mono?: boolean
}) {
  return (
    <div className="flex flex-col gap-1 bg-card p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="flex items-start justify-between gap-2">
        <span
          className={cn(
            'min-w-0 text-sm break-all',
            mono && 'font-mono text-xs leading-relaxed tabular-nums',
          )}
        >
          {value ?? '—'}
        </span>
        {copyable && value && (
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={() => copyToClipboard(label, value)}
          >
            <Copy />
            <span className="sr-only">Copy {label}</span>
          </Button>
        )}
      </dd>
    </div>
  )
}

export function ProofDetails({ proof }: { proof: ProofDetailsData }) {
  const [open, setOpen] = useState(false)

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <CollapsibleTrigger
          render={
            <Button
              variant="outline"
              size="sm"
              className="rounded-full border-success/40 bg-success/10 text-success hover:bg-success/15 hover:text-success aria-expanded:bg-success/15 aria-expanded:text-success"
            />
          }
        >
          <ShieldCheck data-icon="inline-start" />
          zk-SNARK Verified
          <ChevronDown
            data-icon="inline-end"
            className={cn('transition-transform', open && 'rotate-180')}
          />
        </CollapsibleTrigger>
        <span className="text-xs text-muted-foreground">
          {open ? 'Hide' : 'View'} proof and settlement details
        </span>
      </div>

      <CollapsibleContent>
        <dl className="mt-3 grid gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-2">
          <DetailRow label="requestId" value={proof.requestId} copyable />
          <DetailRow
            label="Verified worker (TON address)"
            value={proof.workerAddress}
            copyable
          />
          <div className="sm:col-span-2">
            <DetailRow
              label="proof.json hash"
              value={proof.proofHash}
              copyable
            />
          </div>
          <DetailRow
            label="Settlement time"
            value={
              proof.settlementMs === null
                ? null
                : `${Math.round(proof.settlementMs)} ms`
            }
          />
          <DetailRow
            label="Escrow split"
            value={`${proof.split.node}% Node / ${proof.split.treasury}% Treasury`}
          />
        </dl>
      </CollapsibleContent>
    </Collapsible>
  )
}
