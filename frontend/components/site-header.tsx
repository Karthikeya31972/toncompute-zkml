'use client'

import { Gem, Send, Wallet } from 'lucide-react'
import { NetworkStatus } from '@/components/network-status'
import { useWallet } from '@/components/providers/wallet-provider'
import { Button } from '@/components/ui/button'
import { TabsList, TabsTrigger } from '@/components/ui/tabs'
import { TELEGRAM_BOT_URL } from '@/lib/config'
import { truncateAddress } from '@/lib/format'
import { NAV_TABS } from '@/lib/navigation'

function WalletButton() {
  const { address, openModal } = useWallet()

  if (address) {
    return (
      <Button variant="outline" onClick={openModal}>
        <Wallet data-icon="inline-start" className="text-primary" />
        <span className="sr-only">Connected wallet </span>
        <span className="font-mono tabular-nums">
          {truncateAddress(address, 4, 4)}
        </span>
      </Button>
    )
  }

  return (
    <Button onClick={openModal}>
      <Wallet data-icon="inline-start" />
      <span className="sm:hidden">Connect</span>
      <span className="hidden sm:inline">Connect TON Wallet</span>
    </Button>
  )
}

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur">
      <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-x-3 gap-y-2.5 px-4 py-2.5 sm:px-6">
        <div className="order-1 flex items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Gem className="size-4" aria-hidden="true" />
          </span>
          <span className="text-sm font-semibold tracking-tight">
            TONCompute{' '}
            <span className="font-mono text-xs font-medium text-primary">
              zkML
            </span>
          </span>
        </div>

        <nav
          aria-label="Primary"
          className="order-4 w-full xl:order-2 xl:w-auto"
        >
          <TabsList className="w-full xl:w-fit">
            {NAV_TABS.map((tab) => (
              <TabsTrigger key={tab.value} value={tab.value}>
                <span className="sm:hidden">{tab.shortLabel}</span>
                <span className="hidden sm:inline">{tab.label}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </nav>

        <NetworkStatus className="order-3 w-full justify-between sm:order-2 sm:ml-auto sm:w-auto sm:justify-start" />

        <div className="order-2 ml-auto flex items-center gap-2 sm:order-3 sm:ml-0">
          <Button
            variant="outline"
            nativeButton={false}
            render={
              <a href={TELEGRAM_BOT_URL} target="_blank" rel="noopener noreferrer" />
            }
          >
            <Send data-icon="inline-start" />
            <span className="sr-only md:not-sr-only">Open Telegram Bot</span>
          </Button>
          <WalletButton />
        </div>
      </div>
    </header>
  )
}
