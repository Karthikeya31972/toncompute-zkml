const trimTrailingSlash = (url: string) => url.replace(/\/+$/, '')

export const API_URL = trimTrailingSlash(
  process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:5000',
)

export const WS_URL = process.env.NEXT_PUBLIC_WS_URL || 'ws://127.0.0.1:5000'

export const ESCROW_CONTRACT_ADDRESS = (
  process.env.NEXT_PUBLIC_ESCROW_CONTRACT_ADDRESS || ''
).trim()

export const TONCONNECT_MANIFEST_URL = (
  process.env.NEXT_PUBLIC_TONCONNECT_MANIFEST_URL || ''
).trim()

export const TELEGRAM_BOT_URL =
  process.env.NEXT_PUBLIC_TELEGRAM_BOT_URL || 'https://t.me/'

export const WORKER_WIN_URL = (
  process.env.NEXT_PUBLIC_WORKER_WIN_URL || ''
).trim()

export const WORKER_LINUX_URL = (
  process.env.NEXT_PUBLIC_WORKER_LINUX_URL || ''
).trim()

export const METRICS_POLL_INTERVAL_MS = 10_000
export const METRICS_REQUEST_TIMEOUT_MS = 4_000
export const METRICS_HISTORY_SIZE = 24

export const SURGE_QUEUE_THRESHOLD = 100
export const BASE_FEE_PERCENT = 5
export const SURGE_FEE_PERCENT = 15

export const PROMPT_PRICE_TON = 0.5
/** Must match `message(0x53450001) LockPayment` in contracts/src/SurgeEscrow.tact. */
export const LOCK_PAYMENT_OPCODE = 0x53450001
