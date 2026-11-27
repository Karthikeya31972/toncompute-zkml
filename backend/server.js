const { randomBytes } = require('node:crypto')
const http = require('node:http')
const path = require('node:path')
const { Address } = require('@ton/core')
const { signVerify } = require('@ton/crypto')
const cors = require('cors')
const dotenv = require('dotenv')
const express = require('express')
const mongoose = require('mongoose')
const { Gauge, Registry } = require('prom-client')
const { WebSocket, WebSocketServer } = require('ws')
const { createEscrowSettler, isUuid } = require('./escrow')
const { InferenceJob } = require('./models/InferenceJob')
const { NodeReputation } = require('./models/NodeReputation')

dotenv.config({
  path: [path.resolve(__dirname, '.env'), path.resolve(__dirname, '../.env')],
  quiet: true,
})

const SURGE_QUEUE_THRESHOLD = 100
const REPUTATION_REWARD = 5
const REPUTATION_PENALTY = 30
const DEFAULT_REPUTATION = 50
const PROOF_HASH_PATTERN = /^(0x)?[0-9a-fA-F]{16,}$/
const HEX_PATTERN = /^(0x)?[0-9a-fA-F]+$/

function clampReputation(score) {
  return Math.max(0, Math.min(100, score))
}

function parseHexBuffer(value) {
  if (typeof value !== 'string') return null
  const clean = value.trim().replace(/^0x/i, '')
  if (!clean || clean.length % 2 !== 0 || !HEX_PATTERN.test(clean)) return null
  return Buffer.from(clean, 'hex')
}

function serializeResult(value) {
  return typeof value === 'string' ? value : JSON.stringify(value)
}

function buildAllowedOrigins(extraOrigin) {
  const origins = new Set([
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://127.0.0.1:5173',
    'http://localhost:5173',
  ])
  if (extraOrigin) {
    for (const candidate of extraOrigin.split(',')) {
      const trimmed = candidate.trim().replace(/\/+$/, '')
      if (trimmed) origins.add(trimmed)
    }
  }
  return origins
}

function validateInferencePayload(body) {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { error: 'Expected a JSON object' }
  }

  const { requestId, prompt, model, minVram, walletAddress, telegramId } = body

  if (!isUuid(requestId)) {
    return { error: 'requestId must be a valid UUID' }
  }
  if (typeof prompt !== 'string' || !prompt.trim()) {
    return { error: 'prompt must be a non-empty string' }
  }
  if (typeof model !== 'string' || !model.trim()) {
    return { error: 'model must be a non-empty string' }
  }

  const parsedVram = minVram === undefined ? 2 : Number(minVram)
  if (!Number.isFinite(parsedVram) || parsedVram < 0) {
    return { error: 'minVram must be a non-negative number' }
  }

  const hasWallet = typeof walletAddress === 'string' && walletAddress.trim().length > 0
  if (walletAddress !== undefined && walletAddress !== null && !hasWallet) {
    return { error: 'walletAddress must be a non-empty string' }
  }

  let parsedTelegramId = null
  if (telegramId !== undefined && telegramId !== null) {
    const rawId =
      typeof telegramId === 'string' && /^\d+$/.test(telegramId) ? Number(telegramId) : telegramId
    if (typeof rawId !== 'number' || !Number.isSafeInteger(rawId) || rawId <= 0) {
      return { error: 'telegramId must be a positive integer' }
    }
    parsedTelegramId = rawId
  }

  if (!hasWallet && parsedTelegramId === null) {
    return { error: 'Either walletAddress or telegramId is required' }
  }

  return {
    value: {
      requestId: requestId.toLowerCase(),
      prompt: prompt.trim(),
      model: model.trim(),
      minVram: parsedVram,
      walletAddress: hasWallet ? walletAddress.trim() : null,
      telegramId: parsedTelegramId,
    },
  }
}

function verifySubmittedProof(payload) {
  const { result, proofHash, proof, valid } = payload
  if (valid === false) {
    return { ok: false, reason: 'Worker reported invalid proof' }
  }
  if (result === undefined || result === null) {
    return { ok: false, reason: 'Inference result missing' }
  }
  if (typeof proofHash !== 'string' || !PROOF_HASH_PATTERN.test(proofHash.trim())) {
    return { ok: false, reason: 'proofHash failed format verification' }
  }
  if (proof !== undefined && proof !== null) {
    if (typeof proof === 'object' && proof.verified === false) {
      return { ok: false, reason: 'EZKL proof verification failed' }
    }
  }
  return { ok: true, proofHash: proofHash.trim(), result: serializeResult(result) }
}

