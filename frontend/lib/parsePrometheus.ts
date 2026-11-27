export type PrometheusSample = {
  name: string
  labels: Record<string, string>
  value: number
}

export type MarketplaceMetrics = {
  connectedNodes: number | null
  tasksInQueue: number | null
  /** Already converted from the 0.0–1.0 ratio to a 0–100 percentage. */
  escrowSuccessRatePct: number | null
}

export const MARKETPLACE_METRIC_NAMES = {
  connectedNodes: 'marketplace_connected_nodes_total',
  tasksInQueue: 'marketplace_tasks_in_queue_total',
  escrowSuccessRate: 'marketplace_escrow_release_success_rate',
} as const

const METRIC_NAME = /^[a-zA-Z_:][a-zA-Z0-9_:]*/
const LABEL_PAIR = /([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*"((?:[^"\\]|\\.)*)"/g

function parseValue(raw: string): number {
  switch (raw) {
    case '+Inf':
    case 'Inf':
      return Number.POSITIVE_INFINITY
    case '-Inf':
      return Number.NEGATIVE_INFINITY
    case 'NaN':
      return Number.NaN
    default:
      return Number(raw)
  }
}

/** Index of the `}` closing a label block, skipping braces inside quoted label values. */
function findLabelBlockEnd(text: string): number {
  let inQuotes = false
  for (let i = 1; i < text.length; i++) {
    const char = text[i]
    if (inQuotes && char === '\\') {
      i++
      continue
    }
    if (char === '"') inQuotes = !inQuotes
    else if (char === '}' && !inQuotes) return i
  }
  return -1
}

function parseLabels(block: string): Record<string, string> {
  const labels: Record<string, string> = {}
  for (const match of block.matchAll(LABEL_PAIR)) {
    labels[match[1]] = match[2]
      .replace(/\\n/g, '\n')
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\')
  }
  return labels
}

function parseSampleLine(line: string): PrometheusSample | null {
  const nameMatch = METRIC_NAME.exec(line)
  if (!nameMatch) return null

  const name = nameMatch[0]
  let rest = line.slice(name.length)
  let labels: Record<string, string> = {}

  if (rest.startsWith('{')) {
    const end = findLabelBlockEnd(rest)
    if (end === -1) return null
    labels = parseLabels(rest.slice(1, end))
    rest = rest.slice(end + 1)
  }

  // A sample is `<value> [timestamp]`; the optional timestamp is ignored.
  const [rawValue] = rest.trim().split(/\s+/)
  if (!rawValue) return null

  const value = parseValue(rawValue)
  if (Number.isNaN(value) && rawValue !== 'NaN') return null

  return { name, labels, value }
}

/** Parses the Prometheus text exposition format, skipping `# HELP` / `# TYPE` comments. */
export function parsePrometheusText(text: string): PrometheusSample[] {
  const samples: PrometheusSample[] = []
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    const sample = parseSampleLine(line)
    if (sample) samples.push(sample)
  }
  return samples
}

/**
 * Reads one metric. `sum` adds every labelled series (right for counts split
 * by label); `first` takes the first series (right for ratios).
 */
export function getMetricValue(
  samples: PrometheusSample[],
  name: string,
  aggregate: 'first' | 'sum' = 'first',
): number | null {
  const values = samples
    .filter((sample) => sample.name === name && Number.isFinite(sample.value))
    .map((sample) => sample.value)

  if (values.length === 0) return null
  if (aggregate === 'first') return values[0]
  return values.reduce((total, value) => total + value, 0)
}

export function parseMarketplaceMetrics(text: string): MarketplaceMetrics {
  const samples = parsePrometheusText(text)
  const successRatio = getMetricValue(
    samples,
    MARKETPLACE_METRIC_NAMES.escrowSuccessRate,
  )

  return {
    connectedNodes: getMetricValue(
      samples,
      MARKETPLACE_METRIC_NAMES.connectedNodes,
      'sum',
    ),
    tasksInQueue: getMetricValue(
      samples,
      MARKETPLACE_METRIC_NAMES.tasksInQueue,
      'sum',
    ),
    escrowSuccessRatePct: successRatio === null ? null : successRatio * 100,
  }
}
