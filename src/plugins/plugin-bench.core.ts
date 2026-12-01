import type { PluginKind } from '../core/client-plugin.ts'

/** One memory sample taken after a load/unload cycle. */
export interface BenchSample {
  /** Cycle number, starting at 1. */
  cycle: number
  /** `usedJSHeapSize` when the browser exposes it, otherwise null. */
  heapBytes: number | null
  /** Elements in the document. */
  domNodes: number
  /** Plugin stylesheets currently linked. */
  pluginStyles: number
  /** Docked plugin panels. */
  panels: number
  /** Mounted chat views, including the bench itself. */
  views: number
}

/** Result of one benchmark run. */
export interface BenchReport {
  target: string
  kind: PluginKind
  /** Cycles that produced a sample. */
  cycles: number
  settleMs: number
  /** ISO timestamp of the run start. */
  startedAt: string
  samples: readonly BenchSample[]
  summary: BenchSummary
}

/** Aggregate of the samples a run kept. */
export interface BenchSummary {
  /** Samples included after the warmup cycle. */
  measured: number
  heapAvailable: boolean
  firstHeap: number | null
  lastHeap: number | null
  peakHeap: number | null
  heapDelta: number | null
  /** Median heap change between consecutive measured cycles. */
  heapPerCycle: number | null
  domDelta: number
  styleDelta: number
  verdict: BenchVerdict
}

/** What the retained-heap trend suggests. */
export type BenchVerdict = 'leak' | 'stable' | 'unknown'

/** Lowest accepted cycle count. */
export const MIN_CYCLES = 1

/** Highest accepted cycle count. */
export const MAX_CYCLES = 100

/** Cycles used before the form is touched. */
export const DEFAULT_CYCLES = 20

/** Pause between a load and the next step, in milliseconds. */
export const DEFAULT_SETTLE_MS = 120

/** Highest accepted pause between steps. */
export const MAX_SETTLE_MS = 2_000

/** The first cycle imports modules and styles, so it never counts toward the verdict. */
export const WARMUP_CYCLES = 1

/**
 * Median growth per cycle that counts as a leak.
 *
 * Without forced GC the heap reading includes garbage, so only sustained growth
 * well above normal allocation noise is reported.
 */
export const LEAK_BYTES_PER_CYCLE = 256 * 1024

/** Verdict wording used by the view and the copied report. */
export const VERDICT_LABELS: Readonly<Record<BenchVerdict, string>> = {
  leak: '누수 의심',
  stable: '안정',
  unknown: '판정 불가',
}

/** Keep a user-entered cycle count inside the supported range. */
export function clampCycles(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_CYCLES
  return Math.min(MAX_CYCLES, Math.max(MIN_CYCLES, Math.round(value)))
}

/** Keep a user-entered pause inside the supported range. */
export function clampSettle(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SETTLE_MS
  return Math.min(MAX_SETTLE_MS, Math.max(0, Math.round(value)))
}

/**
 * Summarize the samples of one run.
 *
 * The warmup cycle is dropped first: it pays for the module import and the
 * first stylesheet fetch, which later cycles do not repeat. The per-cycle
 * figure is the median of consecutive differences so a single collection
 * cannot hide or fake a trend.
 */
export function summarizeSamples(
  samples: readonly BenchSample[],
  warmup = WARMUP_CYCLES,
): BenchSummary {
  const measured = samples.slice(Math.max(0, warmup))
  const first = measured.at(0)
  const last = measured.at(-1)
  const heaps = measured
    .map((sample) => sample.heapBytes)
    .filter((heap): heap is number => heap !== null)

  const deltas: number[] = []
  for (let index = 1; index < heaps.length; index += 1) {
    const previous = heaps[index - 1]
    const current = heaps[index]
    if (previous === undefined || current === undefined) continue
    deltas.push(current - previous)
  }

  const firstHeap = heaps.at(0) ?? null
  const lastHeap = heaps.at(-1) ?? null
  const peakHeap = heaps.length > 0 ? Math.max(...heaps) : null
  const heapPerCycle = median(deltas)
  const heapDelta = firstHeap !== null && lastHeap !== null ? lastHeap - firstHeap : null

  return {
    measured: measured.length,
    heapAvailable: heaps.length > 0,
    firstHeap,
    lastHeap,
    peakHeap,
    heapDelta,
    heapPerCycle,
    domDelta: first !== undefined && last !== undefined ? last.domNodes - first.domNodes : 0,
    styleDelta: first !== undefined && last !== undefined ? last.pluginStyles - first.pluginStyles : 0,
    verdict: verdictFor(measured.length, heaps.length, heapPerCycle),
  }
}