function verifyWorkerAuth(nonce, payload) {
  const { address, publicKey, signature, gpuModel, vramGb } = payload
  if (typeof address !== 'string' || !address.trim()) {
    return { error: 'Worker address is required' }
  }
  try {
    Address.parse(address.trim())
  } catch {
    return { error: 'Worker address is not a valid TON address' }
  }

  const pubKeyBuf = parseHexBuffer(publicKey)
  const sigBuf = parseHexBuffer(signature)
  if (!pubKeyBuf || pubKeyBuf.length !== 32) {
    return { error: 'publicKey must be a 32-byte hex string' }
  }
  if (!sigBuf || sigBuf.length !== 64) {
    return { error: 'signature must be a 64-byte hex string' }
  }

  const isSignatureValid = signVerify(Buffer.from(nonce, 'utf8'), sigBuf, pubKeyBuf)
  if (!isSignatureValid) {
    return { error: 'Challenge signature verification failed' }
  }

  const parsedVram = Number(vramGb)
  if (!Number.isFinite(parsedVram) || parsedVram < 0) {
    return { error: 'vramGb must be a non-negative number' }
  }

  return {
    worker: {
      address: address.trim(),
      gpuModel: typeof gpuModel === 'string' && gpuModel.trim() ? gpuModel.trim() : 'Unknown GPU',
      vramGb: parsedVram,
    },
  }
}

function createMetricsRegistry() {
  const register = new Registry()
  const connectedNodes = new Gauge({
    name: 'marketplace_connected_nodes_total',
    help: 'Number of GPU worker nodes currently connected via WebSocket',
    registers: [register],
  })
  const tasksInQueue = new Gauge({
    name: 'marketplace_tasks_in_queue_total',
    help: 'Number of queued inference tasks waiting for worker dispatch',
    registers: [register],
  })
  const escrowSuccessRate = new Gauge({
    name: 'marketplace_escrow_release_success_rate',
    help: 'Ratio of successful SurgeEscrow ReleasePayment settlements (0.0 to 1.0)',
    registers: [register],
  })

  connectedNodes.set(0)
  tasksInQueue.set(0)
  escrowSuccessRate.set(1)

  return { register, connectedNodes, tasksInQueue, escrowSuccessRate }
}

async function notifyTelegramWebhook({ webhookUrl, webhookSecret, fetchImpl, payload }) {
  if (!webhookUrl) return
  const target = `${webhookUrl.replace(/\/+$/, '')}/webhook/completed`
  const headers = { 'Content-Type': 'application/json' }
  if (webhookSecret) headers['x-webhook-secret'] = webhookSecret

  try {
    const response = await fetchImpl(target, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    })
    if (!response.ok) {
      console.error(`[backend] Telegram webhook responded with HTTP ${response.status}`)
    }
  } catch (error) {
    console.error('[backend] failed notifying Telegram webhook:', error.message)
  }
}

