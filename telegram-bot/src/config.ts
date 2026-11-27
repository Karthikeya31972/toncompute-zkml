import path from 'node:path'
import dotenv from 'dotenv'
import { Address } from '@ton/core'

export type Network = 'mainnet' | 'testnet'

export type Config = {
  botToken: string
  mongoUri: string
  network: Network
  escrowAddress: Address
  toncenterEndpoint: string
  toncenterApiKey: string | undefined
  manifestUrl: string
  walletUniversalLink: string
  walletBridgeUrl: string
  backendUrl: string
  webhookPort: number
  webhookSecret: string | undefined
}

const TONCENTER_ENDPOINTS: Record<Network, string> = {
  mainnet: 'https://toncenter.com/api/v2/jsonRPC',
  testnet: 'https://testnet.toncenter.com/api/v2/jsonRPC',
}

function optionalEnv(name: string): string | undefined {
  return process.env[name]?.trim() || undefined
}

function requireEnv(name: string): string {
  const value = optionalEnv(name)
  if (!value) throw new Error(`Missing required environment variable ${name}`)
  return value
}

function readNetwork(): Network {
  const value = requireEnv('TON_NETWORK').toLowerCase()
  if (value !== 'mainnet' && value !== 'testnet') {
    throw new Error(`TON_NETWORK must be "testnet" or "mainnet", received "${value}"`)
  }
  return value
}

function readEscrowAddress(): Address {
  const raw = requireEnv('ESCROW_CONTRACT_ADDRESS')
  try {
    return Address.parse(raw)
  } catch {
    throw new Error('ESCROW_CONTRACT_ADDRESS is not a valid TON address')
  }
}

function readPort(name: string, fallback: number): number {
  const raw = optionalEnv(name)
  if (!raw) return fallback
  const port = Number(raw)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${name} must be a port number, received "${raw}"`)
  }
  return port
}

export function loadConfig(): Config {
  dotenv.config({
    path: [path.resolve(__dirname, '../.env'), path.resolve(__dirname, '../../.env')],
    quiet: true,
  })

  const network = readNetwork()
  const manifestUrl =
    optionalEnv('TONCONNECT_MANIFEST_URL') ?? optionalEnv('NEXT_PUBLIC_TONCONNECT_MANIFEST_URL')
  if (!manifestUrl) {
    throw new Error(
      'Missing TONCONNECT_MANIFEST_URL (or NEXT_PUBLIC_TONCONNECT_MANIFEST_URL): wallets fetch it to show who is asking',
    )
  }

  return {
    botToken: requireEnv('TELEGRAM_BOT_TOKEN'),
    mongoUri: requireEnv('MONGODB_URI'),
    network,
    escrowAddress: readEscrowAddress(),
    toncenterEndpoint: TONCENTER_ENDPOINTS[network],
    toncenterApiKey: optionalEnv('TONCENTER_API_KEY'),
    manifestUrl,
    walletUniversalLink:
      optionalEnv('TONCONNECT_WALLET_UNIVERSAL_LINK') ?? 'https://app.tonkeeper.com/ton-connect',
    walletBridgeUrl:
      optionalEnv('TONCONNECT_WALLET_BRIDGE_URL') ?? 'https://bridge.tonkeeper.com/bridge',
    backendUrl: (optionalEnv('BACKEND_URL') ?? 'http://backend:5000').replace(/\/+$/, ''),
    webhookPort: readPort('WEBHOOK_PORT', 4000),
    webhookSecret: optionalEnv('TELEGRAM_WEBHOOK_SECRET'),
  }
}
