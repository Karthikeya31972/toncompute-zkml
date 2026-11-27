import { createHash, timingSafeEqual } from 'node:crypto'
import express, { type ErrorRequestHandler, type Express } from 'express'
import { isRequestId } from './escrow'
import type { CompletionResult } from './store'

export const WEBHOOK_SECRET_HEADER = 'x-webhook-secret'

export type WebhookDeps = {
  completeRequest(
    requestId: string,
    telegramId: number,
    proofHash: string,
  ): Promise<CompletionResult>
  /** Must not reject; a user who blocked the bot still keeps their points. */
  notifyCompleted(
    chatId: number,
    result: string,
    proofHash: string,
    airdropPoints: number,
  ): Promise<void>
  /** When set, callers must send it in the `x-webhook-secret` header. */
  secret?: string
}

type CompletedPayload = {
  requestId: string
  telegramId: number
  result: string
  proofHash: string
}

const digest = (value: string) => createHash('sha256').update(value).digest()

function secretMatches(expected: string, received: unknown): boolean {
  return typeof received === 'string' && timingSafeEqual(digest(expected), digest(received))
}

function parsePayload(body: unknown): CompletedPayload | string {
  if (typeof body !== 'object' || body === null) return 'Expected a JSON object'
  const { requestId, telegramId, result, proofHash } = body as Record<string, unknown>

  if (!isRequestId(requestId)) return 'requestId must be a UUID'

  const parsedTelegramId =
    typeof telegramId === 'string' && /^\d+$/.test(telegramId) ? Number(telegramId) : telegramId
  if (typeof parsedTelegramId !== 'number' || !Number.isSafeInteger(parsedTelegramId)) {
    return 'telegramId must be an integer'
  }

  if (typeof proofHash !== 'string' || !proofHash.trim()) return 'proofHash must be a non-empty string'
  if (result === undefined || result === null) return 'result is required'

  return {
    requestId: requestId.toLowerCase(),
    telegramId: parsedTelegramId,
    // ONNX models return tensors, so non-string output is shown as JSON.
    result: typeof result === 'string' ? result : JSON.stringify(result),
    proofHash: proofHash.trim(),
  }
}

export function createWebhookApp(deps: WebhookDeps): Express {
  if (process.env.NODE_ENV === 'production' && !deps.secret?.trim()) {
    throw new Error('TELEGRAM_WEBHOOK_SECRET is required when NODE_ENV=production')
  }

  const app = express()
  app.disable('x-powered-by')
  app.use(express.json({ limit: '1mb' }))

  app.get('/health', (_req, res) => {
    res.json({ ok: true })
  })

  app.post('/webhook/completed', async (req, res) => {
    if (deps.secret && !secretMatches(deps.secret, req.headers[WEBHOOK_SECRET_HEADER])) {
      res.status(401).json({ error: 'Invalid webhook secret' })
      return
    }

    const payload = parsePayload(req.body)
    if (typeof payload === 'string') {
      res.status(400).json({ error: payload })
      return
    }

    const completion = await deps.completeRequest(
      payload.requestId,
      payload.telegramId,
      payload.proofHash,
    )

    if (completion.status === 'unknown') {
      res.status(404).json({ error: 'No paid request matches this requestId and telegramId' })
      return
    }
    if (completion.status === 'duplicate') {
      res.json({ ok: true, duplicate: true })
      return
    }

    await deps.notifyCompleted(
      completion.chatId,
      payload.result,
      payload.proofHash,
      completion.airdropPoints,
    )
    res.json({ ok: true, airdropPoints: completion.airdropPoints })
  })

  const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
    const status = typeof error?.status === 'number' && error.status < 500 ? error.status : 500
    if (status === 500) console.error('[webhook]', error)
    res.status(status).json({ error: status === 500 ? 'Internal error' : 'Invalid request body' })
  }
  app.use(handleError)

  return app
}
