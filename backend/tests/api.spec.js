const { randomBytes } = require('node:crypto')
const { Address } = require('@ton/core')
const { keyPairFromSeed, sign } = require('@ton/crypto')
const request = require('supertest')
const { WebSocket } = require('ws')
const {
  buildRefundPaymentBody,
  buildReleasePaymentBody,
  REFUND_PAYMENT_OPCODE,
  RELEASE_PAYMENT_OPCODE,
} = require('../escrow')
const { createMarketplaceServer } = require('../server')

const REQUEST_ID = '9b2f4c1e-7a6d-4b3c-8e5f-0a1b2c3d4e5f'
const REQUEST_ID_2 = '11111111-2222-4333-8444-555555555555'
const PAYER_WALLET = 'UQD4nXq7Lm2KpV9sTbR1wZcJ6hY3uGfA8oEe5WiNtKyB0xMd'

function makeFakeStores() {
  const nodes = new Map()
  const jobs = new Map()

  const NodeReputation = {
    find() {
      const list = Array.from(nodes.values())
      return {
        sort(spec) {
          const sorted = [...list].sort((a, b) => {
            if (spec.reputationScore && b.reputationScore !== a.reputationScore) {
              return (b.reputationScore - a.reputationScore) * (spec.reputationScore < 0 ? 1 : -1)
            }
            if (spec.validProofs) {
              return (b.validProofs - a.validProofs) * (spec.validProofs < 0 ? 1 : -1)
            }
            return 0
          })
          return { lean: async () => sorted }
        },
      }
    },
    findOneAndUpdate({ address }, update, options = {}) {
      let doc = nodes.get(address)
      if (!doc && options.upsert) {
        doc = {
          address,
          gpuModel: 'Unknown GPU',
          vramGb: 0,
          validProofs: 0,
          reputationScore: 50,
          status: 'offline',
          lastSeen: new Date(),
          ...(update.$setOnInsert || {}),
        }
      }
      if (doc) {
        if (update.$inc) {
          for (const [k, v] of Object.entries(update.$inc)) {
            doc[k] = (doc[k] || 0) + v
          }
        }
        if (update.$set) {
          Object.assign(doc, update.$set)
        }
        nodes.set(address, doc)
      }
      return { lean: async () => (doc ? { ...doc } : null) }
    },
  }

  const InferenceJob = {
    async create(data) {
      if (jobs.has(data.requestId)) {
        const err = new Error('Duplicate key')
        err.code = 11000
        throw err
      }
      const doc = { ...data }
      jobs.set(data.requestId, doc)
      return doc
    },
    async updateOne({ requestId }, update) {
      const doc = jobs.get(requestId)
      if (!doc) return { modifiedCount: 0 }
      if (update.$set) Object.assign(doc, update.$set)
      return { modifiedCount: 1 }
    },
  }

  return { nodes, jobs, NodeReputation, InferenceJob }
}

function makeWorkerIdentity(seedByte, addressHexByte) {
  const keypair = keyPairFromSeed(Buffer.alloc(32, seedByte))
  const address = Address.parse(`0:${addressHexByte.repeat(32)}`).toString({
    testOnly: true,
    bounceable: false,
  })
  return {
    address,
    publicKeyHex: Buffer.from(keypair.publicKey).toString('hex'),
    signNonce: (nonce) => Buffer.from(sign(Buffer.from(nonce, 'utf8'), keypair.secretKey)).toString('hex'),
  }
}

