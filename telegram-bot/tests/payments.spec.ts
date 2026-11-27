import { INFERENCE_PRICE_NANO } from '../src/escrow'
import type { RequestStatus } from '../src/models'
import {
  MAX_DISPATCH_ATTEMPTS,
  reconcileOnce,
  type DispatchOutcome,
  type PaymentStore,
  type ReconcilerDeps,
} from '../src/payments'
import type { PendingRequest } from '../src/store'

const REQUEST_ID = '9b2f4c1e-7a6d-4b3c-8e5f-0a1b2c3d4e5f'
const NOW = new Date('2026-11-27T12:00:00Z')
const CHAT_ID = 123456789

type Row = PendingRequest & { status: RequestStatus; nextDispatchAt: Date }

function setup(overrides: Partial<Row> = {}) {
  const row: Row = {
    requestId: REQUEST_ID,
    telegramId: CHAT_ID,
    chatId: CHAT_ID,
    prompt: 'What is a zk-SNARK?',
    paymentDeadline: new Date(NOW.getTime() + 60_000),
    dispatchAttempts: 0,
    status: 'awaiting_payment',
    nextDispatchAt: new Date(0),
    ...overrides,
  }

  const store: PaymentStore = {
    listAwaitingPayment: async () => (row.status === 'awaiting_payment' ? [{ ...row }] : []),
    listDispatchable: async (now) =>
      row.status === 'paid' && row.nextDispatchAt <= now ? [{ ...row }] : [],
    transition: async (_requestId, from, to) => {
      if (row.status !== from) return false
      row.status = to
      return true
    },
    scheduleDispatchRetry: async (_requestId, nextDispatchAt) => {
      row.dispatchAttempts += 1
      row.nextDispatchAt = nextDispatchAt
    },
  }

  const lockedAmount = jest.fn<Promise<bigint>, [string]>().mockResolvedValue(0n)
  const submit = jest.fn<Promise<DispatchOutcome>, [unknown]>().mockResolvedValue('accepted')
  const notify = jest.fn<Promise<void>, [number, string]>().mockResolvedValue(undefined)
  const deps: ReconcilerDeps = {
    store,
    escrow: { lockedAmount },
    submit,
    notify,
    chainReadSpacingMs: 0,
  }

  return { row, deps, lockedAmount, submit, notify }
}

describe('reconcileOnce', () => {
  beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}))
  afterEach(() => jest.restoreAllMocks())

  it('dispatches the prompt to the backend once the escrow holds the payment', async () => {
    const { row, deps, lockedAmount, submit, notify } = setup()
    lockedAmount.mockResolvedValue(INFERENCE_PRICE_NANO)

    await reconcileOnce(deps, NOW)

    expect(lockedAmount).toHaveBeenCalledWith(REQUEST_ID)
    expect(submit).toHaveBeenCalledWith({
      requestId: REQUEST_ID,
      prompt: 'What is a zk-SNARK?',
      model: 'tiny_sequential.onnx',
      minVram: 2,
      telegramId: CHAT_ID,
    })
    expect(row.status).toBe('dispatched')
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][1]).toContain('Payment locked')

    await reconcileOnce(deps, NOW)
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('does not dispatch while nothing, or too little, is locked', async () => {
    const { row, deps, lockedAmount, submit, notify } = setup()
    lockedAmount.mockResolvedValue(INFERENCE_PRICE_NANO - 1n)

    await reconcileOnce(deps, NOW)

    expect(row.status).toBe('awaiting_payment')
    expect(submit).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
  })

  it('expires an unpaid request after its deadline and tells the user', async () => {
    const { row, deps, submit, notify } = setup({ paymentDeadline: new Date(NOW.getTime() - 1) })

    await reconcileOnce(deps, NOW)

    expect(row.status).toBe('expired')
    expect(submit).not.toHaveBeenCalled()
    expect(notify.mock.calls[0][1]).toContain('expired')
  })

  it('still honours a payment that landed right at the deadline', async () => {
    const { row, deps, lockedAmount } = setup({ paymentDeadline: new Date(NOW.getTime() - 1) })
    lockedAmount.mockResolvedValue(INFERENCE_PRICE_NANO)

    await reconcileOnce(deps, NOW)

    expect(row.status).toBe('dispatched')
  })

  it('never expires a request because the chain could not be read', async () => {
    const { row, deps, lockedAmount, notify } = setup({
      paymentDeadline: new Date(NOW.getTime() - 1),
    })
    lockedAmount.mockRejectedValue(new Error('429 Too Many Requests'))

    await reconcileOnce(deps, NOW)

    expect(row.status).toBe('awaiting_payment')
    expect(notify).not.toHaveBeenCalled()
  })

  it('keeps a paid request and backs off while the backend is unreachable', async () => {
    const { row, deps, submit } = setup({ status: 'paid' })
    submit.mockResolvedValue('unavailable')

    await reconcileOnce(deps, NOW)

    expect(row.status).toBe('paid')
    expect(row.dispatchAttempts).toBe(1)
    expect(row.nextDispatchAt.getTime()).toBeGreaterThan(NOW.getTime())

    await reconcileOnce(deps, NOW)
    expect(submit).toHaveBeenCalledTimes(1)

    submit.mockResolvedValue('accepted')
    await reconcileOnce(deps, row.nextDispatchAt)
    expect(submit).toHaveBeenCalledTimes(2)
    expect(row.status).toBe('dispatched')
  })

  it('treats a thrown submit error as a retryable outage', async () => {
    const { row, deps, submit } = setup({ status: 'paid' })
    submit.mockRejectedValue(new Error('socket hang up'))

    await reconcileOnce(deps, NOW)

    expect(row.status).toBe('paid')
    expect(row.dispatchAttempts).toBe(1)
  })

  it('fails the request and explains the escrow when the backend refuses it', async () => {
    const { row, deps, submit, notify } = setup({ status: 'paid' })
    submit.mockResolvedValue('rejected')

    await reconcileOnce(deps, NOW)

    expect(row.status).toBe('failed')
    expect(notify.mock.calls[0][1]).toContain('reclaim')
  })

  it('gives up after the last retry', async () => {
    const { row, deps, submit, notify } = setup({
      status: 'paid',
      dispatchAttempts: MAX_DISPATCH_ATTEMPTS - 1,
    })
    submit.mockResolvedValue('unavailable')

    await reconcileOnce(deps, NOW)

    expect(row.status).toBe('failed')
    expect(notify).toHaveBeenCalledTimes(1)
  })
})
