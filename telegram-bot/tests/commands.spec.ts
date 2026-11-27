import { Telegraf, Telegram } from 'telegraf'
import { RECLAIM_AFTER_SECONDS } from '../src/escrow'
import { registerHandlers, type BotDeps, type BotStore, type BotWalletClient } from '../src/bot'

const CHAT_ID = 123456789
const REQUEST_ID = '9b2f4c1e-7a6d-4b3c-8e5f-0a1b2c3d4e5f'
const NOW = new Date('2026-11-27T12:00:00Z')

function commandUpdate(command: string) {
  return {
    update_id: 1,
    message: {
      message_id: 10,
      date: Math.floor(NOW.getTime() / 1000),
      chat: { id: CHAT_ID, type: 'private' as const, first_name: 'Alice' },
      from: { id: CHAT_ID, is_bot: false, first_name: 'Alice' },
      text: command,
      entities: [{ offset: 0, length: command.length, type: 'bot_command' as const }],
    },
  }
}

function setupBot(overrides: {
  candidates?: { requestId: string; status: 'failed' | 'expired' | 'paid' | 'dispatched'; createdAt: Date }[]
  disconnectResult?: boolean
  walletConnected?: boolean
  lockedAmount?: bigint
} = {}) {
  const bot = new Telegraf('000000:test-token')
  bot.botInfo = {
    id: 1,
    is_bot: true,
    first_name: 'TONComputeTestBot',
    username: 'toncompute_test_bot',
    can_join_groups: false,
    can_read_all_group_messages: false,
    supports_inline_queries: false,
  }
  const callApi = jest
    .spyOn(Telegram.prototype, 'callApi')
    .mockResolvedValue({ message_id: 99 } as never)

  const wallets: jest.Mocked<BotWalletClient> = {
    requestPayment: jest.fn(),
    requestReclaim: jest.fn().mockResolvedValue({
      walletConnected: overrides.walletConnected ?? false,
      url: 'https://app.tonkeeper.com/ton-connect?reclaim=1',
    }),
    disconnect: jest.fn().mockResolvedValue(overrides.disconnectResult ?? true),
  }

  const store: jest.Mocked<BotStore> = {
    ensureUser: jest.fn().mockResolvedValue({ telegramId: CHAT_ID, airdropPoints: 0, walletAddress: null }),
    countAwaitingPayment: jest.fn().mockResolvedValue(0),
    createRequest: jest.fn().mockResolvedValue(undefined),
    transition: jest.fn().mockResolvedValue(true),
    listReclaimCandidates: jest.fn().mockResolvedValue(overrides.candidates ?? []),
  }

  const deps: BotDeps = {
    store,
    now: () => NOW,
    ...(overrides.lockedAmount !== undefined
      ? { escrow: { lockedAmount: jest.fn().mockResolvedValue(overrides.lockedAmount) } }
      : {}),
  }

  registerHandlers(bot, wallets, deps)
  return { bot, callApi, wallets, store }
}

describe('Telegram bot /disconnect, /reclaim, and /help commands', () => {
  afterEach(() => jest.restoreAllMocks())

  it('documents /reclaim and /disconnect in /help', async () => {
    const { bot, callApi } = setupBot()
    await bot.handleUpdate(commandUpdate('/help'))

    expect(callApi).toHaveBeenCalledTimes(1)
    expect(callApi.mock.calls[0][0]).toBe('sendMessage')
    const payload = callApi.mock.calls[0][1] as { text: string }
    expect(payload.text).toContain('/reclaim')
    expect(payload.text).toContain('/disconnect')
  })

  it('/disconnect clears the user TON Connect session and confirms', async () => {
    const { bot, callApi, wallets } = setupBot({ disconnectResult: true })
    await bot.handleUpdate(commandUpdate('/disconnect'))

    expect(wallets.disconnect).toHaveBeenCalledWith(CHAT_ID)
    expect(callApi).toHaveBeenCalledTimes(1)
    const payload = callApi.mock.calls[0][1] as { text: string }
    expect(payload.text).toContain('Wallet session cleared')
  })

  it('/disconnect informs the user cleanly when no session exists', async () => {
    const { bot, callApi, wallets } = setupBot({ disconnectResult: false })
    await bot.handleUpdate(commandUpdate('/disconnect'))

    expect(wallets.disconnect).toHaveBeenCalledWith(CHAT_ID)
    const payload = callApi.mock.calls[0][1] as { text: string }
    expect(payload.text).toContain('No active TON Connect session')
  })

  it('/reclaim rejects requests younger than 24 hours without building a transaction', async () => {
    const createdAt = new Date(NOW.getTime() - (RECLAIM_AFTER_SECONDS - 1_800) * 1000)
    const { bot, callApi, wallets } = setupBot({
      candidates: [{ requestId: REQUEST_ID, status: 'failed', createdAt }],
    })

    await bot.handleUpdate(commandUpdate('/reclaim'))

    expect(wallets.requestReclaim).not.toHaveBeenCalled()
    expect(callApi).toHaveBeenCalledTimes(1)
    const payload = callApi.mock.calls[0][1] as { text: string }
    expect(payload.text).toContain('cannot be reclaimed yet')
    expect(payload.text).toContain('30m')
  })

  it('/reclaim replies with a ReclaimExpired TON Connect button once 24 hours have passed', async () => {
    const createdAt = new Date(NOW.getTime() - RECLAIM_AFTER_SECONDS * 1000)
    const { bot, callApi, wallets } = setupBot({
      candidates: [{ requestId: REQUEST_ID, status: 'expired', createdAt }],
      lockedAmount: 500_000_000n,
    })

    await bot.handleUpdate(commandUpdate('/reclaim'))

    expect(wallets.requestReclaim).toHaveBeenCalledWith(
      CHAT_ID,
      REQUEST_ID,
      Math.floor(NOW.getTime() / 1000) + 290,
    )
    expect(callApi).toHaveBeenCalledTimes(1)
    const payload = callApi.mock.calls[0][1] as {
      chat_id: number
      text: string
      reply_markup?: unknown
    }
    expect(payload.chat_id).toBe(CHAT_ID)
    expect(payload.text).toContain('Reclaim expired escrow')
    expect(payload.text).toContain(REQUEST_ID)
    expect(JSON.stringify(payload.reply_markup)).toContain(
      'https://app.tonkeeper.com/ton-connect?reclaim=1',
    )
  })

  it('/reclaim skips matured entries that hold 0 locked TON on-chain', async () => {
    const createdAt = new Date(NOW.getTime() - (RECLAIM_AFTER_SECONDS + 100) * 1000)
    const { bot, callApi, wallets } = setupBot({
      candidates: [{ requestId: REQUEST_ID, status: 'expired', createdAt }],
      lockedAmount: 0n,
    })

    await bot.handleUpdate(commandUpdate('/reclaim'))

    expect(wallets.requestReclaim).not.toHaveBeenCalled()
    const payload = callApi.mock.calls[0][1] as { text: string }
    expect(payload.text).toContain('no expired or failed requests')
  })
})