async function connectWorker(port, identity, gpuModel, vramGb) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}?role=worker`)
    ws.on('error', reject)
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString())
      if (msg.type === 'auth_challenge') {
        ws.send(
          JSON.stringify({
            type: 'worker_auth',
            address: identity.address,
            publicKey: identity.publicKeyHex,
            signature: identity.signNonce(msg.nonce),
            gpuModel,
            vramGb,
          }),
        )
      } else if (msg.type === 'auth_ok') {
        resolve(ws)
      } else if (msg.type === 'auth_error') {
        reject(new Error(msg.error))
      }
    })
  })
}

function waitForEvent(ws, targetEvent, targetRequestId) {
  return new Promise((resolve) => {
    const handler = (raw) => {
      const msg = JSON.parse(raw.toString())
      if (msg.event === targetEvent && msg.requestId === targetRequestId) {
        ws.off('message', handler)
        resolve(msg)
      }
    }
    ws.on('message', handler)
  })
}

describe('TONCompute backend API & WebSocket orchestrator', () => {
  let stores
  let escrowSettler
  let fetchImpl
  let server
  let wss
  let app
  let port

  beforeEach(async () => {
    stores = makeFakeStores()
    escrowSettler = {
      isConfigured: false,
      getLockedAmount: jest.fn().mockResolvedValue(500_000_000n),
      releasePayment: jest.fn().mockResolvedValue({ ok: true }),
      refundPayment: jest.fn().mockResolvedValue({ ok: true }),
    }
    fetchImpl = jest.fn().mockResolvedValue({ ok: true, status: 200 })

    const created = createMarketplaceServer({
      NodeReputation: stores.NodeReputation,
      InferenceJob: stores.InferenceJob,
      escrowSettler,
      fetchImpl,
      telegramWebhookUrl: 'http://telegram-bot:4000',
      telegramWebhookSecret: 'test-secret',
      frontendUrl: 'http://custom-frontend.local:3000',
    })
    app = created.app
    server = created.server
    wss = created.wss

    await new Promise((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        port = server.address().port
        resolve()
      })
    })
  })

  afterEach(async () => {
    for (const client of wss.clients) {
      client.terminate()
    }
    await new Promise((resolve) => wss.close(resolve))
    await new Promise((resolve) => server.close(resolve))
  })

  it('serves Prometheus metrics on GET /metrics', async () => {
    const res = await request(app).get('/metrics')
    expect(res.status).toBe(200)
    expect(res.text).toContain('marketplace_connected_nodes_total 0')
    expect(res.text).toContain('marketplace_tasks_in_queue_total 0')
    expect(res.text).toContain('marketplace_escrow_release_success_rate 1')
  })

  it('returns NodeReputation sorted by reputationScore descending on GET /api/leaderboard', async () => {
    stores.nodes.set('addr-low', {
      address: 'addr-low',
      gpuModel: 'RTX 3090',
      vramGb: 24,
      validProofs: 4,
      reputationScore: 35,
      status: 'idle',
    })
    stores.nodes.set('addr-high', {
      address: 'addr-high',
      gpuModel: 'A100',
      vramGb: 80,
      validProofs: 20,
      reputationScore: 95,
      status: 'busy',
    })

    const res = await request(app).get('/api/leaderboard')
    expect(res.status).toBe(200)
    expect(res.body.map((n) => n.address)).toEqual(['addr-high', 'addr-low'])
  })

  it('allows CORS for localhost:3000 and FRONTEND_URL while blocking unknown origins', async () => {
    const allowed = await request(app).get('/metrics').set('Origin', 'http://localhost:3000')
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:3000')

    const custom = await request(app)
      .get('/metrics')
      .set('Origin', 'http://custom-frontend.local:3000')
    expect(custom.headers['access-control-allow-origin']).toBe('http://custom-frontend.local:3000')

    const blocked = await request(app).get('/metrics').set('Origin', 'https://evil.example')
    expect(blocked.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('validates POST /inference payloads and rejects duplicates', async () => {
    const invalidCases = [
      { prompt: 'hi', model: 'llama3:8b', minVram: 8, walletAddress: PAYER_WALLET },
      { requestId: 'bad-id', prompt: 'hi', model: 'llama3:8b', minVram: 8, walletAddress: PAYER_WALLET },
      { requestId: REQUEST_ID, prompt: ' ', model: 'llama3:8b', minVram: 8, walletAddress: PAYER_WALLET },
      { requestId: REQUEST_ID, prompt: 'hi', model: '', minVram: 8, walletAddress: PAYER_WALLET },
      { requestId: REQUEST_ID, prompt: 'hi', model: 'llama3:8b', minVram: -1, walletAddress: PAYER_WALLET },
      { requestId: REQUEST_ID, prompt: 'hi', model: 'llama3:8b', minVram: 8 },
    ]

    for (const payload of invalidCases) {
      const res = await request(app).post('/inference').send(payload)
      expect(res.status).toBe(400)
      expect(typeof res.body.error).toBe('string')
    }

    const first = await request(app).post('/inference').send({
      requestId: REQUEST_ID,
      prompt: 'Prove this model.',
      model: 'llama3:8b',
      minVram: 8,
      walletAddress: PAYER_WALLET,
    })
    expect(first.status).toBe(202)
    expect(first.body).toEqual({
      ok: true,
      requestId: REQUEST_ID,
      status: 'queued',
      surge: false,
    })

    const dup = await request(app).post('/inference').send({
      requestId: REQUEST_ID,
      prompt: 'Prove this model.',
      model: 'llama3:8b',
      minVram: 8,
      walletAddress: PAYER_WALLET,
    })
    expect(dup.status).toBe(409)
  })

  it('authenticates workers via challenge-response, dispatches by minVram, settles escrow, and fires Telegram webhook', async () => {
    const smallNode = makeWorkerIdentity(1, 'aa')
    const bigNode = makeWorkerIdentity(2, 'bb')

    const smallWs = await connectWorker(port, smallNode, 'GTX 1650', 4)
    const bigWs = await connectWorker(port, bigNode, 'RTX 4090', 24)

    const frontendWs = new WebSocket(`ws://127.0.0.1:${port}`)
    await new Promise((resolve) => frontendWs.on('open', resolve))

    const completedPromise = waitForEvent(frontendWs, 'task_completed', REQUEST_ID_2)

    bigWs.on('message', (raw) => {
      const msg = JSON.parse(raw.toString())
      if (msg.type === 'task_assign') {
        bigWs.send(JSON.stringify({ type: 'proof_generating', requestId: msg.requestId }))
        bigWs.send(
          JSON.stringify({
            type: 'task_result',
            requestId: msg.requestId,
            result: [0.42, 0.88],
            proofHash: `0x${'ab'.repeat(32)}`,
          }),
        )
      }
    })

    const smallAssigned = jest.fn()
    smallWs.on('message', (raw) => {
      const msg = JSON.parse(raw.toString())
      if (msg.type === 'task_assign') smallAssigned()
    })

    const postRes = await request(app).post('/inference').send({
      requestId: REQUEST_ID_2,
      prompt: 'Run 8GB model',
      model: 'llama3:8b',
      minVram: 8,
      telegramId: 987654321,
    })
    expect(postRes.status).toBe(202)

    const completed = await completedPromise
    expect(completed.workerAddress).toBe(bigNode.address)
    expect(completed.proofHash).toBe(`0x${'ab'.repeat(32)}`)
    expect(completed.result).toBe('[0.42,0.88]')
    expect(typeof completed.settlementMs).toBe('number')
    expect(smallAssigned).not.toHaveBeenCalled()

    expect(escrowSettler.releasePayment).toHaveBeenCalledWith(REQUEST_ID_2, bigNode.address, false)
    expect(stores.nodes.get(bigNode.address).reputationScore).toBe(55)
    expect(stores.nodes.get(bigNode.address).validProofs).toBe(1)

    expect(fetchImpl).toHaveBeenCalledWith(
      'http://telegram-bot:4000/webhook/completed',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'x-webhook-secret': 'test-secret' }),
      }),
    )

    smallWs.close()
    bigWs.close()
    frontendWs.close()
  })

  it('slashes worker reputation by 30 and triggers RefundPayment when proof verification fails', async () => {
    const worker = makeWorkerIdentity(3, 'cc')
    const workerWs = await connectWorker(port, worker, 'RTX 4090', 24)
    const frontendWs = new WebSocket(`ws://127.0.0.1:${port}`)
    await new Promise((resolve) => frontendWs.on('open', resolve))

    const slashedPromise = waitForEvent(frontendWs, 'task_slashed', REQUEST_ID)

    workerWs.on('message', (raw) => {
      const msg = JSON.parse(raw.toString())
      if (msg.type === 'task_assign') {
        workerWs.send(
          JSON.stringify({
            type: 'task_result',
            requestId: msg.requestId,
            result: 'bad-output',
            proofHash: '0xdeadbeef',
            valid: false,
          }),
        )
      }
    })

    await request(app).post('/inference').send({
      requestId: REQUEST_ID,
      prompt: 'Test slashing',
      model: 'tiny_sequential.onnx',
      minVram: 2,
      walletAddress: PAYER_WALLET,
    })

    const slashed = await slashedPromise
    expect(slashed.workerAddress).toBe(worker.address)
    expect(escrowSettler.refundPayment).toHaveBeenCalledWith(REQUEST_ID)
    expect(stores.nodes.get(worker.address).reputationScore).toBe(20)

    workerWs.close()
    frontendWs.close()
  })

  it('rejects worker connections that fail challenge-response verification', async () => {
    const worker = makeWorkerIdentity(4, 'dd')
    const closed = await new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}?role=worker`)
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString())
        if (msg.type === 'auth_challenge') {
          ws.send(
            JSON.stringify({
              type: 'worker_auth',
              address: worker.address,
              publicKey: worker.publicKeyHex,
              signature: randomBytes(64).toString('hex'),
              gpuModel: 'RTX 4090',
              vramGb: 24,
            }),
          )
        }
      })
      ws.on('close', (code) => resolve(code))
    })

    expect(closed).toBe(1008)
  })

  it('builds SurgeEscrow ReleasePayment and RefundPayment cell bodies matching Tact opcodes', () => {
    const workerAddr = Address.parse(`0:${'ee'.repeat(32)}`)
    const releaseSlice = buildReleasePaymentBody(REQUEST_ID, workerAddr.toString(), true).beginParse()
    expect(releaseSlice.loadUint(32)).toBe(RELEASE_PAYMENT_OPCODE)
    expect(releaseSlice.loadUintBig(128)).toBe(0x9b2f4c1e7a6d4b3c8e5f0a1b2c3d4e5fn)
    expect(releaseSlice.loadAddress().equals(workerAddr)).toBe(true)
    expect(releaseSlice.loadBit()).toBe(true)

    const refundSlice = buildRefundPaymentBody(REQUEST_ID).beginParse()
    expect(refundSlice.loadUint(32)).toBe(REFUND_PAYMENT_OPCODE)
    expect(refundSlice.loadUintBig(128)).toBe(0x9b2f4c1e7a6d4b3c8e5f0a1b2c3d4e5fn)
  })
})
