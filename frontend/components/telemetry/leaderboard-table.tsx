'use client'

import useSWR from 'swr'
import { useNetwork } from '@/components/providers/network-provider'
import { Badge } from '@/components/ui/badge'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  API_URL,
  METRICS_POLL_INTERVAL_MS,
  METRICS_REQUEST_TIMEOUT_MS,
} from '@/lib/config'
import { formatInteger, truncateAddress } from '@/lib/format'
import {
  LEADERBOARD,
  type LeaderboardNode,
  type NodeStatus,
} from '@/lib/mock-data'
import { cn } from '@/lib/utils'

type ApiNodeReputation = {
  address: string
  gpuModel?: string
  vramGb?: number
  validProofs?: number
  reputationScore?: number
  status?: string
}

type LeaderboardResult =
  | { live: true; nodes: LeaderboardNode[] }
  | { live: false }

function mapStatus(status: string | undefined): NodeStatus {
  if (status === 'busy') return 'Busy'
  if (status === 'offline') return 'Offline'
  return 'Idle'
}

async function fetchLeaderboard(): Promise<LeaderboardResult> {
  try {
    const response = await fetch(`${API_URL}/api/leaderboard`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(METRICS_REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) return { live: false }

    const raw = (await response.json()) as unknown
    if (!Array.isArray(raw)) return { live: false }

    const nodes: LeaderboardNode[] = raw.map((item, index) => {
      const node = item as ApiNodeReputation
      return {
        rank: index + 1,
        address: String(node.address ?? ''),
        gpu: node.gpuModel || 'Unknown GPU',
        vram: `${Number(node.vramGb ?? 0)} GB`,
        validProofs: Number(node.validProofs ?? 0),
        reputation: Number(node.reputationScore ?? 50),
        status: mapStatus(node.status),
      }
    })
    return { live: true, nodes }
  } catch {
    return { live: false }
  }
}

function statusBadgeVariant(
  status: NodeStatus,
): 'success' | 'warning' | 'outline' {
  if (status === 'Idle') return 'success'
  if (status === 'Busy') return 'warning'
  return 'outline'
}

function reputationTone(score: number): string {
  if (score >= 80) return '[&_[data-slot=progress-indicator]]:bg-success'
  if (score >= 50) return '[&_[data-slot=progress-indicator]]:bg-warning'
  return '[&_[data-slot=progress-indicator]]:bg-destructive'
}

function ReputationScore({ score }: { score: number }) {
  return (
    <Tooltip>
      <TooltipTrigger
        aria-label={`Reputation ${score} out of 100. Plus 5 per valid proof, minus 30 per slashing.`}
        className="flex w-36 items-center gap-2.5 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Progress
          value={score}
          aria-hidden="true"
          className={cn('flex-1', reputationTone(score))}
        />
        <span className="w-7 text-right font-mono text-xs tabular-nums">
          {score}
        </span>
      </TooltipTrigger>
      <TooltipContent>+5 per valid proof / −30 slashing</TooltipContent>
    </Tooltip>
  )
}

export function LeaderboardTable() {
  const { isLive } = useNetwork()
  const { data } = useSWR('marketplace-leaderboard', fetchLeaderboard, {
    refreshInterval: METRICS_POLL_INTERVAL_MS,
    revalidateOnFocus: false,
  })

  const usingLive = Boolean(data?.live && (data.nodes.length > 0 || isLive))
  const rows = usingLive && data?.live ? data.nodes : LEADERBOARD

  return (
    <Card>
      <CardHeader>
        <CardTitle>Node Reputation Leaderboard</CardTitle>
        <CardDescription>
          Ranked by reputation. Higher scores are routed tasks first.
        </CardDescription>
        <CardAction>
          <Badge variant={usingLive ? 'success' : 'outline'} className="font-mono">
            {usingLive ? 'Live · /api/leaderboard' : 'Sample leaderboard'}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent>
        {usingLive && rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            Backend is live, but no GPU worker nodes have authenticated yet.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-14">Rank</TableHead>
                <TableHead>Node TON Address</TableHead>
                <TableHead>GPU Model &amp; VRAM</TableHead>
                <TableHead className="text-right">Valid zk-Proofs</TableHead>
                <TableHead>Reputation Score</TableHead>
                <TableHead>Live Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((node) => (
                <TableRow key={node.address}>
                  <TableCell className="font-mono text-muted-foreground tabular-nums">
                    #{node.rank}
                  </TableCell>
                  <TableCell className="font-mono" title={node.address}>
                    {truncateAddress(node.address)}
                  </TableCell>
                  <TableCell>
                    {node.gpu}{' '}
                    <span className="font-mono text-xs text-muted-foreground">
                      {node.vram}
                    </span>
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums">
                    {formatInteger(node.validProofs)}
                  </TableCell>
                  <TableCell>
                    <ReputationScore score={node.reputation} />
                  </TableCell>
                  <TableCell>
                    <Badge variant={statusBadgeVariant(node.status)}>
                      <span
                        className="size-1.5 rounded-full bg-current"
                        aria-hidden="true"
                      />
                      {node.status}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}
