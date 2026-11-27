import { InferenceRequest, TelegramUser, type RequestStatus } from './models'

export const AIRDROP_POINTS_PER_INFERENCE = 10

export type PendingRequest = {
  requestId: string
  telegramId: number
  chatId: number
  prompt: string
  paymentDeadline: Date
  dispatchAttempts: number
}

export type ReclaimCandidate = {
  requestId: string
  status: RequestStatus
  createdAt: Date
}

export type CompletionResult =
  | { status: 'completed'; chatId: number; airdropPoints: number }
  | { status: 'duplicate' }
  | { status: 'unknown' }

const PENDING_FIELDS = 'requestId telegramId chatId prompt paymentDeadline dispatchAttempts'

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: number }).code === 11000
}

export async function ensureUser(telegramId: number) {
  try {
    return await TelegramUser.findOneAndUpdate(
      { telegramId },
      { $setOnInsert: { telegramId } },
      { upsert: true, returnDocument: 'after' },
    ).lean()
  } catch (error) {
    // Two updates from the same new user can race on the unique index.
    if (!isDuplicateKeyError(error)) throw error
    return TelegramUser.findOne({ telegramId }).lean()
  }
}

export async function setWalletAddress(telegramId: number, walletAddress: string | null) {
  await TelegramUser.updateOne({ telegramId }, { $set: { walletAddress } }, { upsert: true })
}

export function listReclaimCandidates(telegramId: number): Promise<ReclaimCandidate[]> {
  return InferenceRequest.find({
    telegramId,
    status: { $in: ['failed', 'expired', 'paid', 'dispatched'] },
  })
    .sort({ createdAt: 1 })
    .select('requestId status createdAt')
    .lean<ReclaimCandidate[]>()
}

export async function createRequest(request: {
  requestId: string
  telegramId: number
  chatId: number
  prompt: string
  paymentDeadline: Date
}) {
  await InferenceRequest.create(request)
}

export function countAwaitingPayment(telegramId: number): Promise<number> {
  return InferenceRequest.countDocuments({ telegramId, status: 'awaiting_payment' })
}

export function listAwaitingPayment(): Promise<PendingRequest[]> {
  return InferenceRequest.find({ status: 'awaiting_payment' })
    .sort({ createdAt: 1 })
    .select(PENDING_FIELDS)
    .lean<PendingRequest[]>()
}

export function listDispatchable(now: Date): Promise<PendingRequest[]> {
  return InferenceRequest.find({ status: 'paid', nextDispatchAt: { $lte: now } })
    .sort({ createdAt: 1 })
    .select(PENDING_FIELDS)
    .lean<PendingRequest[]>()
}

/** Moves a request between states only if it is still in `from`; returns whether it moved. */
export async function transition(
  requestId: string,
  from: RequestStatus,
  to: RequestStatus,
): Promise<boolean> {
  const { modifiedCount } = await InferenceRequest.updateOne(
    { requestId, status: from },
    { $set: { status: to } },
  )
  return modifiedCount === 1
}

export async function scheduleDispatchRetry(requestId: string, nextDispatchAt: Date) {
  await InferenceRequest.updateOne(
    { requestId, status: 'paid' },
    { $inc: { dispatchAttempts: 1 }, $set: { nextDispatchAt } },
  )
}

/**
 * Marks a paid request completed and credits the airdrop exactly once.
 * `failed` is accepted because a dispatch that timed out on our side may still
 * have been picked up by the backend.
 */
export async function completeRequest(
  requestId: string,
  telegramId: number,
  proofHash: string,
): Promise<CompletionResult> {
  const request = await InferenceRequest.findOneAndUpdate(
    { requestId, telegramId, status: { $in: ['paid', 'dispatched', 'failed'] } },
    { $set: { status: 'completed', proofHash, completedAt: new Date() } },
    { returnDocument: 'after' },
  ).lean()

  if (!request) {
    const alreadyCompleted = await InferenceRequest.exists({
      requestId,
      telegramId,
      status: 'completed',
    })
    return alreadyCompleted ? { status: 'duplicate' } : { status: 'unknown' }
  }

  const user = await TelegramUser.findOneAndUpdate(
    { telegramId },
    { $inc: { airdropPoints: AIRDROP_POINTS_PER_INFERENCE } },
    { upsert: true, returnDocument: 'after' },
  ).lean()

  return {
    status: 'completed',
    chatId: request.chatId,
    airdropPoints: user?.airdropPoints ?? AIRDROP_POINTS_PER_INFERENCE,
  }
}
