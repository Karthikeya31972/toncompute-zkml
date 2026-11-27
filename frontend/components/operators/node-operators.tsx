import { EarningsCalculator } from '@/components/operators/earnings-calculator'
import { WorkerDownloadCard } from '@/components/operators/worker-download-card'
import { PageHeading } from '@/components/page-heading'

export function NodeOperators() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeading
        title="Node Operators"
        description="Put an idle GPU to work. Run the standalone worker, stake collateral, and earn TON for every inference you prove."
      />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <WorkerDownloadCard />
        <EarningsCalculator />
      </div>
    </div>
  )
}
