import path from 'node:path'
import dotenv from 'dotenv'
import { Address, fromNano, internal, SendMode, toNano, type MessageRelaxed } from '@ton/core'
import { mnemonicToPrivateKey, mnemonicValidate } from '@ton/crypto'
import { TonClient, WalletContractV4, WalletContractV5R1 } from '@ton/ton'
import { SurgeEscrow } from '../build/SurgeEscrow/SurgeEscrow_SurgeEscrow'

dotenv.config({
  path: [path.resolve(__dirname, '../.env'), path.resolve(__dirname, '../../.env')],
  quiet: true,
})

const BASE_FEE_PCT = 5n
const SURGE_FEE_PCT = 15n
const POLL_INTERVAL_MS = 3_000
const DEPLOY_TIMEOUT_MS = 120_000

const NETWORKS = {
  mainnet: {
    endpoint: 'https://toncenter.com/api/v2/jsonRPC',
    globalId: -239,
    explorer: 'https://tonviewer.com',
  },
  testnet: {
    endpoint: 'https://testnet.toncenter.com/api/v2/jsonRPC',
    globalId: -3,
    explorer: 'https://testnet.tonviewer.com',
  },
} as const

type Network = keyof typeof NETWORKS

function requireEnv(name: string): string {
  const value = process.env[name]?.trim()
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

function readAddress(name: string, network: Network): Address {
  const raw = requireEnv(name)
  try {
    if (!Address.isFriendly(raw)) return Address.parse(raw)
    const { address, isTestOnly } = Address.parseFriendly(raw)
    if (isTestOnly && network === 'mainnet') {
      throw new Error('it is a testnet-only address but TON_NETWORK is mainnet')
    }
    return address
  } catch (error) {
    throw new Error(`${name} is not a usable TON address: ${(error as Error).message}`)
  }
}

async function readDeployerCredentials(): Promise<{
  version: 'v4' | 'v5r1'
  publicKey: Buffer
  secretKey: Buffer
}> {
  const mnemonic = requireEnv('DEPLOYER_MNEMONIC').split(/\s+/)
  if (mnemonic.length !== 24 || !(await mnemonicValidate(mnemonic))) {
    throw new Error('DEPLOYER_MNEMONIC must be a valid 24-word TON mnemonic')
  }
  const version = (process.env.DEPLOYER_WALLET_VERSION ?? 'v4').trim().toLowerCase()
  if (version !== 'v4' && version !== 'v5r1') {
    throw new Error(`DEPLOYER_WALLET_VERSION must be "v4" or "v5r1", received "${version}"`)
  }
  const { publicKey, secretKey } = await mnemonicToPrivateKey(mnemonic)
  return { version, publicKey, secretKey }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** The public TonCenter endpoint rate-limits requests made without an API key. */
async function withRetry<T>(label: string, call: () => Promise<T>, attempts = 5): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await call()
    } catch (error) {
      if (attempt >= attempts) {
        throw new Error(`${label} failed after ${attempts} attempts: ${(error as Error).message}`)
      }
      await sleep(1_500 * attempt)
    }
  }
}

function openDeployer(
  client: TonClient,
  network: Network,
  creds: { version: 'v4' | 'v5r1'; publicKey: Buffer; secretKey: Buffer },
) {
  if (creds.version === 'v5r1') {
    const wallet = client.open(
      WalletContractV5R1.create({
        publicKey: creds.publicKey,
        walletId: {
          networkGlobalId: NETWORKS[network].globalId,
          context: { walletVersion: 'v5r1', workchain: 0, subwalletNumber: 0 },
        },
      }),
    )
    return {
      address: wallet.address,
      getBalance: () => wallet.getBalance(),
      getSeqno: () => wallet.getSeqno(),
      send: (seqno: number, messages: MessageRelaxed[]) =>
        wallet.sendTransfer({
          seqno,
          secretKey: creds.secretKey,
          messages,
          sendMode: SendMode.PAY_GAS_SEPARATELY,
        }),
    }
  }

  const wallet = client.open(WalletContractV4.create({ workchain: 0, publicKey: creds.publicKey }))
  return {
    address: wallet.address,
    getBalance: () => wallet.getBalance(),
    getSeqno: () => wallet.getSeqno(),
    send: (seqno: number, messages: MessageRelaxed[]) =>
      wallet.sendTransfer({
        seqno,
        secretKey: creds.secretKey,
        messages,
        sendMode: SendMode.PAY_GAS_SEPARATELY,
      }),
  }
}

