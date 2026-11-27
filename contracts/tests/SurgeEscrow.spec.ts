import { beginCell, toNano } from '@ton/core'
import { Blockchain, type SandboxContract, type TreasuryContract } from '@ton/sandbox'
import '@ton/test-utils'
import { SurgeEscrow } from '../build/SurgeEscrow/SurgeEscrow_SurgeEscrow'

const REQUEST_ID = 0x9b2f4c1e7a6d4b3c8e5f0a1b2c3d4e5fn
const PRICE = toNano('0.5')
const GAS = toNano('0.05')
const ONE_DAY = 86_400

describe('SurgeEscrow', () => {
  let blockchain: Blockchain
  let backend: SandboxContract<TreasuryContract>
  let treasury: SandboxContract<TreasuryContract>
  let payer: SandboxContract<TreasuryContract>
  let worker: SandboxContract<TreasuryContract>
  let stranger: SandboxContract<TreasuryContract>
  let escrow: SandboxContract<SurgeEscrow>

  const lock = (requestId = REQUEST_ID, value = PRICE) =>
    escrow.send(payer.getSender(), { value }, { $$type: 'LockPayment', requestId })

  beforeEach(async () => {
    blockchain = await Blockchain.create()
    blockchain.now = 1_800_000_000
    ;[backend, treasury, payer, worker, stranger] = await Promise.all(
      ['backend', 'treasury', 'payer', 'worker', 'stranger'].map((name) =>
        blockchain.treasury(name),
      ),
    )

    escrow = blockchain.openContract(
      await SurgeEscrow.fromInit(backend.address, treasury.address, 5n, 15n),
    )
    const deployment = await escrow.send(backend.getSender(), { value: toNano('0.5') }, null)
    expect(deployment.transactions).toHaveTransaction({
      to: escrow.address,
      deploy: true,
      success: true,
    })
  })

  it('stores the 5% base / 15% surge configuration', async () => {
    const config = await escrow.getConfig()
    expect(config.backend.equals(backend.address)).toBe(true)
    expect(config.treasury.equals(treasury.address)).toBe(true)
    expect(config.baseFeePct).toBe(5n)
    expect(config.surgeFeePct).toBe(15n)
  })

  it('locks a payment under its requestId', async () => {
    expect(await escrow.getLockedAmount(REQUEST_ID)).toBe(0n)
    await lock()
    expect(await escrow.getLockedAmount(REQUEST_ID)).toBe(PRICE)
    expect((await escrow.getEscrow(REQUEST_ID))?.payer.equals(payer.address)).toBe(true)
  })

  it('accepts the hand-built LockPayment body used by the Telegram bot', async () => {
    const body = beginCell().storeUint(0x53450001, 32).storeUint(REQUEST_ID, 128).endCell()
    await payer.send({ to: escrow.address, value: PRICE, body })
    expect(await escrow.getLockedAmount(REQUEST_ID)).toBe(PRICE)
  })

  it('rejects a second lock for the same requestId and dust payments', async () => {
    await lock()
    const duplicate = await lock()
    expect(duplicate.transactions).toHaveTransaction({ to: escrow.address, success: false })

    const dust = await lock(REQUEST_ID + 1n, toNano('0.05'))
    expect(dust.transactions).toHaveTransaction({ to: escrow.address, success: false })
    expect(await escrow.getLockedAmount(REQUEST_ID + 1n)).toBe(0n)
  })

  it('releases with a 95/5 split at the base fee', async () => {
    await lock()
    const result = await escrow.send(
      backend.getSender(),
      { value: GAS },
      { $$type: 'ReleasePayment', requestId: REQUEST_ID, worker: worker.address, surge: false },
    )

    expect(result.transactions).toHaveTransaction({
      from: escrow.address,
      to: worker.address,
      value: toNano('0.475'),
    })
    expect(result.transactions).toHaveTransaction({
      from: escrow.address,
      to: treasury.address,
      value: toNano('0.025'),
    })
    expect(await escrow.getLockedAmount(REQUEST_ID)).toBe(0n)
  })

  it('releases with an 85/15 split during surge', async () => {
    await lock()
    const result = await escrow.send(
      backend.getSender(),
      { value: GAS },
      { $$type: 'ReleasePayment', requestId: REQUEST_ID, worker: worker.address, surge: true },
    )

    expect(result.transactions).toHaveTransaction({
      from: escrow.address,
      to: worker.address,
      value: toNano('0.425'),
    })
    expect(result.transactions).toHaveTransaction({
      from: escrow.address,
      to: treasury.address,
      value: toNano('0.075'),
    })
  })

  it('refunds the full amount to the payer', async () => {
    await lock()
    const result = await escrow.send(
      backend.getSender(),
      { value: GAS },
      { $$type: 'RefundPayment', requestId: REQUEST_ID },
    )

    expect(result.transactions).toHaveTransaction({
      from: escrow.address,
      to: payer.address,
      value: PRICE,
    })
    expect(await escrow.getLockedAmount(REQUEST_ID)).toBe(0n)
  })

  it('only lets the backend release or refund', async () => {
    await lock()
    const release = await escrow.send(
      stranger.getSender(),
      { value: GAS },
      { $$type: 'ReleasePayment', requestId: REQUEST_ID, worker: stranger.address, surge: false },
    )
    const refund = await escrow.send(
      stranger.getSender(),
      { value: GAS },
      { $$type: 'RefundPayment', requestId: REQUEST_ID },
    )

    expect(release.transactions).toHaveTransaction({ to: escrow.address, success: false })
    expect(refund.transactions).toHaveTransaction({ to: escrow.address, success: false })
    expect(await escrow.getLockedAmount(REQUEST_ID)).toBe(PRICE)
  })

  it('cannot settle the same request twice', async () => {
    await lock()
    const release = () =>
      escrow.send(
        backend.getSender(),
        { value: GAS },
        { $$type: 'ReleasePayment', requestId: REQUEST_ID, worker: worker.address, surge: false },
      )
    await release()
    const second = await release()

    expect(second.transactions).toHaveTransaction({ to: escrow.address, success: false })
    expect(second.transactions).not.toHaveTransaction({ from: escrow.address, to: worker.address })
  })

  it('lets only the payer reclaim, and only after 24 hours', async () => {
    await lock()
    const reclaim = (sender: SandboxContract<TreasuryContract>) =>
      escrow.send(
        sender.getSender(),
        { value: GAS },
        { $$type: 'ReclaimExpired', requestId: REQUEST_ID },
      )

    const early = await reclaim(payer)
    expect(early.transactions).toHaveTransaction({ to: escrow.address, success: false })

    blockchain.now! += ONE_DAY
    const wrongSender = await reclaim(stranger)
    expect(wrongSender.transactions).toHaveTransaction({ to: escrow.address, success: false })

    const expired = await reclaim(payer)
    expect(expired.transactions).toHaveTransaction({
      from: escrow.address,
      to: payer.address,
      value: PRICE,
    })
    expect(await escrow.getLockedAmount(REQUEST_ID)).toBe(0n)
  })

  it('never pays out more than it holds across many settlements', async () => {
    const floatBefore = (await blockchain.getContract(escrow.address)).balance
    for (let i = 0n; i < 10n; i++) {
      await lock(REQUEST_ID + i)
      await escrow.send(
        backend.getSender(),
        { value: GAS },
        { $$type: 'ReleasePayment', requestId: REQUEST_ID + i, worker: worker.address, surge: i % 2n === 0n },
      )
    }
    const floatAfter = (await blockchain.getContract(escrow.address)).balance
    expect(floatAfter).toBeGreaterThanOrEqual(floatBefore)
  })
})
