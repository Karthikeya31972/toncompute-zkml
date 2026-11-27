import type { Address } from '@ton/core'
import {
  TonConnect,
  toUserFriendlyAddress,
  UserRejectsError,
  WalletWrongNetworkError,
  type IStorage,
  type Wallet,
} from '@tonconnect/sdk'
import type { Network } from './config'
import {
  buildLockPaymentTransaction,
  buildReclaimExpiredTransaction,
  type LockPaymentTransaction,
} from './escrow'
import { TonConnectSession } from './models'

const IDLE_TIMEOUT_MS = 15 * 60_000
const RESTORE_DEADLINE_MS = 10_000

export type PaymentAction = {
  /** False when the link also has to connect the wallet first. */
  walletConnected: boolean
  url: string
}

export type WalletHooks = {
  walletConnected(telegramId: number, walletAddress: string): Promise<void>
  walletDisconnected?(telegramId: number): Promise<void>
  /** The wallet connected but did not process the payment folded into the link. */
  confirmationNeeded(telegramId: number, requestId: string): Promise<void>
  paymentDeclined(telegramId: number, requestId: string): Promise<void>
  connectionFailed(
    telegramId: number,
    requestId: string | null,
    reason: 'wrong_network' | 'error',
  ): Promise<void>
}

type PendingPayment = { requestId: string; transaction: LockPaymentTransaction }

type Session = {
  connector: TonConnect
  /** The payment folded into the connect link that is currently outstanding. */
  pending: PendingPayment | null
  idleTimer: NodeJS.Timeout | null
  unsubscribe: () => void
}

class MongoSessionStorage implements IStorage {
  constructor(private readonly telegramId: number) {}

  async setItem(key: string, value: string) {
    await TonConnectSession.updateOne(
      { telegramId: this.telegramId, key },
      { $set: { value } },
      { upsert: true },
    )
  }

  async getItem(key: string) {
    const row = await TonConnectSession.findOne({ telegramId: this.telegramId, key }).lean()
    return row?.value ?? null
  }

  async removeItem(key: string) {
    await TonConnectSession.deleteOne({ telegramId: this.telegramId, key })
  }
}

const logError = (context: string) => (error: unknown) =>
  console.error(`[wallet] ${context}:`, error instanceof Error ? error.message : error)

export class WalletSessions {
  private readonly sessions = new Map<number, Promise<Session>>()

  constructor(
    private readonly options: {
      manifestUrl: string
      universalLink: string
      bridgeUrl: string
      network: Network
      escrowAddress: Address
    },
    private readonly hooks: WalletHooks,
  ) {}

  /**
   * Asks the user's wallet to lock the payment for `requestId` and returns the
   * link to put behind the inline button.
   */
  async requestPayment(
    telegramId: number,
    requestId: string,
    validUntil: number,
  ): Promise<PaymentAction> {
    const transaction = buildLockPaymentTransaction({
      requestId,
      escrowAddress: this.options.escrowAddress,
      network: this.options.network,
      validUntil,
    })
    return this.dispatchTransaction(telegramId, requestId, transaction)
  }

  /**
   * Asks the user's wallet to reclaim an expired SurgeEscrow entry (`0x53450004`)
   * and returns the link to put behind the inline button.
   */
  async requestReclaim(
    telegramId: number,
    requestId: string,
    validUntil: number,
  ): Promise<PaymentAction> {
    const transaction = buildReclaimExpiredTransaction({
      requestId,
      escrowAddress: this.options.escrowAddress,
      network: this.options.network,
      validUntil,
    })
    return this.dispatchTransaction(telegramId, requestId, transaction)
  }

  /**
   * Disconnects any live TON Connect session and removes persisted session rows
   * from MongoDB so the user can bind a different wallet.
   */
  async disconnect(telegramId: number): Promise<boolean> {
    let hadSession = false
    const existing = this.sessions.get(telegramId)
    if (existing) {
      this.sessions.delete(telegramId)
      try {
        const session = await existing
        if (session.connector.connected) {
          hadSession = true
          await session.connector.disconnect().catch(logError('disconnecting wallet'))
        }
        this.release(session)
      } catch {
        // Ignore broken in-memory session cleanup.
      }
    }

    const { deletedCount } = await TonConnectSession.deleteMany({ telegramId })
    if ((deletedCount ?? 0) > 0) hadSession = true

    if (this.hooks.walletDisconnected) {
      await this.hooks.walletDisconnected(telegramId).catch(logError('clearing wallet address'))
    }
    return hadSession
  }

