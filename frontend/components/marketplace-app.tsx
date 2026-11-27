'use client'

import { useState } from 'react'
import { ConnectWalletDialog } from '@/components/connect-wallet-dialog'
import { NodeOperators } from '@/components/operators/node-operators'
import { InferencePlayground } from '@/components/playground/inference-playground'
import { NetworkProvider } from '@/components/providers/network-provider'
import { WalletProvider } from '@/components/providers/wallet-provider'
import { SiteHeader } from '@/components/site-header'
import { NetworkTelemetry } from '@/components/telemetry/network-telemetry'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { API_URL, WS_URL } from '@/lib/config'
import { NAV_TABS } from '@/lib/navigation'

export function MarketplaceApp() {
  const [tab, setTab] = useState<string>(NAV_TABS[0].value)

  return (
    <NetworkProvider>
      <WalletProvider>
        <Tabs
          value={tab}
          onValueChange={(value) => setTab(String(value))}
          className="min-h-svh gap-0"
        >
          <SiteHeader />

          <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
            <TabsContent value="playground" keepMounted>
              <InferencePlayground />
            </TabsContent>
            <TabsContent value="operators" keepMounted>
              <NodeOperators />
            </TabsContent>
            <TabsContent value="network">
              <NetworkTelemetry />
            </TabsContent>
          </main>

          <footer className="border-t">
            <div className="mx-auto flex w-full max-w-7xl flex-col gap-1 px-4 py-4 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <p>TONCompute zkML — verifiable inference settled on TON.</p>
              <p className="font-mono">
                {API_URL} · {WS_URL}
              </p>
            </div>
          </footer>
        </Tabs>

        <ConnectWalletDialog />
      </WalletProvider>
    </NetworkProvider>
  )
}
