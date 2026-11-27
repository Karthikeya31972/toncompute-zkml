'use client'

import { beginCell, toNano } from '@ton/core'
import {
  TonConnectUIProvider,
  useTonAddress,
  useTonConnectUI,
  useTonWallet,
} from '@tonconnect/ui-react'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { toast } from 'sonner'
import {
  ESCROW_CONTRACT_ADDRESS,
  LOCK_PAYMENT_OPCODE,
  PROMPT_PRICE_TON,
  TONCONNECT_MANIFEST_URL,
} from '@/lib/config'
import { MOCK_WALLET_ADDRESS, WALLET_OPTIONS } from '@/lib/mock-data'

const SIMULATED_HANDSHAKE_MS = 900
const TX_TTL_SECONDS = 300

type DemoWallet = {
  address: string
  name: string
}

type WalletContextValue = {
  address: string | null
  walletName: string | null
  isLiveWallet: boolean
  isDemoWallet: boolean
  connectingId: string | null
  isModalOpen: boolean
  setModalOpen: (open: boolean) => void
  openModal: () => void
  connect: (walletId: string) => void
  connectTonConnect: () => Promise<void>
  disconnect: () => Promise<void>
  lockEscrow: (requestId: string) => Promise<void>
}

const WalletContext = createContext<WalletContextValue | null>(null)

function resolveManifestUrl(): string {
  if (TONCONNECT_MANIFEST_URL) return TONCONNECT_MANIFEST_URL
  if (typeof window !== 'undefined') {
    return `${window.location.origin}/tonconnect-manifest.json`
  }
  return 'http://127.0.0.1:5173/tonconnect-manifest.json'
}

function buildLockPaymentPayload(requestId: string): string {
  const uuidHex = requestId.replace(/-/g, '')
  if (!/^[0-9a-f]{32}$/i.test(uuidHex)) {
    throw new Error(`Invalid requestId UUID: ${requestId}`)
  }

  return beginCell()
    .storeUint(LOCK_PAYMENT_OPCODE, 32)
    .storeUint(BigInt(`0x${uuidHex}`), 128)
    .endCell()
    .toBoc()
    .toString('base64')
}

function WalletStateProvider({ children }: { children: ReactNode }) {
  const tonAddress = useTonAddress()
  const tonWallet = useTonWallet()
  const [tonConnectUI] = useTonConnectUI()

  const [demoWallet, setDemoWallet] = useState<DemoWallet | null>(null)
  const [connectingId, setConnectingId] = useState<string | null>(null)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const handshakeTimer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(handshakeTimer.current), [])

  const setModalOpen = useCallback((open: boolean) => {
    setIsModalOpen(open)
    if (!open) {
      window.clearTimeout(handshakeTimer.current)
      setConnectingId(null)
    }
  }, [])

  const openModal = useCallback(() => setIsModalOpen(true), [])

  const connect = useCallback((walletId: string) => {
    const wallet = WALLET_OPTIONS.find((option) => option.id === walletId)
    if (!wallet) return

    window.clearTimeout(handshakeTimer.current)
    setConnectingId(walletId)
    handshakeTimer.current = window.setTimeout(() => {
      setDemoWallet({ address: MOCK_WALLET_ADDRESS, name: wallet.name })
      setConnectingId(null)
      setIsModalOpen(false)
      toast.success(`${wallet.name} connected (Demo Wallet)`)
    }, SIMULATED_HANDSHAKE_MS)
  }, [])

  const connectTonConnect = useCallback(async () => {
    window.clearTimeout(handshakeTimer.current)
    setConnectingId(null)
    setDemoWallet(null)
    setIsModalOpen(false)
    try {
      await tonConnectUI.openModal()
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'Could not open TON Connect modal.',
      )
    }
  }, [tonConnectUI])

  const disconnect = useCallback(async () => {
    window.clearTimeout(handshakeTimer.current)
    setConnectingId(null)
    setDemoWallet(null)
    setIsModalOpen(false)
    if (tonAddress) {
      try {
        await tonConnectUI.disconnect()
      } catch {
        // Ignore disconnect errors if bridge session already closed.
      }
    }
    toast('Wallet disconnected')
  }, [tonAddress, tonConnectUI])

  const lockEscrow = useCallback(
    async (requestId: string) => {
      if (!tonAddress) {
        throw new Error('Connect a real TON wallet before locking escrow.')
      }
      if (!ESCROW_CONTRACT_ADDRESS) {
        throw new Error(
          'NEXT_PUBLIC_ESCROW_CONTRACT_ADDRESS is not configured for live escrow payments.',
        )
      }

      const payload = buildLockPaymentPayload(requestId)
      const amount = toNano(String(PROMPT_PRICE_TON)).toString()
      const validUntil = Math.floor(Date.now() / 1000) + TX_TTL_SECONDS

      await tonConnectUI.sendTransaction({
        validUntil,
        messages: [
          {
            address: ESCROW_CONTRACT_ADDRESS,
            amount,
            payload,
          },
        ],
      })
    },
    [tonAddress, tonConnectUI],
  )

  const isLiveWallet = Boolean(tonAddress)
  const isDemoWallet = !isLiveWallet && Boolean(demoWallet)
  const address = tonAddress || demoWallet?.address || null
  const walletName = isLiveWallet
    ? tonWallet?.device?.appName || 'TON Wallet'
    : demoWallet?.name || null

  const value = useMemo<WalletContextValue>(
    () => ({
      address,
      walletName,
      isLiveWallet,
      isDemoWallet,
      connectingId,
      isModalOpen,
      setModalOpen,
      openModal,
      connect,
      connectTonConnect,
      disconnect,
      lockEscrow,
    }),
    [
      address,
      walletName,
      isLiveWallet,
      isDemoWallet,
      connectingId,
      isModalOpen,
      setModalOpen,
      openModal,
      connect,
      connectTonConnect,
      disconnect,
      lockEscrow,
    ],
  )

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const manifestUrl = resolveManifestUrl()

  return (
    <TonConnectUIProvider manifestUrl={manifestUrl}>
      <WalletStateProvider>{children}</WalletStateProvider>
    </TonConnectUIProvider>
  )
}

export function useWallet(): WalletContextValue {
  const context = useContext(WalletContext)
  if (!context) {
    throw new Error('useWallet must be used within a WalletProvider')
  }
  return context
}