async function main() {
  const checkOnly = process.argv.includes('--check')
  const network = readNetwork()
  const testOnly = network === 'testnet'
  const backend = readAddress('BACKEND_WALLET_ADDRESS', network)
  const treasury = readAddress('TREASURY_WALLET_ADDRESS', network)
  const deployerCreds = await readDeployerCredentials()
  const deployValue = toNano(process.env.ESCROW_DEPLOY_VALUE_TON?.trim() || '0.5')
  const apiKey = process.env.TONCENTER_API_KEY?.trim() || undefined

  if (checkOnly && !apiKey) {
    console.warn('[warn] TONCENTER_API_KEY is unset; public TonCenter endpoint rate-limits to 1 req/s.')
  }

  const client = new TonClient({
    endpoint: NETWORKS[network].endpoint,
    apiKey,
  })

  const escrow = client.open(
    await SurgeEscrow.fromInit(backend, treasury, BASE_FEE_PCT, SURGE_FEE_PCT),
  )
  const deployer = openDeployer(client, network, deployerCreds)
  const escrowAddress = escrow.address.toString({ testOnly })

  console.log(`Mode:             ${checkOnly ? 'preflight check (--check)' : 'live deploy'}`)
  console.log(`Network:          ${network}`)
  console.log(`TonCenter API:    ${apiKey ? 'API key configured' : 'keyless (rate-limited)'}`)
  console.log(`Deployer (${deployerCreds.version}):  ${deployer.address.toString({ testOnly, bounceable: false })}`)
  console.log(`Backend wallet:   ${backend.toString({ testOnly, bounceable: false })}`)
  console.log(`Treasury wallet:  ${treasury.toString({ testOnly, bounceable: false })}`)
  console.log(`Fees:             ${BASE_FEE_PCT}% base / ${SURGE_FEE_PCT}% surge`)
  console.log(`SurgeEscrow:      ${escrowAddress}`)

  const alreadyDeployed = await withRetry('Checking deployment state', () =>
    client.isContractDeployed(escrow.address),
  )

  if (checkOnly) {
    const balance = await withRetry('Reading deployer balance', deployer.getBalance)
    const required = deployValue + toNano('0.05')
    console.log(`Deployer balance: ${fromNano(balance)} TON (need >= ${fromNano(required)} TON)`)

    if (alreadyDeployed) {
      const config = await withRetry('Reading on-chain config', () => escrow.getConfig())
      const matches =
        config.backend.equals(backend) &&
        config.treasury.equals(treasury) &&
        config.baseFeePct === BASE_FEE_PCT &&
        config.surgeFeePct === SURGE_FEE_PCT
      if (!matches) {
        throw new Error('On-chain SurgeEscrow config does not match the requested configuration')
      }
      console.log('\nPreflight passed: SurgeEscrow is already deployed and verified.')
    } else {
      if (balance < required) {
        throw new Error(
          `Deployer balance is ${fromNano(balance)} TON; at least ${fromNano(required)} TON is needed`,
        )
      }
      console.log('\nPreflight passed: wallet funded and ready to deploy (no transaction broadcast).')
    }
    return
  }

  if (alreadyDeployed) {
    console.log('\nSurgeEscrow is already deployed with this configuration; nothing was sent.')
  } else {
    const balance = await withRetry('Reading deployer balance', deployer.getBalance)
    const required = deployValue + toNano('0.05')
    console.log(`Deployer balance: ${fromNano(balance)} TON`)
    if (balance < required) {
      throw new Error(
        `Deployer balance is ${fromNano(balance)} TON; at least ${fromNano(required)} TON is needed`,
      )
    }

    const seqno = await withRetry('Reading deployer seqno', deployer.getSeqno)
    console.log(`\nSending deployment with ${fromNano(deployValue)} TON of gas float...`)
    // Not retried: a second send could race the first and spend the float twice.
    await deployer.send(seqno, [
      internal({ to: escrow.address, value: deployValue, init: escrow.init, bounce: false }),
    ])

    const deadline = Date.now() + DEPLOY_TIMEOUT_MS
    let deployed = false
    while (!deployed && Date.now() < deadline) {
      await sleep(POLL_INTERVAL_MS)
      deployed = await client.isContractDeployed(escrow.address).catch(() => false)
    }
    if (!deployed) {
      throw new Error(
        `Deployment was sent but not confirmed within ${DEPLOY_TIMEOUT_MS / 1000}s. ` +
          `Check ${NETWORKS[network].explorer}/${escrowAddress} before running this script again.`,
      )
    }
  }

  const config = await withRetry('Reading on-chain config', () => escrow.getConfig())
  const matches =
    config.backend.equals(backend) &&
    config.treasury.equals(treasury) &&
    config.baseFeePct === BASE_FEE_PCT &&
    config.surgeFeePct === SURGE_FEE_PCT
  if (!matches) {
    throw new Error('On-chain SurgeEscrow config does not match the requested configuration')
  }

  console.log('\nSurgeEscrow is live and its on-chain config was verified.')
  console.log(`Explorer: ${NETWORKS[network].explorer}/${escrowAddress}`)
  console.log('\nPaste these into .env:')
  console.log(`ESCROW_CONTRACT_ADDRESS=${escrowAddress}`)
  console.log(`NEXT_PUBLIC_ESCROW_CONTRACT_ADDRESS=${escrowAddress}`)
}

main().catch((error) => {
  console.error(`\nDeployment failed: ${(error as Error).message}`)
  process.exit(1)
})