/** Render a byte count for absolute readings. */
export function formatBytes(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—'
  const absolute = Math.abs(value)
  if (absolute < 1024) return `${Math.round(value)} B`
  if (absolute < 1024 * 1024) return `${signedUnit(value / 1024)} KiB`
  return `${signedUnit(value / (1024 * 1024))} MiB`
}

/** Render a byte difference with an explicit sign. */
export function formatSignedBytes(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—'
  if (Math.round(value) === 0) return '0 B'
  return `${value > 0 ? '+' : '−'}${formatBytes(Math.abs(value))}`
}

/** Render a counted difference such as DOM nodes or stylesheets. */
export function formatSignedCount(value: number): string {
  if (value === 0) return '0'
  return `${value > 0 ? '+' : '−'}${Math.abs(value)}`
}

/** Build the tab-separated report the view copies to the clipboard. */
export function formatReport(report: BenchReport): string {
  const { summary } = report
  const lines = [
    '# 플러그인 벤치',
    '',
    `- 대상: ${report.target} (${report.kind === 'view' ? '뷰' : '패널'})`,
    `- 반복: ${report.cycles}회 · 사이클 대기: ${report.settleMs}ms`,
    `- 시작: ${report.startedAt}`,
    `- 힙: ${formatBytes(summary.firstHeap)} → ${formatBytes(summary.lastHeap)} · 순증가 ${formatSignedBytes(summary.heapDelta)}`,
    `- 사이클당 힙: ${formatSignedBytes(summary.heapPerCycle)} (중간값, 워밍업 ${WARMUP_CYCLES}회 제외)`,
    `- 최고 힙: ${formatBytes(summary.peakHeap)}`,
    `- DOM 노드: ${formatSignedCount(summary.domDelta)} · 플러그인 스타일: ${formatSignedCount(summary.styleDelta)}`,
    `- 판정: ${VERDICT_LABELS[summary.verdict]}`,
    '',
    ['cycle', 'heap', 'heapDelta', 'dom', 'styles', 'panels', 'views'].join('\t'),
  ]

  report.samples.forEach((sample, index) => {
    const previous = report.samples[index - 1]
    lines.push(
      [
        String(sample.cycle),
        formatBytes(sample.heapBytes),
        deltaText(previous, sample),
        String(sample.domNodes),
        String(sample.pluginStyles),
        String(sample.panels),
        String(sample.views),
      ].join('\t'),
    )
  })

  return `${lines.join('\n')}\n`
}

function verdictFor(
  measured: number,
  heaps: number,
  heapPerCycle: number | null,
): BenchVerdict {
  if (measured < 3 || heaps < 3 || heapPerCycle === null) return 'unknown'
  return heapPerCycle > LEAK_BYTES_PER_CYCLE ? 'leak' : 'stable'
}

function deltaText(previous: BenchSample | undefined, sample: BenchSample): string {
  if (previous === undefined || previous.heapBytes === null || sample.heapBytes === null) return '—'
  return formatSignedBytes(sample.heapBytes - previous.heapBytes)
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  const upper = sorted[middle]
  if (upper === undefined) return null
  if (sorted.length % 2 === 1) return upper
  const lower = sorted[middle - 1]
  return lower === undefined ? upper : (lower + upper) / 2
}

function signedUnit(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}
