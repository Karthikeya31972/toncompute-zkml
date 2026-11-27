import { Address, beginCell, toNano } from '@ton/core'
import { TonClient } from '@ton/ton'
import type { Network } from './config'

/** Must match `message(0x53450001) LockPayment` and `message(0x53450004) ReclaimExpired` in contracts/src/SurgeEscrow.tact. */
export const LOCK_PAYMENT_OPCODE = 0x53450001
export const RECLAIM_EXPIRED_OPCODE = 0x53450004
export const INFERENCE_PRICE_TON = '0.5'
export const INFERENCE_PRICE_NANO = toNano(INFERENCE_PRICE_TON)
export const RECLAIM_GAS_NANO = toNano('0.05')
export const RECLAIM_AFTER_SECONDS = 86_400

const CHAIN_IDS: Record<Network, string> = { mainnet: '-239', testnet: '-3' }
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isRequestId(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

/** A UUID is exactly 128 bits, so its hex digits are the contract's uint128 requestId. */
export function requestIdToUint128(requestId: string): bigint {
  if (!isRequestId(requestId)) throw new Error(`requestId is not a UUID: ${requestId}`)
  return BigInt(`0x${requestId.replace(/-/g, '')}`)
}

export function buildLockPaymentPayload(requestId: string): string {
  return beginCell()
    .storeUint(LOCK_PAYMENT_OPCODE, 32)
    .storeUint(requestIdToUint128(requestId), 128)
    .endCell()
    .toBoc()
    .toString('base64')
}

export function buildReclaimExpiredPayload(requestId: string): string {
  return beginCell()
    .storeUint(RECLAIM_EXPIRED_OPCODE, 32)
    .storeUint(requestIdToUint128(requestId), 128)
    .endCell()
    .toBoc()
    .toString('base64')
}

export type LockPaymentTransaction = {
  validUntil: number
  network: string
  messages: { address: string; amount: string; payload: string }[]
}

export function buildLockPaymentTransaction(options: {
  requestId: string
  escrowAddress: Address
  network: Network
  validUntil: number
}): LockPaymentTransaction {
  return {
    validUntil: options.validUntil,
    network: CHAIN_IDS[options.network],
    messages: [
      {
        address: options.escrowAddress.toString({
          bounceable: true,
          testOnly: options.network === 'testnet',
        }),
        amount: INFERENCE_PRICE_NANO.toString(),
        payload: buildLockPaymentPayload(options.requestId),
      },
    ],
  }
}

export function buildReclaimExpiredTransaction(options: {
  requestId: string
  escrowAddress: Address
  network: Network
  validUntil: number
}): LockPaymentTransaction {
  return {
    validUntil: options.validUntil,
    network: CHAIN_IDS[options.network],
    messages: [
      {
        address: options.escrowAddress.toString({
          bounceable: true,
          testOnly: options.network === 'testnet',
        }),
        amount: RECLAIM_GAS_NANO.toString(),
        payload: buildReclaimExpiredPayload(options.requestId),
      },
    ],
  }
}

export type EscrowReader = {
  /** Nanotons currently locked under the request; 0 when nothing is locked. */
  lockedAmount(requestId: string): Promise<bigint>
}

export function createEscrowReader(options: {
  endpoint: string
  apiKey: string | undefined
  escrowAddress: Address
}): EscrowReader {
  const client = new TonClient({ endpoint: options.endpoint, apiKey: options.apiKey })
  return {
    async lockedAmount(requestId) {
      const { stack } = await client.runMethod(options.escrowAddress, 'lockedAmount', [
        { type: 'int', value: requestIdToUint128(requestId) },
      ])
      return stack.readBigNumber()
    },
  }
}
