import { INFERENCE_PRICE_TON } from './escrow'
import { AIRDROP_POINTS_PER_INFERENCE } from './store'

/** Telegram caps a message at 4096 characters; leave room for the surrounding text. */
const MAX_RESULT_LENGTH = 3500

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const COMMANDS = [
  '/points — your $COMPUTE airdrop balance',
  '/reclaim — recover unsettled escrow after 24 hours',
  '/disconnect — unlink your current TON Connect session',
  '/help — how the bot works',
].join('\n')

export const welcome = (firstName: string | undefined) =>
  [
    `<b>Welcome to TONCompute${firstName ? `, ${escapeHtml(firstName)}` : ''}.</b>`,
    '',
    `Send me any prompt. I lock ${INFERENCE_PRICE_TON} TON in the SurgeEscrow contract, a GPU node runs the model, and you get the answer together with the zk-proof that it was computed honestly.`,
    '',
    `Every verified inference earns <b>${AIRDROP_POINTS_PER_INFERENCE} $COMPUTE</b> airdrop points.`,
    '',
    COMMANDS,
  ].join('\n')

export const help = [
  '<b>How it works</b>',
  '',
  '1. Send a prompt as a normal message.',
  `2. Tap the button to approve the ${INFERENCE_PRICE_TON} TON escrow payment in your wallet.`,
  '3. Once the payment is on-chain, a node runs the model and proves the result.',
  `4. I reply with the output and its proof hash, and credit ${AIRDROP_POINTS_PER_INFERENCE} $COMPUTE points.`,
  '',
  'The node is only paid after its proof verifies. If a request is never settled, run /reclaim after 24 hours to recover your escrow from the contract.',
  '',
  COMMANDS,
].join('\n')

export const points = (airdropPoints: number, walletAddress: string | null) =>
  [
    `<b>${airdropPoints} $COMPUTE</b> airdrop points`,
    walletAddress
      ? `Wallet: <code>${escapeHtml(walletAddress)}</code>`
      : 'No wallet connected yet — it is linked when you pay for your first prompt.',
  ].join('\n')

export const unknownCommand = `I don't know that command.\n\n${COMMANDS}`

export const tooManyUnpaid = (limit: number) =>
  `You already have ${limit} prompts waiting for payment. Approve one in your wallet, or wait a few minutes for them to expire.`

export const paymentPrompt = (requestId: string, walletConnected: boolean) =>
  [
    `<b>Lock ${INFERENCE_PRICE_TON} TON to run this prompt</b>`,
    '',
    walletConnected
      ? 'I sent the payment request to your connected wallet. Open it to approve.'
      : 'Tap the button to connect your wallet and approve the escrow payment.',
    '',
    `Request <code>${requestId}</code>`,
    'The request is valid for 5 minutes.',
  ].join('\n')

export const confirmInWallet = `Wallet connected. Now approve the ${INFERENCE_PRICE_TON} TON escrow payment in your wallet.`

export const paymentConfirmed = (requestId: string) =>
  `Payment locked in escrow. Running your prompt…\nRequest <code>${requestId}</code>`

export const paymentExpired = (requestId: string) =>
  `No payment was detected for request <code>${requestId}</code>, so it expired. Send the prompt again to retry.`

export const paymentDeclined = (requestId: string) =>
  `The payment for request <code>${requestId}</code> was declined in the wallet. Send the prompt again whenever you are ready.`

export const wrongNetwork = (network: string) =>
  `That wallet is on a different network. Switch it to TON ${network} and send the prompt again.`

export const connectionFailed = 'The wallet connection did not go through. Send the prompt again to get a new link.'

export const paymentLinkFailed = 'I could not prepare the payment request. Please try again in a moment.'

export const dispatchFailed = (requestId: string) =>
  [
    'The compute network did not accept your request.',
    '',
    `Your ${INFERENCE_PRICE_TON} TON is still locked in escrow under request <code>${requestId}</code>. If it is not settled, you can reclaim it from the contract after 24 hours.`,
  ].join('\n')

export const walletDisconnected = (hadSession: boolean) =>
  hadSession
    ? 'Wallet session cleared. Your next prompt will generate a fresh TON Connect link so you can connect any wallet.'
    : 'No active TON Connect session was stored. Send a prompt whenever you want to link a wallet.'

export const noReclaimableRequests =
  'You have no expired or failed requests eligible for an escrow reclaim.'

export const reclaimTooEarly = (requestId: string, remaining: string) =>
  [
    `Escrow for request <code>${requestId}</code> cannot be reclaimed yet.`,
    '',
    `SurgeEscrow enforces a 24-hour lock window before payers can reclaim. Try /reclaim again in <b>${escapeHtml(remaining)}</b>.`,
  ].join('\n')

export const reclaimPrompt = (requestId: string, walletConnected: boolean) =>
  [
    '<b>Reclaim expired escrow</b>',
    '',
    walletConnected
      ? 'I sent the ReclaimExpired transaction to your connected wallet. Open it to approve.'
      : 'Tap the button below to approve the ReclaimExpired transaction in your wallet.',
    '',
    `Request <code>${requestId}</code>`,
  ].join('\n')

export function completed(result: string, proofHash: string, airdropPoints: number): string {
  const output =
    result.length > MAX_RESULT_LENGTH ? `${result.slice(0, MAX_RESULT_LENGTH)}…` : result
  return [
    '<b>Verified result</b>',
    '',
    escapeHtml(output),
    '',
    '<b>zk-proof hash</b>',
    `<code>${escapeHtml(proofHash)}</code>`,
    '',
    `+${AIRDROP_POINTS_PER_INFERENCE} $COMPUTE · balance ${airdropPoints}`,
  ].join('\n')
}
