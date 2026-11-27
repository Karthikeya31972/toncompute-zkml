'use client'

import { Coins, Download, KeyRound, Monitor, Terminal } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { WORKER_LINUX_URL, WORKER_WIN_URL } from '@/lib/config'
import { NODE_COLLATERAL_TON } from '@/lib/mock-data'

const SETUP_STEPS = [
  {
    icon: Download,
    title: 'Download binary',
    detail: 'One self-contained file — runtime, prover, and queue client included.',
  },
  {
    icon: KeyRound,
    title: 'Paste Ed25519 key & TON address',
    detail: 'Entered once on first run and stored locally on your machine.',
  },
  {
    icon: Coins,
    title: `Stake ${NODE_COLLATERAL_TON} TON collateral`,
    detail: 'Slashed only if a submitted proof fails EZKL verification.',
  },
]

function announceDownload(platform: string) {
  toast.info(`${platform} worker`, {
    description: 'Configure NEXT_PUBLIC_WORKER_*_URL to host binary downloads.',
  })
}

export function WorkerDownloadCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>1-Click Standalone Worker</CardTitle>
        <CardDescription>
          No Docker, no Python environment. Start proving inference in minutes.
        </CardDescription>
        <CardAction>
          <Badge variant="success">Supply side</Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <div className="flex flex-col gap-2 sm:flex-row">
          {WORKER_WIN_URL ? (
            <Button
              size="lg"
              nativeButton={false}
              render={
                <a
                  href={WORKER_WIN_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  download
                />
              }
            >
              <Monitor data-icon="inline-start" />
              Windows (.exe — 157 MB)
            </Button>
          ) : (
            <Button size="lg" onClick={() => announceDownload('Windows')}>
              <Monitor data-icon="inline-start" />
              Windows (.exe — 157 MB)
            </Button>
          )}

          {WORKER_LINUX_URL ? (
            <Button
              size="lg"
              variant="outline"
              nativeButton={false}
              render={
                <a
                  href={WORKER_LINUX_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  download
                />
              }
            >
              <Terminal data-icon="inline-start" />
              Linux (ELF Binary)
            </Button>
          ) : (
            <Button
              size="lg"
              variant="outline"
              onClick={() => announceDownload('Linux')}
            >
              <Terminal data-icon="inline-start" />
              Linux (ELF Binary)
            </Button>
          )}
        </div>

        <ol className="flex flex-col gap-4">
          {SETUP_STEPS.map((step, index) => (
            <li key={step.title} className="flex items-start gap-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-muted/40 font-mono text-xs text-muted-foreground tabular-nums">
                {index + 1}
              </span>
              <div className="flex flex-col gap-0.5">
                <span className="flex items-center gap-2 text-sm font-medium">
                  <step.icon
                    className="size-4 text-primary"
                    aria-hidden="true"
                  />
                  {step.title}
                </span>
                <span className="text-sm leading-relaxed text-muted-foreground">
                  {step.detail}
                </span>
              </div>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  )
}
