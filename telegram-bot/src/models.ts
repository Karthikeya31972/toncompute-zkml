import { model, Schema, type InferSchemaType } from 'mongoose'

export const REQUEST_STATUSES = [
  'awaiting_payment',
  'paid',
  'dispatched',
  'completed',
  'expired',
  'cancelled',
  'failed',
] as const

export type RequestStatus = (typeof REQUEST_STATUSES)[number]

const telegramUserSchema = new Schema(
  {
    telegramId: { type: Number, required: true, unique: true },
    walletAddress: { type: String, default: null },
    airdropPoints: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
)

const inferenceRequestSchema = new Schema(
  {
    requestId: { type: String, required: true, unique: true },
    telegramId: { type: Number, required: true, index: true },
    chatId: { type: Number, required: true },
    prompt: { type: String, required: true },
    status: { type: String, enum: REQUEST_STATUSES, default: 'awaiting_payment', index: true },
    paymentDeadline: { type: Date, required: true },
    dispatchAttempts: { type: Number, default: 0 },
    nextDispatchAt: { type: Date, default: () => new Date(0) },
    proofHash: { type: String, default: null },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true },
)

/** One row per TON Connect storage key, so wallet sessions survive bot restarts. */
const tonConnectSessionSchema = new Schema({
  telegramId: { type: Number, required: true },
  key: { type: String, required: true },
  value: { type: String, required: true },
})
tonConnectSessionSchema.index({ telegramId: 1, key: 1 }, { unique: true })

export type TelegramUserDoc = InferSchemaType<typeof telegramUserSchema>
export type InferenceRequestDoc = InferSchemaType<typeof inferenceRequestSchema>

export const TelegramUser = model('TelegramUser', telegramUserSchema)
export const InferenceRequest = model('InferenceRequest', inferenceRequestSchema)
export const TonConnectSession = model('TonConnectSession', tonConnectSessionSchema)
