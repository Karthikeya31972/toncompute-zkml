import request from 'supertest'
import type { CompletionResult } from '../src/store'
import { createWebhookApp, WEBHOOK_SECRET_HEADER } from '../src/webhook'

const REQUEST_ID = '9b2f4c1e-7a6d-4b3c-8e5f-0a1b2c3d4e5f'
const TELEGRAM_ID = 123456789
const PAYLOAD = {
  requestId: REQUEST_ID,
  telegramId: TELEGRAM_ID,
  result: 'forty-two',
  proofHash: '0xabc123',
}

function setup(completion: CompletionResult, secret?: string) {
  const completeRequest = jest.fn().mockResolvedValue(completion)
  const notifyCompleted = jest.fn().mockResolvedValue(undefined)
  const app = createWebhookApp({ completeRequest, notifyCompleted, secret })
  return { app, completeRequest, notifyCompleted }
}

describe('POST /webhook/completed', () => {
  it('credits the user and forwards the result and proof hash to their chat', async () => {
    const { app, completeRequest, notifyCompleted } = setup({
      status: 'completed',
      chatId: TELEGRAM_ID,
      airdropPoints: 30,
    })

    const response = await request(app).post('/webhook/completed').send(PAYLOAD)

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ ok: true, airdropPoints: 30 })
    expect(completeRequest).toHaveBeenCalledWith(REQUEST_ID, TELEGRAM_ID, '0xabc123')
    expect(notifyCompleted).toHaveBeenCalledWith(TELEGRAM_ID, 'forty-two', '0xabc123', 30)
  })

  it('accepts a numeric-string telegramId and renders tensor output as JSON', async () => {
    const { app, completeRequest, notifyCompleted } = setup({
      status: 'completed',
      chatId: TELEGRAM_ID,
      airdropPoints: 10,
    })

    const response = await request(app)
      .post('/webhook/completed')
      .send({ ...PAYLOAD, telegramId: String(TELEGRAM_ID), result: [0.12, -0.44] })

    expect(response.status).toBe(200)
    expect(completeRequest).toHaveBeenCalledWith(REQUEST_ID, TELEGRAM_ID, '0xabc123')
    expect(notifyCompleted).toHaveBeenCalledWith(TELEGRAM_ID, '[0.12,-0.44]', '0xabc123', 10)
  })

  it('does not message or credit again when the backend retries a delivery', async () => {
    const { app, notifyCompleted } = setup({ status: 'duplicate' })

    const response = await request(app).post('/webhook/completed').send(PAYLOAD)

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ ok: true, duplicate: true })
    expect(notifyCompleted).not.toHaveBeenCalled()
  })

  it('returns 404 for a request that was never paid through the bot', async () => {
    const { app, notifyCompleted } = setup({ status: 'unknown' })

    const response = await request(app).post('/webhook/completed').send(PAYLOAD)

    expect(response.status).toBe(404)
    expect(notifyCompleted).not.toHaveBeenCalled()
  })

  it.each([
    ['a non-UUID requestId', { ...PAYLOAD, requestId: 'nope' }],
    ['a non-numeric telegramId', { ...PAYLOAD, telegramId: 'abc' }],
    ['a missing result', { ...PAYLOAD, result: undefined }],
    ['an empty proofHash', { ...PAYLOAD, proofHash: ' ' }],
  ])('rejects %s without touching the store', async (_label, body) => {
    const { app, completeRequest } = setup({ status: 'unknown' })

    const response = await request(app).post('/webhook/completed').send(body)

    expect(response.status).toBe(400)
    expect(completeRequest).not.toHaveBeenCalled()
  })

  it('rejects malformed JSON with 400', async () => {
    const { app } = setup({ status: 'unknown' })

    const response = await request(app)
      .post('/webhook/completed')
      .set('Content-Type', 'application/json')
      .send('{"requestId":')

    expect(response.status).toBe(400)
  })

  it('requires the shared secret when one is configured', async () => {
    const { app, completeRequest } = setup(
      { status: 'completed', chatId: TELEGRAM_ID, airdropPoints: 10 },
      's3cret',
    )

    const missing = await request(app).post('/webhook/completed').send(PAYLOAD)
    const wrong = await request(app)
      .post('/webhook/completed')
      .set(WEBHOOK_SECRET_HEADER, 'guess')
      .send(PAYLOAD)
    expect(missing.status).toBe(401)
    expect(wrong.status).toBe(401)
    expect(completeRequest).not.toHaveBeenCalled()

    const correct = await request(app)
      .post('/webhook/completed')
      .set(WEBHOOK_SECRET_HEADER, 's3cret')
      .send(PAYLOAD)
    expect(correct.status).toBe(200)
  })

  it('refuses to start in production without TELEGRAM_WEBHOOK_SECRET', () => {
    const previousEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    try {
      expect(() =>
        createWebhookApp({
          completeRequest: jest.fn(),
          notifyCompleted: jest.fn(),
        }),
      ).toThrow('TELEGRAM_WEBHOOK_SECRET')
      expect(() =>
        createWebhookApp({
          completeRequest: jest.fn(),
          notifyCompleted: jest.fn(),
          secret: '   ',
        }),
      ).toThrow('TELEGRAM_WEBHOOK_SECRET')
      expect(() =>
        createWebhookApp({
          completeRequest: jest.fn(),
          notifyCompleted: jest.fn(),
          secret: 'prod-secret',
        }),
      ).not.toThrow()
    } finally {
      process.env.NODE_ENV = previousEnv
    }
  })
})

describe('GET /health', () => {
  it('reports ok', async () => {
    const { app } = setup({ status: 'unknown' })
    const response = await request(app).get('/health')
    expect(response.body).toEqual({ ok: true })
  })
})