  private async dispatchTransaction(
    telegramId: number,
    requestId: string,
    transaction: LockPaymentTransaction,
  ): Promise<PaymentAction> {
    const session = await this.open(telegramId)
    const { connector } = session

    if (connector.connected && connector.account?.chain !== transaction.network) {
      await connector.disconnect().catch(logError('disconnecting a wrong-network wallet'))
    }

    if (connector.connected) {
      void this.sendOverSession(session, telegramId, { requestId, transaction })
      return { walletConnected: true, url: this.options.universalLink }
    }

    session.pending = { requestId, transaction }
    const url = connector.connect(
      { universalLink: this.options.universalLink, bridgeUrl: this.options.bridgeUrl },
      { embeddedRequest: { method: 'sendTransaction', request: transaction } },
    )
    return { walletConnected: false, url }
  }

  closeAll() {
    for (const [telegramId, opening] of this.sessions) {
      this.sessions.delete(telegramId)
      void opening.then((session) => this.release(session)).catch(() => {})
    }
  }

  private async open(telegramId: number): Promise<Session> {
    let opening = this.sessions.get(telegramId)
    if (!opening) {
      opening = this.create(telegramId)
      this.sessions.set(telegramId, opening)
      opening.catch(() => this.sessions.delete(telegramId))
    }
    const session = await opening
    this.touch(telegramId, session)
    return session
  }

  private async create(telegramId: number): Promise<Session> {
    const connector = new TonConnect({
      manifestUrl: this.options.manifestUrl,
      storage: new MongoSessionStorage(telegramId),
      analytics: { mode: 'off' },
    })
    connector.setConnectionNetwork(this.options.network === 'mainnet' ? '-239' : '-3')

    const session: Session = {
      connector,
      pending: null,
      idleTimer: null,
      unsubscribe: () => {},
    }
    session.unsubscribe = connector.onStatusChange(
      (wallet) => {
        void this.handleStatus(telegramId, session, wallet).catch(logError('handling status'))
      },
      (error) => {
        const requestId = session.pending?.requestId ?? null
        session.pending = null
        const reason = error instanceof WalletWrongNetworkError ? 'wrong_network' : 'error'
        void this.hooks
          .connectionFailed(telegramId, requestId, reason)
          .catch(logError('reporting a failed connection'))
      },
    )

    await connector
      .restoreConnection({ openingDeadlineMS: RESTORE_DEADLINE_MS })
      .catch(logError('restoring a session'))
    return session
  }

  private async handleStatus(telegramId: number, session: Session, wallet: Wallet | null) {
    if (!wallet) return

    await this.hooks.walletConnected(
      telegramId,
      toUserFriendlyAddress(wallet.account.address, this.options.network === 'testnet'),
    )

    const pending = session.pending
    if (!pending) return
    session.pending = null

    const embedded = wallet.embeddedResponse
    if (!embedded) {
      // Wallets without embedded-request support only connect; send the payment over the session.
      await this.hooks.confirmationNeeded(telegramId, pending.requestId)
      void this.sendOverSession(session, telegramId, pending)
    } else if (!embedded.ok) {
      await this.hooks.paymentDeclined(telegramId, pending.requestId)
    }
  }

  private async sendOverSession(session: Session, telegramId: number, payment: PendingPayment) {
    try {
      await session.connector.sendTransaction(payment.transaction)
    } catch (error) {
      if (error instanceof UserRejectsError) {
        await this.hooks
          .paymentDeclined(telegramId, payment.requestId)
          .catch(logError('reporting a declined payment'))
      } else {
        // Leave the request open: the reconciler expires it if nothing lands on-chain.
        logError(`sending payment ${payment.requestId}`)(error)
      }
    }
  }

  /** Bridge connections are long-lived SSE streams, so idle ones are paused. */
  private touch(telegramId: number, session: Session) {
    if (session.idleTimer) clearTimeout(session.idleTimer)
    session.idleTimer = setTimeout(() => {
      this.sessions.delete(telegramId)
      this.release(session)
    }, IDLE_TIMEOUT_MS)
    session.idleTimer.unref()
  }

  private release(session: Session) {
    if (session.idleTimer) clearTimeout(session.idleTimer)
    session.unsubscribe()
    session.connector.pauseConnection()
  }
}
