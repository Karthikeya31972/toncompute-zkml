import { randomUUID } from 'node:crypto'
import { Markup, type Telegraf } from 'telegraf'
import { message } from 'telegraf/filters'
import { INFERENCE_PRICE_TON, RECLAIM_AFTER_SECONDS, type EscrowReader } from './escrow'
import * as messages from './messages'
import * as defaultStore from './store'
import type { WalletSessions } from './wallet'

/** The TON Connect SDK rejects requests valid for more than five minutes. */
const PAYMENT_WINDOW_SECONDS = 290
/** Time allowed for a transaction signed at the last moment to reach the escrow. */
const CONFIRMATION_GRACE_SECONDS = 60
const MAX_UNPAID_REQUESTS = 3

export const BOT_COMMANDS = [
  { command: 'start', description: 'What TONCompute does' },
  { command: 'points', description: 'Your $COMPUTE airdrop balance' },
  { command: 'reclaim', description: 'Reclaim expired escrow after 24h' },
  { command: 'disconnect', description: 'Disconnect your TON wallet session' },
  { command: 'help', description: 'How paying and proofs work' },
]

export const openWalletButton = (url: string) =>
  Markup.inlineKeyboard([Markup.button.url('Open wallet', url)])

export type BotWalletClient = Pick<
  WalletSessions,
  'requestPayment' | 'requestReclaim' | 'disconnect'
>

export type BotStore = Pick<
  typeof defaultStore,
  'ensureUser' | 'countAwaitingPayment' | 'createRequest' | 'transition' | 'listReclaimCandidates'
>

export type BotDeps = {
  store?: BotStore
  escrow?: EscrowReader
  now?: () => Date
}

function formatRemainingTime(remainingSeconds: number): string {
  const clamped = Math.max(60, remainingSeconds)
  const hours = Math.floor(clamped / 3600)
  const minutes = Math.ceil((clamped % 3600) / 60)
  if (hours > 0) return `${hours}h ${minutes}m`
  return `${minutes}m`
}

export function registerHandlers(bot: Telegraf, wallets: BotWalletClient, deps: BotDeps = {}) {
  const store = deps.store ?? defaultStore
  const nowFn = deps.now ?? (() => new Date())

  // Payments come from the sender's own wallet, so group chats are ignored.
  bot.use((ctx, next) => (ctx.chat?.type === 'private' ? next() : undefined))

  bot.start(async (ctx) => {
    await store.ensureUser(ctx.from.id)
    await ctx.reply(messages.welcome(ctx.from.first_name), { parse_mode: 'HTML' })
  })

  bot.help((ctx) => ctx.reply(messages.help, { parse_mode: 'HTML' }))

  bot.command('points', async (ctx) => {
    const user = await store.ensureUser(ctx.from.id)
    await ctx.reply(messages.points(user?.airdropPoints ?? 0, user?.walletAddress ?? null), {
      parse_mode: 'HTML',
    })
  })

  bot.command('disconnect', async (ctx) => {
    const hadSession = await wallets.disconnect(ctx.from.id)
    await ctx.reply(messages.walletDisconnected(hadSession))
  })

  bot.command('reclaim', async (ctx) => {
    const telegramId = ctx.from.id
    const candidates = await store.listReclaimCandidates(telegramId)
    if (candidates.length === 0) {
      await ctx.reply(messages.noReclaimableRequests)
      return
    }

    const nowMs = nowFn().getTime()
    const reclaimWindowMs = RECLAIM_AFTER_SECONDS * 1000
    const mature: typeof candidates = []
    const premature: typeof candidates = []

    for (const candidate of candidates) {
      if (nowMs - candidate.createdAt.getTime() >= reclaimWindowMs) {
        mature.push(candidate)
      } else {
        premature.push(candidate)
      }
    }

    let selected = null as (typeof candidates)[number] | null
    for (const candidate of mature) {
      if (deps.escrow) {
        try {
          const locked = await deps.escrow.lockedAmount(candidate.requestId)
          if (locked === 0n) continue
        } catch {
          // If RPC is temporarily unreadable, still let the user attempt on-chain reclaim.
        }
      }
      selected = candidate
      break
    }

    if (!selected) {
      if (premature.length > 0) {
        const nextCandidate = premature[0]
        const elapsedMs = nowMs - nextCandidate.createdAt.getTime()
        const remainingSeconds = Math.ceil((reclaimWindowMs - elapsedMs) / 1000)
        await ctx.reply(
          messages.reclaimTooEarly(
            nextCandidate.requestId,
            formatRemainingTime(remainingSeconds),
          ),
          { parse_mode: 'HTML' },
        )
        return
      }
      await ctx.reply(messages.noReclaimableRequests)
      return
    }

    const validUntil = Math.floor(nowMs / 1000) + PAYMENT_WINDOW_SECONDS
    try {
      const action = await wallets.requestReclaim(telegramId, selected.requestId, validUntil)
      const label = action.walletConnected
        ? 'Open wallet to reclaim TON'
        : 'Connect wallet & reclaim TON'
      await ctx.reply(messages.reclaimPrompt(selected.requestId, action.walletConnected), {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([Markup.button.url(label, action.url)]),
      })
    } catch (error) {
      console.error(`[bot] preparing reclaim ${selected.requestId}:`, (error as Error).message)
      await ctx.reply(messages.paymentLinkFailed)
    }
  })

  bot.on(message('text'), async (ctx) => {
    const prompt = ctx.message.text.trim()
    if (!prompt) return
    if (prompt.startsWith('/')) {
      await ctx.reply(messages.unknownCommand)
      return
    }

    const telegramId = ctx.from.id
    await store.ensureUser(telegramId)
    if ((await store.countAwaitingPayment(telegramId)) >= MAX_UNPAID_REQUESTS) {
      await ctx.reply(messages.tooManyUnpaid(MAX_UNPAID_REQUESTS))
      return
    }

    const requestId = randomUUID()
    const validUntil = Math.floor(Date.now() / 1000) + PAYMENT_WINDOW_SECONDS
    await store.createRequest({
      requestId,
      telegramId,
      chatId: ctx.chat.id,
      prompt,
      paymentDeadline: new Date((validUntil + CONFIRMATION_GRACE_SECONDS) * 1000),
    })

    let action
    try {
      action = await wallets.requestPayment(telegramId, requestId, validUntil)
    } catch (error) {
      console.error(`[bot] preparing payment ${requestId}:`, (error as Error).message)
      await store.transition(requestId, 'awaiting_payment', 'cancelled')
      await ctx.reply(messages.paymentLinkFailed)
      return
    }

    const label = action.walletConnected
      ? 'Open wallet'
      : `Connect wallet & pay ${INFERENCE_PRICE_TON} TON`
    await ctx.reply(messages.paymentPrompt(requestId, action.walletConnected), {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([Markup.button.url(label, action.url)]),
    })
  })

  bot.catch((error, ctx) => {
    console.error(`[bot] update ${ctx.update.update_id} failed:`, error)
  })
}
