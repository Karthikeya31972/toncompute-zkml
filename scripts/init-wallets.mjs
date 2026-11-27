#!/usr/bin/env node
/**
 * Generates three fresh 24-word TON wallets (deployer, backend, treasury) and a
 * 32-byte hex TELEGRAM_WEBHOOK_SECRET for local/Testnet bootstrap.
 *
 * Usage:
 *   node scripts/init-wallets.mjs [--network testnet|mainnet] [--version v5r1|v4] [--dry-run | --write-env]
 */

import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ENV_FILE = path.join(REPO_ROOT, '.env')
const ENV_EXAMPLE_FILE = path.join(REPO_ROOT, '.env.example')
const PLACEHOLDER_WEBHOOK_SECRET = 'change-me-to-a-long-random-secret'

function resolveTonPackages() {
  for (const pkgDir of ['contracts', 'backend', 'telegram-bot']) {
    const manifest = path.join(REPO_ROOT, pkgDir, 'package.json')
    if (!fs.existsSync(manifest)) continue
    const req = createRequire(manifest)
    try {
      return {
        crypto: req('@ton/crypto'),
        ton: req('@ton/ton'),
      }
    } catch {
      // Try next workspace package if dependencies are not installed here.
    }
  }
  throw new Error(
    'Could not resolve @ton/crypto and @ton/ton from contracts/node_modules or backend/node_modules. Run `npm ci` first.',
  )
}

function parseArgs(argv) {
  let network = 'testnet'
  let version = 'v5r1'
  let writeEnv = false
  let dryRun = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--network' && argv[i + 1]) {
      network = argv[++i].toLowerCase()
    } else if (arg === '--version' && argv[i + 1]) {
      version = argv[++i].toLowerCase()
    } else if (arg === '--write-env') {
      writeEnv = true
    } else if (arg === '--dry-run') {
      dryRun = true
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node scripts/init-wallets.mjs [--network testnet|mainnet] [--version v5r1|v4] [--dry-run | --write-env]',
      )
      process.exit(0)
    } else {
      throw new Error(`Unknown or incomplete flag: ${arg}`)
    }
  }

  if (network !== 'testnet' && network !== 'mainnet') {
    throw new Error(`--network must be "testnet" or "mainnet", received "${network}"`)
  }
  if (version !== 'v5r1' && version !== 'v4') {
    throw new Error(`--version must be "v5r1" or "v4", received "${version}"`)
  }
  if (writeEnv && dryRun) {
    throw new Error('Pass either --dry-run or --write-env, not both.')
  }

  return { network, version, writeEnv }
}

function redactMnemonic(words) {
  return `${words[0]} ${words[1]} ... ${words[22]} ${words[23]} (${words.length} words)`
}

function redactSecret(secret) {
  return `${secret.slice(0, 8)}...${secret.slice(-4)} (${secret.length} hex chars)`
}

async function generateWallet({ crypto, ton }, network, version) {
  const words = await crypto.mnemonicNew(24)
  const { publicKey } = await crypto.mnemonicToPrivateKey(words)
  const globalId = network === 'mainnet' ? -239 : -3

  const contract =
    version === 'v5r1'
      ? ton.WalletContractV5R1.create({
          publicKey,
          walletId: {
            networkGlobalId: globalId,
            context: { walletVersion: 'v5r1', workchain: 0, subwalletNumber: 0 },
          },
        })
      : ton.WalletContractV4.create({ workchain: 0, publicKey })

  const address = contract.address.toString({
    testOnly: network === 'testnet',
    bounceable: false,
  })

  return { words, mnemonic: words.join(' '), address }
}

function stripQuotes(value) {
  const trimmed = value.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function writeMissingEnvKeys(updates, { version }) {
  if (!fs.existsSync(ENV_FILE)) {
    if (!fs.existsSync(ENV_EXAMPLE_FILE)) {
      throw new Error('Cannot create .env because .env.example was not found.')
    }
    fs.copyFileSync(ENV_EXAMPLE_FILE, ENV_FILE)
  }

  const raw = fs.readFileSync(ENV_FILE, 'utf8')
  const lines = raw.split(/\r?\n/)
  const seen = new Set()
  const updatedKeys = []
  const skippedKeys = []
  const currentValues = {}

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue
    const eqIdx = line.indexOf('=')
    const key = line.slice(0, eqIdx).trim()
    currentValues[key] = stripQuotes(line.slice(eqIdx + 1))
  }

  const syncDeployerVersion =
    !currentValues.DEPLOYER_MNEMONIC &&
    (!currentValues.DEPLOYER_WALLET_VERSION || currentValues.DEPLOYER_WALLET_VERSION !== version)
  const syncBackendVersion =
    !currentValues.BACKEND_MNEMONIC &&
    (!currentValues.BACKEND_WALLET_VERSION || currentValues.BACKEND_WALLET_VERSION !== version)

  const effectiveUpdates = {
    ...updates,
    ...(syncDeployerVersion ? { DEPLOYER_WALLET_VERSION: version } : {}),
    ...(syncBackendVersion ? { BACKEND_WALLET_VERSION: version } : {}),
  }

  const nextLines = lines.map((line) => {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) {
      return line
    }
    const eqIdx = line.indexOf('=')
    const key = line.slice(0, eqIdx).trim()
    const current = currentValues[key] ?? ''
    seen.add(key)

    if (!(key in effectiveUpdates)) return line

    const isPlaceholder =
      key === 'TELEGRAM_WEBHOOK_SECRET' && current === PLACEHOLDER_WEBHOOK_SECRET
    const isSyncableVersion =
      (key === 'DEPLOYER_WALLET_VERSION' && syncDeployerVersion) ||
      (key === 'BACKEND_WALLET_VERSION' && syncBackendVersion)

    if (!current || isPlaceholder || isSyncableVersion) {
      updatedKeys.push(key)
      currentValues[key] = effectiveUpdates[key]
      return `${key}=${effectiveUpdates[key]}`
    }

    skippedKeys.push(key)
    return line
  })

  for (const [key, value] of Object.entries(effectiveUpdates)) {
    if (!seen.has(key)) {
      nextLines.push(`${key}=${value}`)
      updatedKeys.push(key)
      currentValues[key] = value
    }
  }

  const newline = raw.includes('\r\n') ? '\r\n' : '\n'
  fs.writeFileSync(ENV_FILE, nextLines.join(newline), 'utf8')

  return { updatedKeys, skippedKeys, currentValues }
}

