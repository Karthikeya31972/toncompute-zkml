import axios from 'axios'
import mongoose from 'mongoose'
import { Telegraf } from 'telegraf'
import { BOT_COMMANDS, openWalletButton, registerHandlers } from './bot'
import { loadConfig } from './config'
import { createEscrowReader } from './escrow'
import * as messages from './messages'
import { InferenceRequest, TelegramUser, TonConnectSession } from './models'
import { startReconciler, type DispatchOutcome, type InferenceJob } from './payments'
import * as store from './store'
import { WalletSessions } from './wallet'
import { createWebhookApp } from './webhook'

const BACKEND_TIMEOUT_MS = 15_000

async function main() {
  const config = loadConfig()

  await mongoose.connect(config.mongoUri)
  await Promise.all([TelegramUser.init(), InferenceRequest.init(), TonConnectSession.init()])

  const bot = new Telegraf(config.botToken)

  const notify = async (chatId: number, html: string, extra: object = {}) => {
    try {
      await bot.telegram.sendMessage(chatId, html, {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        ...extra,
      })
    } catch (error) {
      console.error(`[bot] could not message chat ${chatId}:`, (error as Error).message)
    }
  }

  // The bot only serves private chats, where the chat id is the user's Telegram id.
  const wallets = new WalletSessions(
    {
      manifestUrl: config.manifestUrl,
      universalLink: config.walletUniversalLink,
      bridgeUrl: config.walletBridgeUrl,
      network: config.network,
      escrowAddress: config.escrowAddress,
    },
    {
      walletConnected: (telegramId, walletAddress) =>
        store.setWalletAddress(telegramId, walletAddress),
      walletDisconnected: (telegramId) => store.setWalletAddress(telegramId, null),
      confirmationNeeded: (telegramId) =>
        notify(telegramId, messages.confirmInWallet, openWalletButton(config.walletUniversalLink)),
      paymentDeclined: async (telegramId, requestId) => {
        if (await store.transition(requestId, 'awaiting_payment', 'cancelled')) {
          await notify(telegramId, messages.paymentDeclined(requestId))
        }
      },
      connectionFailed: async (telegramId, requestId, reason) => {
        if (requestId) await store.transition(requestId, 'awaiting_payment', 'cancelled')
        await notify(
          telegramId,
          reason === 'wrong_network'
            ? messages.wrongNetwork(config.network)
            : messages.connectionFailed,
        )
      },
    },
  )

  const escrowReader = createEscrowReader({
    endpoint: config.toncenterEndpoint,
    apiKey: config.toncenterApiKey,
    escrowAddress: config.escrowAddress,
  })

  registerHandlers(bot, wallets, { escrow: escrowReader })

  const submit = async (job: InferenceJob): Promise<DispatchOutcome> => {
    try {
      await axios.post(`${config.backendUrl}/inference`, job, { timeout: BACKEND_TIMEOUT_MS })
      return 'accepted'
    } catch (error) {
      const status = axios.isAxiosError(error) ? error.response?.status : undefined
      const permanent =
        status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429
      console.error(`[payments] dispatching ${job.requestId}:`, (error as Error).message)
      return permanent ? 'rejected' : 'unavailable'
    }
  }

  const stopReconciler = startReconciler({
    store,
    escrow: escrowReader,
    submit,
    notify,
  })

  const server = createWebhookApp({
    completeRequest: store.completeRequest,
    notifyCompleted: (chatId, result, proofHash, airdropPoints) =>
      notify(chatId, messages.completed(result, proofHash, airdropPoints)),
    secret: config.webhookSecret,
  }).listen(config.webhookPort, () => {
    console.log(`[webhook] listening on :${config.webhookPort}`)
  })

  const shutdown = async (signal: string) => {
    console.log(`[bot] ${signal} received, shutting down`)
    stopReconciler()
    wallets.closeAll()
    try {
      bot.stop(signal)
    } catch {
      // Telegraf throws if polling never started.
    }
    await new Promise((resolve) => server.close(resolve))
    await mongoose.disconnect()
    process.exit(0)
  }
  process.once('SIGINT', () => void shutdown('SIGINT'))
  process.once('SIGTERM', () => void shutdown('SIGTERM'))

  await bot.telegram.setMyCommands(BOT_COMMANDS)
  console.log(`[bot] starting on TON ${config.network}`)
  await bot.launch()
}

main().catch((error) => {
  console.error('[bot] fatal:', error instanceof Error ? error.message : error)
  process.exit(1)
})
