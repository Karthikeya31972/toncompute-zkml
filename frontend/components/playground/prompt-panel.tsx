'use client'

import { Lock } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useNetwork } from '@/components/providers/network-provider'
import { useWallet } from '@/components/providers/wallet-provider'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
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
} from '@/components/ui/field'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import type { InferenceRequest } from '@/hooks/use-inference'
import { PROMPT_PRICE_TON } from '@/lib/config'
import { formatTon, truncateAddress } from '@/lib/format'
import { DEFAULT_PROMPT, MODELS } from '@/lib/mock-data'

const MODEL_ITEMS = MODELS.map((model) => ({
  value: model.id,
  label: model.label,
}))

function CostSummary() {
  const { feePercent, surge } = useNetwork()
  const treasuryCut = (PROMPT_PRICE_TON * feePercent) / 100
  const nodePayout = PROMPT_PRICE_TON - treasuryCut

  return (
    <dl className="flex flex-col gap-2.5 rounded-lg border bg-muted/40 p-3 text-sm">
      <div className="flex items-center justify-between gap-3">
        <dt className="text-muted-foreground">Prompt price</dt>
        <dd className="font-mono tabular-nums">
          {formatTon(PROMPT_PRICE_TON)} TON
        </dd>
      </div>
      <div className="flex items-center justify-between gap-3">
        <dt className="flex items-center gap-2 text-muted-foreground">
          Platform fee
          <Badge variant={surge ? 'warning' : 'outline'} className="font-mono">
            {surge ? `Surge ${feePercent}%` : `${feePercent}%`}
          </Badge>
        </dt>
        <dd className="font-mono tabular-nums">{formatTon(treasuryCut)} TON</dd>
      </div>
      <div className="flex items-center justify-between gap-3">
        <dt className="text-muted-foreground">Node payout</dt>
        <dd className="font-mono tabular-nums">{formatTon(nodePayout)} TON</dd>
      </div>
      <Separator />
      <div className="flex items-center justify-between gap-3 font-medium">
        <dt>Locked in escrow</dt>
        <dd className="font-mono tabular-nums">
          {formatTon(PROMPT_PRICE_TON)} TON
        </dd>
      </div>
    </dl>
  )
}

export function PromptPanel({
  isBusy,
  onSubmit,
}: {
  isBusy: boolean
  onSubmit: (request: InferenceRequest) => void
}) {
  const { feePercent } = useNetwork()
  const { address, openModal } = useWallet()
  const [modelId, setModelId] = useState(MODELS[0].id)
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT)

  const trimmedPrompt = prompt.trim()

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isBusy || !trimmedPrompt) return

    if (!address) {
      openModal()
      return
    }

    const model = MODELS.find((option) => option.id === modelId) ?? MODELS[0]
    onSubmit({
      prompt: trimmedPrompt,
      model: model.id,
      minVram: model.minVram,
      walletAddress: address,
      feePercent,
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Prompt &amp; Escrow</CardTitle>
        <CardDescription>
          Funds stay locked until a valid proof is verified on-chain.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="model">Model</FieldLabel>
              <Select
                items={MODEL_ITEMS}
                value={modelId}
                onValueChange={(value) => {
                  if (value) setModelId(value)
                }}
              >
                <SelectTrigger id="model" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {MODEL_ITEMS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor="prompt">Prompt</FieldLabel>
              <Textarea
                id="prompt"
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder="Ask the model anything…"
                className="min-h-36 leading-relaxed"
                required
              />
            </Field>

            <CostSummary />

            <Field>
              <Button
                type="submit"
                size="lg"
                disabled={isBusy || !trimmedPrompt}
              >
                {isBusy ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <Lock data-icon="inline-start" />
                )}
                {isBusy ? 'Running inference…' : 'Lock TON & Run Inference'}
              </Button>
              <FieldDescription className="text-xs">
                {address ? (
                  <>
                    Paying from{' '}
                    <span className="font-mono">{truncateAddress(address)}</span>
                  </>
                ) : (
                  'Connect a TON wallet to lock escrow — you will be prompted on submit.'
                )}
              </FieldDescription>
            </Field>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  )
}
