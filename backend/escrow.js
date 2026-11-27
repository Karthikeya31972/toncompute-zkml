const { Address, beginCell, internal, SendMode, toNano } = require('@ton/core')
const { mnemonicToPrivateKey } = require('@ton/crypto')
const { TonClient, WalletContractV4, WalletContractV5R1 } = require('@ton/ton')

/** Must match opcodes in contracts/src/SurgeEscrow.tact. */
const RELEASE_PAYMENT_OPCODE = 0x53450002
const REFUND_PAYMENT_OPCODE = 0x53450003
const SETTLE_GAS_TON = toNano('0.05')

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const NETWORKS = {
  mainnet: { endpoint: 'https://toncenter.com/api/v2/jsonRPC', globalId: -239 },
  testnet: { endpoint: 'https://testnet.toncenter.com/api/v2/jsonRPC', globalId: -3 },
}

function isUuid(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

function requestIdToUint128(requestId) {
  if (!isUuid(requestId)) {
    throw new Error(`requestId is not a UUID: ${requestId}`)
  }
  return BigInt(`0x${requestId.replace(/-/g, '')}`)
}

function buildReleasePaymentBody(requestId, workerAddress, surge) {
  return beginCell()
    .storeUint(RELEASE_PAYMENT_OPCODE, 32)
    .storeUint(requestIdToUint128(requestId), 128)
    .storeAddress(Address.parse(workerAddress))
    .storeBit(Boolean(surge))
    .endCell()
}

function buildRefundPaymentBody(requestId) {
  return beginCell()
    .storeUint(REFUND_PAYMENT_OPCODE, 32)
    .storeUint(requestIdToUint128(requestId), 128)
    .endCell()
}

async function openBackendWallet(client, network, mnemonicRaw, version = 'v4') {
  const words = mnemonicRaw.trim().split(/\s+/)
  const { publicKey, secretKey } = await mnemonicToPrivateKey(words)

  if (version === 'v5r1') {
    const wallet = client.open(
      WalletContractV5R1.create({
        publicKey,
        walletId: {
          networkGlobalId: NETWORKS[network].globalId,
          context: { walletVersion: 'v5r1', workchain: 0, subwalletNumber: 0 },
        },
      }),
    )
    return {
      getSeqno: () => wallet.getSeqno(),
      send: (seqno, messages) =>
        wallet.sendTransfer({ seqno, secretKey, messages, sendMode: SendMode.PAY_GAS_SEPARATELY }),
    }
  }

  const wallet = client.open(WalletContractV4.create({ workchain: 0, publicKey }))
  return {
    getSeqno: () => wallet.getSeqno(),
    send: (seqno, messages) =>
      wallet.sendTransfer({ seqno, secretKey, messages, sendMode: SendMode.PAY_GAS_SEPARATELY }),
  }
}

function createEscrowSettler(config = {}) {
  const network = (config.network || process.env.TON_NETWORK || 'testnet').trim().toLowerCase()
  const networkMeta = NETWORKS[network] || NETWORKS.testnet
  const escrowRaw = (config.escrowAddress || process.env.ESCROW_CONTRACT_ADDRESS || '').trim()
  const mnemonicRaw = (config.backendMnemonic || process.env.BACKEND_MNEMONIC || '').trim()
  const walletVersion = (config.walletVersion || process.env.BACKEND_WALLET_VERSION || 'v4')
    .trim()
    .toLowerCase()
  const apiKey = (config.toncenterApiKey || process.env.TONCENTER_API_KEY || '').trim() || undefined

  const escrowAddress = escrowRaw ? Address.parse(escrowRaw) : null
  const client = escrowAddress ? new TonClient({ endpoint: networkMeta.endpoint, apiKey }) : null

  let walletPromise = null
  let sendQueue = Promise.resolve()

  function getWallet() {
    if (!client || !mnemonicRaw) return Promise.resolve(null)
    if (!walletPromise) {
      walletPromise = openBackendWallet(client, network === 'mainnet' ? 'mainnet' : 'testnet', mnemonicRaw, walletVersion)
    }
    return walletPromise
  }

  function enqueueSettlement(body) {
    if (!escrowAddress || !mnemonicRaw) {
      return Promise.resolve({ ok: true, simulated: true })
    }
    const task = sendQueue.then(async () => {
      const wallet = await getWallet()
      if (!wallet) return { ok: true, simulated: true }
      const seqno = await wallet.getSeqno()
      await wallet.send(seqno, [
        internal({
          to: escrowAddress,
          value: SETTLE_GAS_TON,
          bounce: true,
          body,
        }),
      ])
      return { ok: true, simulated: false }
    })
    sendQueue = task.catch(() => {})
    return task
  }

  return {
    isConfigured: Boolean(escrowAddress && mnemonicRaw),
    async getLockedAmount(requestId) {
      if (!client || !escrowAddress) return 0n
      const { stack } = await client.runMethod(escrowAddress, 'lockedAmount', [
        { type: 'int', value: requestIdToUint128(requestId) },
      ])
      return stack.readBigNumber()
    },
    releasePayment(requestId, workerAddress, surge) {
      return enqueueSettlement(buildReleasePaymentBody(requestId, workerAddress, surge))
    },
    refundPayment(requestId) {
      return enqueueSettlement(buildRefundPaymentBody(requestId))
    },
  }
}

module.exports = {
  RELEASE_PAYMENT_OPCODE,
  REFUND_PAYMENT_OPCODE,
  SETTLE_GAS_TON,
  isUuid,
  requestIdToUint128,
  buildReleasePaymentBody,
  buildRefundPaymentBody,
  createEscrowSettler,
}