function createMarketplaceServer(deps = {}) {
  const NodeRepModel = deps.NodeReputation || NodeReputation
  const JobModel = deps.InferenceJob || InferenceJob
  const escrowSettler = deps.escrowSettler || createEscrowSettler()
  const fetchImpl = deps.fetchImpl || globalThis.fetch
  const telegramWebhookUrl = deps.telegramWebhookUrl ?? process.env.TELEGRAM_BOT_WEBHOOK_URL ?? ''
  const telegramWebhookSecret = deps.telegramWebhookSecret ?? process.env.TELEGRAM_WEBHOOK_SECRET ?? ''
  const requireOnchainEscrow =
    (deps.requireOnchainEscrow ?? process.env.REQUIRE_ONCHAIN_ESCROW) === 'true'
  const minLockNano = deps.minLockNano ?? 100_000_000n

  const metrics = createMetricsRegistry()
  const allowedOrigins = buildAllowedOrigins(deps.frontendUrl ?? process.env.FRONTEND_URL)

  const pendingQueue = []
  const activeJobs = new Map()
  const workers = new Map()
  const frontendClients = new Set()

  let releaseSuccesses = 0
  let releaseFailures = 0

  function refreshMetrics() {
    metrics.connectedNodes.set(workers.size)
    metrics.tasksInQueue.set(pendingQueue.length)
    const total = releaseSuccesses + releaseFailures
    metrics.escrowSuccessRate.set(total === 0 ? 1 : releaseSuccesses / total)
  }

  function broadcastEvent(eventName, requestId, extra = {}) {
    const frame = JSON.stringify({ event: eventName, requestId, ...extra })
    for (const client of frontendClients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(frame)
      }
    }
  }

  function sendJson(ws, payload) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload))
    }
  }

  async function waitForEscrowIfRequired(requestId) {
    if (!requireOnchainEscrow || !escrowSettler.isConfigured) return true
    for (let attempt = 0; attempt < 15; attempt++) {
      try {
        const locked = await escrowSettler.getLockedAmount(requestId)
        if (locked >= minLockNano) return true
      } catch (error) {
        console.error(`[escrow] reading lock for ${requestId}:`, error.message)
      }
      await new Promise((resolve) => setTimeout(resolve, 1_500))
    }
    return false
  }

  async function persistJobUpdate(requestId, fields) {
    try {
      await JobModel.updateOne({ requestId }, { $set: fields })
    } catch (error) {
      console.error(`[job] updating ${requestId}:`, error.message)
    }
  }

  async function persistWorkerUpdate(address, update) {
    try {
      return await NodeRepModel.findOneAndUpdate({ address }, update, {
        upsert: true,
        returnDocument: 'after',
      }).lean()
    } catch (error) {
      console.error(`[worker] updating ${address}:`, error.message)
      return null
    }
  }

  function pickWorkerForJob(minVram) {
    const eligible = Array.from(workers.values()).filter(
      (worker) => worker.status === 'idle' && worker.vramGb >= minVram,
    )
    if (eligible.length === 0) return null
    eligible.sort((a, b) => b.reputationScore - a.reputationScore)
    return eligible[0]
  }

  async function dispatchAvailableJobs() {
    for (let index = 0; index < pendingQueue.length; ) {
      const job = pendingQueue[index]
      if (!job.escrowConfirmed) {
        index += 1
        continue
      }

      const worker = pickWorkerForJob(job.minVram)
      if (!worker) {
        index += 1
        continue
      }

      pendingQueue.splice(index, 1)
      refreshMetrics()

      worker.status = 'busy'
      worker.activeRequestId = job.requestId
      job.workerAddress = worker.address
      job.dispatchedAt = Date.now()
      activeJobs.set(job.requestId, job)

      await persistWorkerUpdate(worker.address, {
        $set: { status: 'busy', lastSeen: new Date() },
      })
      await persistJobUpdate(job.requestId, {
        status: 'dispatched',
        workerAddress: worker.address,
      })

      sendJson(worker.ws, {
        type: 'task_assign',
        requestId: job.requestId,
        prompt: job.prompt,
        model: job.model,
        minVram: job.minVram,
      })
      broadcastEvent('task_dispatched', job.requestId, {
        workerAddress: worker.address,
      })
    }
  }

  async function confirmAndDispatch(job) {
    const confirmed = await waitForEscrowIfRequired(job.requestId)
    if (!confirmed) {
      const queueIdx = pendingQueue.findIndex((item) => item.requestId === job.requestId)
      if (queueIdx !== -1) pendingQueue.splice(queueIdx, 1)
      refreshMetrics()
      await persistJobUpdate(job.requestId, { status: 'failed' })
      return
    }

    job.escrowConfirmed = true
    await persistJobUpdate(job.requestId, { status: 'escrow_locked' })
    broadcastEvent('escrow_locked', job.requestId)
    await dispatchAvailableJobs()
  }

  async function handleWorkerProof(worker, msg) {
    const requestId = typeof msg.requestId === 'string' ? msg.requestId.toLowerCase() : ''
    const job = activeJobs.get(requestId)
    if (!job || worker.activeRequestId !== requestId) {
      sendJson(worker.ws, { type: 'error', error: 'Unknown or unassigned requestId' })
      return
    }

    activeJobs.delete(requestId)
    worker.activeRequestId = null
    worker.status = 'idle'

    const verification = verifySubmittedProof(msg)

    if (verification.ok) {
      const settlementMs = Math.max(1, Date.now() - job.dispatchedAt)
      try {
        await escrowSettler.releasePayment(requestId, worker.address, job.surge)
        releaseSuccesses += 1
      } catch (error) {
        releaseFailures += 1
        console.error(`[escrow] release failed for ${requestId}:`, error.message)
      }

      worker.reputationScore = clampReputation(worker.reputationScore + REPUTATION_REWARD)
      await persistWorkerUpdate(worker.address, {
        $inc: { validProofs: 1 },
        $set: {
          reputationScore: worker.reputationScore,
          status: 'idle',
          lastSeen: new Date(),
        },
      })
      await persistJobUpdate(requestId, {
        status: 'completed',
        workerAddress: worker.address,
        proofHash: verification.proofHash,
        result: verification.result,
        settlementMs,
      })
      refreshMetrics()

      broadcastEvent('task_completed', requestId, {
        result: verification.result,
        workerAddress: worker.address,
        proofHash: verification.proofHash,
        settlementMs,
      })

      if (job.telegramId !== null) {
        await notifyTelegramWebhook({
          webhookUrl: telegramWebhookUrl,
          webhookSecret: telegramWebhookSecret,
          fetchImpl,
          payload: {
            requestId,
            telegramId: job.telegramId,
            result: verification.result,
            proofHash: verification.proofHash,
          },
        })
      }
    } else {
      const reason = verification.reason || 'Proof verification failed'
      try {
        await escrowSettler.refundPayment(requestId)
      } catch (error) {
        console.error(`[escrow] refund failed for ${requestId}:`, error.message)
      }

      worker.reputationScore = clampReputation(worker.reputationScore - REPUTATION_PENALTY)
      await persistWorkerUpdate(worker.address, {
        $set: {
          reputationScore: worker.reputationScore,
          status: 'idle',
          lastSeen: new Date(),
        },
      })
      await persistJobUpdate(requestId, {
        status: 'slashed',
        workerAddress: worker.address,
      })
      refreshMetrics()

      broadcastEvent('task_slashed', requestId, {
        workerAddress: worker.address,
        reason,
      })
    }

    await dispatchAvailableJobs()
  }

  const app = express()
  app.disable('x-powered-by')
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.has(origin)) return callback(null, true)
        return callback(null, false)
      },
    }),
  )
  app.use(express.json({ limit: '1mb' }))

  app.get('/health', (_req, res) => {
    res.json({ ok: true })
  })

  app.get('/metrics', async (_req, res) => {
    refreshMetrics()
    res.set('Content-Type', metrics.register.contentType)
    res.send(await metrics.register.metrics())
  })

  app.get('/api/leaderboard', async (_req, res) => {
    const nodes = await NodeRepModel.find({})
      .sort({ reputationScore: -1, validProofs: -1 })
      .lean()
    res.json(nodes)
  })

  app.post('/inference', async (req, res) => {
    const parsed = validateInferencePayload(req.body)
    if (parsed.error) {
      res.status(400).json({ error: parsed.error })
      return
    }

    const input = parsed.value
    const alreadyPending =
      activeJobs.has(input.requestId) ||
      pendingQueue.some((item) => item.requestId === input.requestId)
    if (alreadyPending) {
      res.status(409).json({ error: 'Duplicate requestId' })
      return
    }

    try {
      await JobModel.create({ ...input, status: 'queued' })
    } catch (error) {
      if (error && error.code === 11000) {
        res.status(409).json({ error: 'Duplicate requestId' })
        return
      }
      throw error
    }

    const surge = pendingQueue.length > SURGE_QUEUE_THRESHOLD
    const job = {
      ...input,
      surge,
      escrowConfirmed: false,
      dispatchedAt: 0,
      workerAddress: null,
    }
    pendingQueue.push(job)
    refreshMetrics()

    res.status(202).json({
      ok: true,
      requestId: job.requestId,
      status: 'queued',
      surge,
    })

    setImmediate(() => {
      void confirmAndDispatch(job).catch((error) => {
        console.error(`[dispatch] failed for ${job.requestId}:`, error.message)
      })
    })
  })

  app.use((error, _req, res, _next) => {
    const status = typeof error?.status === 'number' && error.status < 500 ? error.status : 500
    if (status === 500) console.error('[backend]', error)
    res.status(status).json({ error: status === 500 ? 'Internal server error' : 'Invalid JSON body' })
  })

  const server = http.createServer(app)
  const wss = new WebSocketServer({ server })

  wss.on('connection', (ws, req) => {
    const nonce = randomBytes(32).toString('hex')
    const url = new URL(req.url || '/', 'http://localhost')
    const isWorkerHandshake = url.searchParams.get('role') === 'worker'

    let authenticatedWorker = null

    if (isWorkerHandshake) {
      sendJson(ws, { type: 'auth_challenge', nonce })
    } else {
      frontendClients.add(ws)
    }

    ws.on('message', async (raw) => {
      let msg
      try {
        msg = JSON.parse(raw.toString())
      } catch {
        return
      }
      if (typeof msg !== 'object' || msg === null) return

      if (!authenticatedWorker) {
        if (msg.type === 'worker_hello' || msg.type === 'register') {
          frontendClients.delete(ws)
          sendJson(ws, { type: 'auth_challenge', nonce })
          return
        }

        if (msg.type === 'worker_auth') {
          frontendClients.delete(ws)
          const verified = verifyWorkerAuth(nonce, msg)
          if (verified.error) {
            sendJson(ws, { type: 'auth_error', error: verified.error })
            ws.close(1008, verified.error)
            return
          }

          const { address, gpuModel, vramGb } = verified.worker
          const existing = workers.get(address)
          if (existing && existing.ws !== ws) {
            existing.ws.close(1000, 'Replaced by newer connection')
          }

          const doc = await persistWorkerUpdate(address, {
            $set: { gpuModel, vramGb, status: 'idle', lastSeen: new Date() },
            $setOnInsert: { validProofs: 0, reputationScore: DEFAULT_REPUTATION },
          })

          authenticatedWorker = {
            address,
            gpuModel,
            vramGb,
            reputationScore: doc?.reputationScore ?? DEFAULT_REPUTATION,
            status: 'idle',
            activeRequestId: null,
            ws,
          }
          workers.set(address, authenticatedWorker)
          refreshMetrics()

          sendJson(ws, {
            type: 'auth_ok',
            address,
            reputationScore: authenticatedWorker.reputationScore,
          })
          await dispatchAvailableJobs()
        }
        return
      }

      switch (msg.type) {
        case 'heartbeat':
          await persistWorkerUpdate(authenticatedWorker.address, {
            $set: { lastSeen: new Date() },
          })
          break
        case 'proof_generating':
        case 'task_progress': {
          const reqId = typeof msg.requestId === 'string' ? msg.requestId.toLowerCase() : ''
          if (reqId && authenticatedWorker.activeRequestId === reqId) {
            await persistJobUpdate(reqId, { status: 'proof_generating' })
            broadcastEvent('proof_generating', reqId, {
              workerAddress: authenticatedWorker.address,
            })
          }
          break
        }
        case 'task_result':
        case 'submit_proof':
          await handleWorkerProof(authenticatedWorker, msg)
          break
      }
    })

    ws.on('close', () => {
      frontendClients.delete(ws)
      if (!authenticatedWorker) return

      const current = workers.get(authenticatedWorker.address)
      if (current && current.ws === ws) {
        workers.delete(authenticatedWorker.address)
        void persistWorkerUpdate(authenticatedWorker.address, {
          $set: { status: 'offline', lastSeen: new Date() },
        })
      }

      if (authenticatedWorker.activeRequestId) {
        const orphaned = activeJobs.get(authenticatedWorker.activeRequestId)
        if (orphaned) {
          activeJobs.delete(orphaned.requestId)
          orphaned.workerAddress = null
          pendingQueue.unshift(orphaned)
          void persistJobUpdate(orphaned.requestId, {
            status: 'escrow_locked',
            workerAddress: null,
          })
        }
      }

      refreshMetrics()
      void dispatchAvailableJobs()
    })
  })

  return { app, server, wss, metrics }
}

async function startServer() {
  const port = Number(process.env.PORT || 5000)
  const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/toncompute'

  await mongoose.connect(mongoUri)
  await Promise.all([NodeReputation.init(), InferenceJob.init()])

  const { server, wss } = createMarketplaceServer()
  server.listen(port, () => {
    console.log(`[backend] listening on :${port}`)
  })

  const shutdown = async (signal) => {
    console.log(`[backend] ${signal} received, shutting down`)
    wss.close()
    await new Promise((resolve) => server.close(resolve))
    await mongoose.disconnect()
    process.exit(0)
  }

  process.once('SIGINT', () => void shutdown('SIGINT'))
  process.once('SIGTERM', () => void shutdown('SIGTERM'))
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error('[backend] fatal:', error instanceof Error ? error.message : error)
    process.exit(1)
  })
}

module.exports = {
  createMarketplaceServer,
  validateInferencePayload,
  verifySubmittedProof,
  verifyWorkerAuth,
}
