export type InferenceModel = {
  /** Sent to the backend as `model` in POST /inference. */
  id: string
  label: string
  minVram: number
}

export const MODELS: InferenceModel[] = [
  { id: 'llama3:8b', label: 'Llama 3 8B — 8GB VRAM', minVram: 8 },
  {
    id: 'tiny_sequential.onnx',
    label: 'tiny_sequential.onnx — zkML Test',
    minVram: 2,
  },
]

export const DEFAULT_PROMPT =
  'Explain in two sentences how a zk-SNARK lets a GPU node prove it ran this exact model without revealing its weights.'

export type WalletOption = {
  id: string
  name: string
  description: string
}

export const WALLET_OPTIONS: WalletOption[] = [
  {
    id: 'tonkeeper',
    name: 'Tonkeeper',
    description: 'Non-custodial wallet for TON',
  },
  {
    id: 'telegram-wallet',
    name: 'Telegram Wallet',
    description: 'Wallet built into Telegram',
  },
]

export const MOCK_WALLET_ADDRESS =
  'UQD4nXq7Lm2KpV9sTbR1wZcJ6hY3uGfA8oEe5WiNtKyB0xMd'
export const MOCK_WALLET_BALANCE_TON = 24.8

export const MOCK_METRICS = {
  connectedNodes: 128,
  tasksInQueue: 42,
  tasksInQueueSurge: 137,
  escrowSuccessRatePct: 99.4,
}

export type VolumePoint = {
  label: string
  volume: number
  queue: number
}

export const MOCK_VOLUME_SERIES: VolumePoint[] = [
  { label: '00:00', volume: 212, queue: 18 },
  { label: '01:00', volume: 184, queue: 14 },
  { label: '02:00', volume: 156, queue: 11 },
  { label: '03:00', volume: 139, queue: 9 },
  { label: '04:00', volume: 148, queue: 10 },
  { label: '05:00', volume: 173, queue: 13 },
  { label: '06:00', volume: 226, queue: 19 },
  { label: '07:00', volume: 298, queue: 27 },
  { label: '08:00', volume: 371, queue: 38 },
  { label: '09:00', volume: 446, queue: 52 },
  { label: '10:00', volume: 512, queue: 71 },
  { label: '11:00', volume: 568, queue: 94 },
  { label: '12:00', volume: 604, queue: 118 },
  { label: '13:00', volume: 587, queue: 109 },
  { label: '14:00', volume: 541, queue: 86 },
  { label: '15:00', volume: 498, queue: 67 },
  { label: '16:00', volume: 476, queue: 58 },
  { label: '17:00', volume: 503, queue: 64 },
  { label: '18:00', volume: 549, queue: 81 },
  { label: '19:00', volume: 592, queue: 103 },
  { label: '20:00', volume: 561, queue: 88 },
  { label: '21:00', volume: 467, queue: 61 },
  { label: '22:00', volume: 352, queue: 42 },
  { label: '23:00', volume: 268, queue: 26 },
]

export type NodeStatus = 'Idle' | 'Busy' | 'Offline'

export type LeaderboardNode = {
  rank: number
  address: string
  gpu: string
  vram: string
  validProofs: number
  reputation: number
  status: NodeStatus
}

export const LEADERBOARD: LeaderboardNode[] = [
  {
    rank: 1,
    address: 'UQBvW8Z5huBkMJYdnfAEM5JqTNkuWX3diqYENkWsIL0XggGG',
    gpu: 'NVIDIA A100',
    vram: '80 GB',
    validProofs: 18_442,
    reputation: 100,
    status: 'Busy',
  },
  {
    rank: 2,
    address: 'UQDrLq0aK3x9n1T7mVbYc2PzHs8WfJ4eRgU6tQoXkZyA5dNv',
    gpu: 'RTX 4090',
    vram: '24 GB',
    validProofs: 15_907,
    reputation: 98,
    status: 'Idle',
  },
  {
    rank: 3,
    address: 'UQCk7Pz2mXw4bN9vR1sJtYh6LqE3oD8uGfA0cWiZx5KnTyBe',
    gpu: 'RTX 4090',
    vram: '24 GB',
    validProofs: 14_216,
    reputation: 95,
    status: 'Busy',
  },
  {
    rank: 4,
    address: 'UQAf3Tn8Yc1LwQ6zKpM0xVbR5sJ2uHdE9oGi7WtNyXaC4kPm',
    gpu: 'NVIDIA A100',
    vram: '80 GB',
    validProofs: 11_873,
    reputation: 91,
    status: 'Idle',
  },
  {
    rank: 5,
    address: 'UQBz5Hk1Vd7MnX3qPwT9cYbL2sR8uJfA6oEg0WiNtZyK4xCv',
    gpu: 'RTX 3090',
    vram: '24 GB',
    validProofs: 9_354,
    reputation: 84,
    status: 'Busy',
  },
  {
    rank: 6,
    address: 'UQDm9Rw4Tb2JxN6yKcP0vZsL7hQ3uGdA8oFe1WiYtXnB5kMz',
    gpu: 'RTX 3090',
    vram: '24 GB',
    validProofs: 7_128,
    reputation: 76,
    status: 'Idle',
  },
  {
    rank: 7,
    address: 'UQCe2Lp7Xk5NwT1zMbR9vYcJ4sH6uQdA3oGf8WiZtKyB0xNm',
    gpu: 'RTX 4090',
    vram: '24 GB',
    validProofs: 5_642,
    reputation: 62,
    status: 'Idle',
  },
  {
    rank: 8,
    address: 'UQAh6Ys3Wn9KxP2vLcT5bZrM8jQ1uFdE4oGa7WiNtXyC0kRp',
    gpu: 'RTX 3090',
    vram: '24 GB',
    validProofs: 2_310,
    reputation: 41,
    status: 'Busy',
  },
]

export type GpuOption = {
  id: string
  name: string
  vram: string
  /** Illustrative average price of the tasks this GPU class can serve. */
  avgTaskPriceTon: number
}

export const GPU_OPTIONS: GpuOption[] = [
  { id: 'rtx-4090', name: 'RTX 4090', vram: '24 GB', avgTaskPriceTon: 0.5 },
  { id: 'rtx-3090', name: 'RTX 3090', vram: '24 GB', avgTaskPriceTon: 0.35 },
  { id: 'a100-80', name: 'A100 80GB', vram: '80 GB', avgTaskPriceTon: 0.9 },
]

/** Illustrative conversion rate used only by the earnings calculator. */
export const TON_INR_RATE = 250
export const NODE_COLLATERAL_TON = 10
