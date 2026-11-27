'use client'

import { ChevronRight, Gem, LogOut, QrCode, Send } from 'lucide-react'
import { useWallet } from '@/components/providers/wallet-provider'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Separator } from '@/components/ui/separator'
import { Spinner } from '@/components/ui/spinner'
import { formatTon } from '@/lib/format'
import { MOCK_WALLET_BALANCE_TON, WALLET_OPTIONS } from '@/lib/mock-data'

const WALLET_ICONS: Record<string, typeof Gem> = {
  tonkeeper: Gem,
  'telegram-wallet': Send,
}

function ConnectedWallet() {
  const {
    address,
    walletName,
    isDemoWallet,
    connectTonConnect,
    disconnect,
  } = useWallet()

  return (
    <>
      <DialogHeader>
        <DialogTitle>Wallet connected</DialogTitle>
        <DialogDescription>
          {isDemoWallet
            ? 'Using the Demo Wallet fallback — switch to TON Connect to sign real on-chain escrow locks.'
            : 'Escrow LockPayment transactions are signed directly from your TON wallet.'}
        </DialogDescription>
      </DialogHeader>

      <dl className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-3">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">Wallet</dt>
          <dd className="flex items-center gap-2">
            <Badge variant={isDemoWallet ? 'outline' : 'success'}>
              {walletName}
            </Badge>
            <Badge variant="secondary">
              {isDemoWallet ? 'Demo fallback' : 'TON Connect'}
            </Badge>
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">Balance</dt>
          <dd className="font-mono tabular-nums">
            {isDemoWallet
              ? `${formatTon(MOCK_WALLET_BALANCE_TON, 2)} TON`
              : 'Managed in wallet'}
          </dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-muted-foreground">Address</dt>
          <dd className="font-mono text-xs break-all">{address}</dd>
        </div>
      </dl>

      <DialogFooter className="gap-2 sm:justify-between">
        {isDemoWallet ? (
          <Button variant="outline" onClick={() => void connectTonConnect()}>
            <QrCode data-icon="inline-start" />
            Switch to TON Connect
          </Button>
        ) : (
          <span />
        )}
        <Button variant="destructive" onClick={() => void disconnect()}>
          <LogOut data-icon="inline-start" />
          Disconnect
        </Button>
      </DialogFooter>
    </>
  )
}

function WalletPicker() {
  const { connect, connectTonConnect, connectingId } = useWallet()

  return (
    <>
      <DialogHeader>
        <DialogTitle>Connect TON Wallet</DialogTitle>
        <DialogDescription>
          Connect via TON Connect for real 0.5 TON escrow transactions, or use a
          demo wallet fallback for local testing.
        </DialogDescription>
      </DialogHeader>

      <Button
        size="lg"
        className="w-full"
        disabled={connectingId !== null}
        onClick={() => void connectTonConnect()}
      >
        <QrCode data-icon="inline-start" />
        Connect with TON Connect
      </Button>

      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <Separator className="flex-1" />
        <span>or Demo Wallet fallback</span>
        <Separator className="flex-1" />
      </div>

      <ul className="flex flex-col gap-2">
        {WALLET_OPTIONS.map((wallet) => {
          const Icon = WALLET_ICONS[wallet.id] ?? Gem
          const isConnecting = connectingId === wallet.id

          return (
            <li key={wallet.id}>
              <Button
                variant="outline"
                className="h-auto w-full justify-start gap-3 px-3 py-2.5 text-left"
                disabled={connectingId !== null}
                onClick={() => connect(wallet.id)}
              >
                <span className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Icon aria-hidden="true" />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium">{wallet.name} (Demo)</span>
                  <span className="text-xs font-normal text-muted-foreground">
                    {isConnecting
                      ? 'Waiting for approval…'
                      : wallet.description}
                  </span>
                </span>
                {isConnecting ? (
                  <Spinner />
                ) : (
                  <ChevronRight
                    className="text-muted-foreground"
                    aria-hidden="true"
                  />
                )}
              </Button>
            </li>
          )
        })}
      </ul>

      <p className="text-xs text-muted-foreground">
        Demo Wallet skips on-chain signing; TON Connect signs real 0.5 TON
        LockPayment transactions to SurgeEscrow.
      </p>
    </>
  )
}

export function ConnectWalletDialog() {
  const { address, isModalOpen, setModalOpen } = useWallet()

  return (
    <Dialog open={isModalOpen} onOpenChange={(open) => setModalOpen(open)}>
      <DialogContent>
        {address ? <ConnectedWallet /> : <WalletPicker />}
      </DialogContent>
    </Dialog>
  )
}