async function main() {
  const { network, version, writeEnv } = parseArgs(process.argv.slice(2))
  const tonPkgs = resolveTonPackages()

  const [deployer, backend, treasury] = await Promise.all([
    generateWallet(tonPkgs, network, version),
    generateWallet(tonPkgs, network, version),
    generateWallet(tonPkgs, network, version),
  ])
  const webhookSecret = randomBytes(32).toString('hex')

  console.log(`TONCompute Wallet Bootstrap (${network}, ${version})\n`)
  console.log(`  deployer : ${deployer.address}`)
  console.log(`             mnemonic = ${redactMnemonic(deployer.words)}`)
  console.log(`  backend  : ${backend.address}`)
  console.log(`             mnemonic = ${redactMnemonic(backend.words)}`)
  console.log(`  treasury : ${treasury.address}`)
  console.log(`             mnemonic = ${redactMnemonic(treasury.words)}`)
  console.log(`  webhook  : TELEGRAM_WEBHOOK_SECRET = ${redactSecret(webhookSecret)}`)

  if (writeEnv) {
    const { updatedKeys, skippedKeys, currentValues } = writeMissingEnvKeys(
      {
        DEPLOYER_MNEMONIC: deployer.mnemonic,
        BACKEND_MNEMONIC: backend.mnemonic,
        BACKEND_WALLET_ADDRESS: backend.address,
        TREASURY_WALLET_ADDRESS: treasury.address,
        TELEGRAM_WEBHOOK_SECRET: webhookSecret,
      },
      { version },
    )

    console.log('\n[.env] Updated keys:', updatedKeys.length ? updatedKeys.join(', ') : '(none)')
    if (skippedKeys.length > 0) {
      console.log('[.env] Preserved existing non-blank keys:', skippedKeys.join(', '))
    }

    if (
      currentValues.DEPLOYER_WALLET_VERSION &&
      currentValues.DEPLOYER_WALLET_VERSION !== version
    ) {
      console.log(
        `[note] .env currently has DEPLOYER_WALLET_VERSION=${currentValues.DEPLOYER_WALLET_VERSION}; set DEPLOYER_WALLET_VERSION=${version} if using these generated ${version} wallets.`,
      )
    }
    if (
      currentValues.BACKEND_WALLET_VERSION &&
      currentValues.BACKEND_WALLET_VERSION !== version
    ) {
      console.log(
        `[note] .env currently has BACKEND_WALLET_VERSION=${currentValues.BACKEND_WALLET_VERSION}; set BACKEND_WALLET_VERSION=${version} if using these generated ${version} wallets.`,
      )
    }
    if (currentValues.TON_NETWORK && currentValues.TON_NETWORK !== network) {
      console.log(
        `[note] .env currently has TON_NETWORK=${currentValues.TON_NETWORK}; set TON_NETWORK=${network} to match these addresses.`,
      )
    }
  } else {
    console.log('\n[dry-run] No files written. Pass --write-env to populate blank keys in .env.')
  }

  console.log('\nNext steps:')
  if (network === 'testnet') {
    console.log(`  1. Fund deployer (${deployer.address}) with >= 0.6 TON and backend (${backend.address}) with >= 0.3 TON`)
    console.log('     via @testgiver_ton_bot on Telegram or the Chainstack TON Testnet Faucet.')
  } else {
    console.log(`  1. Fund deployer (${deployer.address}) and backend (${backend.address}) on TON Mainnet.`)
  }
  console.log('  2. Create a TONCENTER_API_KEY via @toncenter on Telegram and add it to .env.')
  console.log('  3. Run `cd contracts && npx tsx scripts/deployEscrow.ts --check` before deploying SurgeEscrow.')
}

main().catch((error) => {
  console.error(`[init-wallets] error: ${error instanceof Error ? error.message : error}`)
  process.exit(1)
})
