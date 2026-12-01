import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  clampCycles,
  clampSettle,
  DEFAULT_CYCLES,
  DEFAULT_SETTLE_MS,
  formatBytes,
  formatReport,
  formatSignedBytes,
  formatSignedCount,
  LEAK_BYTES_PER_CYCLE,
  MAX_CYCLES,
  MAX_SETTLE_MS,
  summarizeSamples,
  VERDICT_LABELS,
  type BenchReport,
  type BenchSample,
} from '../src/plugins/plugin-bench.core.ts'

function sample(
  cycle: number,
  heapBytes: number | null,
  domNodes = 400,
  pluginStyles = 2,
): BenchSample {
  return { cycle, heapBytes, domNodes, pluginStyles, panels: 1, views: 1 }
}

test('cycle and pause inputs stay inside the supported range', () => {
  assert.equal(clampCycles(Number.NaN), DEFAULT_CYCLES)
  assert.equal(clampCycles(0), 1)
  assert.equal(clampCycles(12.6), 13)
  assert.equal(clampCycles(10_000), MAX_CYCLES)
  assert.equal(clampSettle(Number.NaN), DEFAULT_SETTLE_MS)
  assert.equal(clampSettle(-5), 0)
  assert.equal(clampSettle(99_999), MAX_SETTLE_MS)
})

test('byte and count formatting keeps the sign and unit', () => {
  assert.equal(formatBytes(null), '—')
  assert.equal(formatBytes(512), '512 B')
  assert.equal(formatBytes(2 * 1024), '2 KiB')
  assert.equal(formatBytes(1.5 * 1024 * 1024), '1.5 MiB')
  assert.equal(formatSignedBytes(null), '—')
  assert.equal(formatSignedBytes(0), '0 B')
  assert.equal(formatSignedBytes(2 * 1024), '+2 KiB')
  assert.equal(formatSignedBytes(-2 * 1024), '−2 KiB')
  assert.equal(formatSignedCount(0), '0')
  assert.equal(formatSignedCount(3), '+3')
  assert.equal(formatSignedCount(-4), '−4')
})

test('a flat heap after the warmup cycle is stable', () => {
  const summary = summarizeSamples([
    sample(1, 1_000_000),
    sample(2, 900_000),
    sample(3, 905_000),
    sample(4, 902_000),
    sample(5, 904_000),
  ])

  assert.equal(summary.measured, 4)
  assert.equal(summary.heapAvailable, true)
  assert.equal(summary.firstHeap, 900_000)
  assert.equal(summary.lastHeap, 904_000)
  assert.equal(summary.peakHeap, 905_000)
  assert.equal(summary.heapDelta, 4_000)
  assert.equal(summary.heapPerCycle, 2_000)
  assert.equal(summary.verdict, 'stable')
  assert.equal(summary.domDelta, 0)
})

test('sustained growth above the threshold is reported as a leak', () => {
  const growth = Array.from({ length: 6 }, (_, index) =>
    sample(index + 1, 1_000_000 + index * (LEAK_BYTES_PER_CYCLE + 1_024)),
  )
  const summary = summarizeSamples(growth)

  assert.equal(summary.verdict, 'leak')
  assert.ok((summary.heapPerCycle ?? 0) > LEAK_BYTES_PER_CYCLE)
  assert.equal(VERDICT_LABELS[summary.verdict], '누수 의심')
})

test('a missing heap reading leaves the verdict unknown', () => {
  const summary = summarizeSamples([sample(1, null), sample(2, null), sample(3, null), sample(4, null)])

  assert.equal(summary.heapAvailable, false)
  assert.equal(summary.firstHeap, null)
  assert.equal(summary.lastHeap, null)
  assert.equal(summary.heapDelta, null)
  assert.equal(summary.heapPerCycle, null)
  assert.equal(summary.verdict, 'unknown')
})

test('one measured cycle is not enough for a verdict', () => {
  assert.equal(summarizeSamples([sample(1, 1_000_000), sample(2, 1_100_000)]).verdict, 'unknown')
})

test('DOM and stylesheet counts report their own deltas', () => {
  const summary = summarizeSamples(
    [sample(1, 100, 400, 2), sample(2, 100, 380, 1), sample(3, 100, 385, 1)],
    0,
  )

  assert.equal(summary.domDelta, -15)
  assert.equal(summary.styleDelta, -1)
})

test('the copied report lists every sample after the summary', () => {
  const samples = [sample(1, 1_000_000), sample(2, 1_000_000), sample(3, 1_000_000), sample(4, 1_000_000)]
  const report: BenchReport = {
    target: 'friends-list',
    kind: 'panel',
    cycles: samples.length,
    settleMs: 120,
    startedAt: '2026-12-01T00:00:00.000Z',
    samples,
    summary: summarizeSamples(samples),
  }

  const lines = formatReport(report).trimEnd().split('\n')
  assert.match(lines[0] ?? '', /^# 플러그인 벤치/)
  assert.match(lines.join('\n'), /대상: friends-list \(패널\)/)
  assert.match(lines.join('\n'), /판정: 안정/)

  const header = lines.indexOf('cycle\theap\theapDelta\tdom\tstyles\tpanels\tviews')
  assert.ok(header > 0)
  assert.equal(lines.length - header - 1, samples.length)
  assert.match(lines[header + 1] ?? '', /^1\t/)
})
