import { Address, Cell } from '@ton/core'
import {
  buildLockPaymentPayload,
  buildLockPaymentTransaction,
  buildReclaimExpiredPayload,
  buildReclaimExpiredTransaction,
  LOCK_PAYMENT_OPCODE,
  RECLAIM_EXPIRED_OPCODE,
  requestIdToUint128,
} from '../src/escrow'

// The same id contracts/tests/SurgeEscrow.spec.ts locks with a hand-built body.
const REQUEST_ID = '9b2f4c1e-7a6d-4b3c-8e5f-0a1b2c3d4e5f'
const REQUEST_ID_UINT = 0x9b2f4c1e7a6d4b3c8e5f0a1b2c3d4e5fn
const ESCROW = Address.parse(`0:${'ab'.repeat(32)}`)

describe('escrow payment encoding', () => {
  it('maps a UUID onto the contract uint128 requestId', () => {
    expect(requestIdToUint128(REQUEST_ID)).toBe(REQUEST_ID_UINT)
    expect(requestIdToUint128(REQUEST_ID.toUpperCase())).toBe(REQUEST_ID_UINT)
  })

  it('rejects ids that are not UUIDs', () => {
    expect(() => requestIdToUint128('42')).toThrow('not a UUID')
    expect(() => requestIdToUint128(REQUEST_ID.replace(/-/g, ''))).toThrow('not a UUID')
  })

  it('builds exactly the LockPayment body the contract parses', () => {
    const body = Cell.fromBase64(buildLockPaymentPayload(REQUEST_ID)).beginParse()
    expect(body.loadUint(32)).toBe(LOCK_PAYMENT_OPCODE)
    expect(body.loadUintBig(128)).toBe(REQUEST_ID_UINT)
    expect(body.remainingBits).toBe(0)
    expect(body.remainingRefs).toBe(0)
  })

  it('requests 0.5 TON to the escrow on the configured network', () => {
    const testnet = buildLockPaymentTransaction({
      requestId: REQUEST_ID,
      escrowAddress: ESCROW,
      network: 'testnet',
      validUntil: 1_800_000_000,
    })
    expect(testnet.validUntil).toBe(1_800_000_000)
    expect(testnet.network).toBe('-3')
    expect(testnet.messages).toHaveLength(1)
    expect(testnet.messages[0].amount).toBe('500000000')

    const destination = Address.parseFriendly(testnet.messages[0].address)
    expect(destination.address.equals(ESCROW)).toBe(true)
    expect(destination.isBounceable).toBe(true)
    expect(destination.isTestOnly).toBe(true)

    const mainnet = buildLockPaymentTransaction({
      requestId: REQUEST_ID,
      escrowAddress: ESCROW,
      network: 'mainnet',
      validUntil: 1_800_000_000,
    })
    expect(mainnet.network).toBe('-239')
    expect(Address.parseFriendly(mainnet.messages[0].address).isTestOnly).toBe(false)
  })

  it('builds the ReclaimExpired body and transaction with 0x53450004 opcode', () => {
    const body = Cell.fromBase64(buildReclaimExpiredPayload(REQUEST_ID)).beginParse()
    expect(body.loadUint(32)).toBe(RECLAIM_EXPIRED_OPCODE)
    expect(body.loadUintBig(128)).toBe(REQUEST_ID_UINT)
    expect(body.remainingBits).toBe(0)
    expect(body.remainingRefs).toBe(0)

    const tx = buildReclaimExpiredTransaction({
      requestId: REQUEST_ID,
      escrowAddress: ESCROW,
      network: 'testnet',
      validUntil: 1_800_000_000,
    })
    expect(tx.network).toBe('-3')
    expect(tx.messages).toHaveLength(1)
    expect(tx.messages[0].amount).toBe('50000000')
  })
})
