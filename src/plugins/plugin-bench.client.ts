import type { ChatClientApi, PluginControl, PluginSummary } from '../core/client-plugin.ts'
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
  WARMUP_CYCLES,
  type BenchReport,
  type BenchSample,
  type BenchSummary,
} from './plugin-bench.core.ts'

const BENCH_ID = 'plugin-bench'
const HISTORY_LIMIT = 5
const TABLE_LIMIT = 20

interface BenchState {
  target: string | null
  cycles: number
  settleMs: number
  running: boolean
  stopping: boolean
  samples: BenchSample[]
  startedAt: number
  message: string
  error: string | null
  history: BenchReport[]
}

const state: BenchState = {
  target: null,
  cycles: DEFAULT_CYCLES,
  settleMs: DEFAULT_SETTLE_MS,
  running: false,
  stopping: false,
  samples: [],
  startedAt: 0,
  message: '',
  error: null,
  history: [],
}

let draw: (() => void) | null = null
let benchRoot: HTMLElement | null = null

/**
 * Debug bench view.
 *
 * Client-only view plugin: it repeatedly loads and unloads another client
 * plugin and samples the JS heap, DOM size, and plugin styles after each cycle.
 * Panel targets cycle in place. View targets cannot mount beside the bench, so
 * the bench unloads itself for the swap and reinstalls afterwards; only the
 * module state survives, so the running loop keeps its place.
 */
export default function installPluginBench(api: ChatClientApi): void {
  const control = api.getPlugins()
  api.mountView({
    id: BENCH_ID,
    render(body) {
      body.classList.add('plugin-bench')
      draw = renderBench(body, control)
      draw()
      return () => {
        draw = null
        benchRoot = null
      }
    },
  })
}

function renderBench(body: HTMLElement, control: PluginControl): () => void {
  const root = document.createElement('div')
  root.className = 'bench'

  const title = document.createElement('h2')
  title.className = 'bench__title'
  title.textContent = '플러그인 벤치'

  const badge = document.createElement('span')
  badge.className = 'bench__badge'
  badge.textContent = 'debug'
  title.append(badge)

  const lead = document.createElement('p')
  lead.className = 'bench__lead'
  lead.textContent =
    '플러그인을 반복해서 불러오고 내리면서 힙, DOM, 스타일 수를 잽니다. 뷰 대상을 고르면 이 벤치 뷰가 사이클마다 잠시 내려갔다가 다시 붙습니다.'

  const head = document.createElement('header')
  head.className = 'bench__head'
  head.append(title, lead)

  const targets = control.list().filter((entry) => entry.name !== BENCH_ID)
  const select = document.createElement('select')
  select.className = 'bench__select'
  for (const entry of targets) select.append(targetOption(entry))
  if (state.target !== null && targets.some((entry) => entry.name === state.target)) {
    select.value = state.target
  } else {
    state.target = targets.at(0)?.name ?? null
  }

  const cyclesInput = numberInput(String(state.cycles), 1, MAX_CYCLES, 1)
  const settleInput = numberInput(String(state.settleMs), 0, MAX_SETTLE_MS, 20)

  const start = button('시작', true)
  const stop = button('중지')
  const reset = button('초기화')
  const copy = button('리포트 복사')

  const controls = document.createElement('div')
  controls.className = 'bench__controls'
  controls.append(
    field('대상', select, true),
    field('반복', cyclesInput),
    field('대기(ms)', settleInput),
    buttons(start, stop, reset, copy),
  )

  const status = document.createElement('p')
  status.className = 'bench__status'
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')

  const cards = document.createElement('dl')
  cards.className = 'bench__cards'
  const heapStart = card(cards, '시작 힙')
  const heapLatest = card(cards, '최근 힙')
  const heapDelta = card(cards, '순증가')
  const heapPerCycle = card(cards, '사이클당')
  const domDelta = card(cards, 'DOM 노드')
  const styleDelta = card(cards, '플러그인 스타일')
  const verdict = card(cards, '판정')

  const chart = document.createElement('div')
  chart.className = 'bench__chart'
  chart.setAttribute('aria-hidden', 'true')

  const table = buildTable()
  const tableWrap = document.createElement('div')
  tableWrap.className = 'bench__table-wrap'
  tableWrap.append(table)

  const history = document.createElement('ul')
  history.className = 'bench__history'
  history.setAttribute('aria-label', '이전 측정')

  const historyTitle = document.createElement('h3')
  historyTitle.className = 'bench__section'
  historyTitle.textContent = '이전 측정'

  const note = document.createElement('p')
  note.className = 'bench__note'
  note.textContent = gcHint()

  root.append(head, controls, status, cards, chart, tableWrap, historyTitle, history, note)
  body.append(root)
  benchRoot = root

  select.addEventListener('change', () => {
    state.target = select.value
    draw?.()
  })

  cyclesInput.addEventListener('change', () => {
    state.cycles = clampCycles(Number(cyclesInput.value))
    cyclesInput.value = String(state.cycles)
    draw?.()
  })

  settleInput.addEventListener('change', () => {
    state.settleMs = clampSettle(Number(settleInput.value))
    settleInput.value = String(state.settleMs)
    draw?.()
  })

  start.addEventListener('click', () => {
    void runBench(control)
  })

  stop.addEventListener('click', () => {
    if (!state.running) return
    state.stopping = true
    draw?.()
  })

  reset.addEventListener('click', () => {
    if (state.running) return
    state.samples = []
    state.history = []
    state.error = null
    state.message = ''
    state.startedAt = 0
    draw?.()
  })

  copy.addEventListener('click', () => {
    void copyReport(control)
  })

  const render = (): void => {
    const summary = state.samples.length > 0 ? summarizeSamples(state.samples) : null
    const latest = state.samples.at(-1)

    start.disabled = state.running
    stop.disabled = !state.running
    reset.disabled = state.running || state.samples.length === 0
    copy.disabled = state.running || state.samples.length === 0
    select.disabled = state.running
    cyclesInput.disabled = state.running
    settleInput.disabled = state.running

    renderStatus(status, summary)
    renderCards({ heapStart, heapLatest, heapDelta, heapPerCycle, domDelta, styleDelta, verdict }, summary, latest)
    renderChart(chart, state.samples)
    renderRows(table, state.samples)
    renderHistory(history, historyTitle)
    note.textContent = gcHint()
  }

  return render
}

async function runBench(control: PluginControl): Promise<void> {
  if (state.running) return
  const target = control.list().find((entry) => entry.name === state.target)
  if (target === undefined) {
    state.error = '대상 플러그인을 먼저 고르세요.'
    draw?.()
    return
  }

  state.running = true
  state.stopping = false
  state.error = null
  state.samples = []
  state.startedAt = Date.now()
  state.message = ''
  draw?.()

  const cycles = clampCycles(state.cycles)
  const settleMs = clampSettle(state.settleMs)
  // Start every cycle from the same unloaded state, then put the plugin back.
  const wasLoaded = target.loaded
  if (wasLoaded) control.unload(target.name)

  try {
    for (let cycle = 1; cycle <= cycles; cycle += 1) {
      if (state.stopping) break
      await cyclePlugin(control, target, settleMs)
      await wait(settleMs)
      state.samples = [...state.samples, readSample(cycle)]
      draw?.()
    }
  } catch (error) {
    state.error = error instanceof Error ? error.message : String(error)
  } finally {
    try {
      await restoreBench(control)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      state.error = `벤치 뷰를 복구하지 못했습니다: ${reason}`
    }
    state.running = false
    state.stopping = false
    if (state.samples.length > 0) state.history = [reportOf(control), ...state.history].slice(0, HISTORY_LIMIT)
    draw?.()
    logReport(control)
    if (wasLoaded && target.kind === 'panel') {
      await restoreTarget(control, target.name)
      draw?.()
    }
  }
}

async function restoreTarget(control: PluginControl, name: string): Promise<void> {
  if (control.list().find((item) => item.name === name)?.loaded === true) return
  await control.load(name)
  if (control.list().find((item) => item.name === name)?.loaded !== true) {
    state.message = `"${name}"을(를) 다시 불러오지 못했습니다.`
  }
}

async function cyclePlugin(
  control: PluginControl,
  target: PluginSummary,
  settleMs: number,
): Promise<void> {
  if (target.kind === 'view') {
    // The chat area holds one view, so the bench steps out for the swap.
    control.unload(BENCH_ID)
    await wait(settleMs)
    await control.load(target.name)
    requireLoaded(control, target.name)
    await wait(settleMs)
    control.unload(target.name)
    await wait(settleMs)
    await control.load(BENCH_ID)
    requireLoaded(control, BENCH_ID)
    return
  }

  await control.load(target.name)
  requireLoaded(control, target.name)
  await wait(settleMs)
  control.unload(target.name)
}

async function restoreBench(control: PluginControl): Promise<void> {
  const bench = control.list().find((entry) => entry.name === BENCH_ID)
  if (bench?.loaded === true) return
  const mounted = control.list().find((entry) => entry.kind === 'view' && entry.loaded)
  if (mounted !== undefined) control.unload(mounted.name)
  await control.load(BENCH_ID)
  requireLoaded(control, BENCH_ID)
}

function requireLoaded(control: PluginControl, name: string): void {
  const entry = control.list().find((item) => item.name === name)
  if (entry?.loaded === true) return
  const reason = entry?.error === undefined ? '' : ` (${entry.error})`
  throw new Error(`"${name}" 플러그인을 불러오지 못했습니다.${reason}`)
}

function readSample(cycle: number): BenchSample {
  collectGarbage()
  // The bench's own report UI grows while measuring, so leave it out of the count.
  const own = benchRoot === null ? 0 : benchRoot.querySelectorAll('*').length + 1
  return {
    cycle,
    heapBytes: usedHeap(),
    domNodes: document.querySelectorAll('*').length - own,
    pluginStyles: document.querySelectorAll('link[data-plugin-style]').length,
    panels: document.querySelectorAll('[data-panel-id]').length,
    views: document.querySelectorAll('.view').length,
  }
}

interface HeapPerformance extends Performance {
  memory?: { usedJSHeapSize: number }
}

function usedHeap(): number | null {
  const memory = (performance as HeapPerformance).memory
  return memory === undefined ? null : memory.usedJSHeapSize
}

function collectGarbage(): void {
  const gc: unknown = Reflect.get(globalThis, 'gc')
  if (typeof gc === 'function') (gc as () => void)()
}

function gcHint(): string {
  const gc: unknown = Reflect.get(globalThis, 'gc')
  const method = typeof gc === 'function' ? '사용 가능 · 샘플 전에 실행' : '없음 · `--js-flags=--expose-gc`로 실행하면 더 정확'
  return `힙은 Chrome/Electron의 performance.memory에서 읽습니다 (GC 힌트: ${method}). 판정은 워밍업 ${WARMUP_CYCLES}회를 뺀 중간값이 사이클당 ${formatBytes(LEAK_BYTES_PER_CYCLE)}를 넘을 때만 "누수 의심"입니다. 같은 모듈은 다시 import해도 캐시되어 새로 평가되지 않습니다.`
}

function reportOf(control: PluginControl): BenchReport {
  const target = control.list().find((entry) => entry.name === state.target)
  return {
    target: state.target ?? '?',
    kind: target?.kind ?? 'panel',
    cycles: state.samples.length,
    settleMs: state.settleMs,
    startedAt: new Date(state.startedAt).toISOString(),
    samples: state.samples,
    summary: summarizeSamples(state.samples),
  }
}

async function copyReport(control: PluginControl): Promise<void> {
  if (state.samples.length === 0) return
  const text = formatReport(reportOf(control))
  try {
    await navigator.clipboard.writeText(text)
    state.message = '리포트를 클립보드에 복사했습니다.'
  } catch {
    console.info(text)
    state.message = '클립보드에 쓸 수 없어 콘솔에 출력했습니다.'
  }
  draw?.()
}

function logReport(control: PluginControl): void {
  if (state.samples.length === 0) return
  console.info(formatReport(reportOf(control)))
  console.table(state.samples)
}

function renderStatus(status: HTMLElement, summary: BenchSummary | null): void {
  if (state.error !== null) {
    status.dataset['state'] = 'error'
    status.textContent = state.error
    return
  }
  if (state.running) {
    status.dataset['state'] = 'running'
    const progress = `${state.samples.length}/${state.cycles} 사이클`
    const target = state.target ?? ''
    status.textContent = state.stopping
      ? `${progress} · ${target} · 중지 중…`
      : `${progress} · ${target}`
    return
  }
  if (summary !== null) {
    status.dataset['state'] = 'done'
    const suffix = state.message.length > 0 ? ` · ${state.message}` : ''
    status.textContent = `${state.samples.length}회 측정 완료 · ${VERDICT_LABELS[summary.verdict]}${suffix}`
    return
  }
  status.dataset['state'] = 'idle'
  status.textContent =
    state.message.length > 0 ? state.message : '대기 중 · 대상과 반복 횟수를 고르고 시작을 누르세요.'
}

interface CardSet {
  heapStart: HTMLElement
  heapLatest: HTMLElement
  heapDelta: HTMLElement
  heapPerCycle: HTMLElement
  domDelta: HTMLElement
  styleDelta: HTMLElement
  verdict: HTMLElement
}

function renderCards(
  cards: CardSet,
  summary: BenchSummary | null,
  latest: BenchSample | undefined,
): void {
  setCard(cards.heapStart, summary === null ? '—' : formatBytes(summary.firstHeap))
  setCard(cards.heapLatest, formatBytes(latest === undefined ? null : latest.heapBytes))
  setCard(cards.heapDelta, summary === null ? '—' : formatSignedBytes(summary.heapDelta))
  setCard(cards.heapPerCycle, summary === null ? '—' : formatSignedBytes(summary.heapPerCycle))
  setCard(cards.domDelta, summary === null ? '—' : formatSignedCount(summary.domDelta))
  setCard(cards.styleDelta, summary === null ? '—' : formatSignedCount(summary.styleDelta))

  if (summary === null) {
    setCard(cards.verdict, '—')
    delete cards.verdict.dataset['state']
    return
  }
  setCard(cards.verdict, VERDICT_LABELS[summary.verdict])
  cards.verdict.dataset['state'] =
    summary.verdict === 'leak' ? 'warn' : summary.verdict === 'stable' ? 'ok' : 'idle'
}

function renderChart(chart: HTMLElement, samples: readonly BenchSample[]): void {
  if (samples.length === 0) {
    const empty = document.createElement('p')
    empty.className = 'bench__chart-empty'
    empty.textContent = '아직 샘플이 없습니다.'
    chart.replaceChildren(empty)
    return
  }

  const heaps = samples
    .map((sample) => sample.heapBytes)
    .filter((heap): heap is number => heap !== null)
  const useHeap = heaps.length > 0
  const values = samples.map((sample) => (useHeap ? sample.heapBytes ?? 0 : sample.domNodes))
  const max = Math.max(...values)
  const min = Math.min(...values)

  const bars = samples.map((sample, index) => {
    const bar = document.createElement('span')
    bar.className = 'bench__bar'
    const value = values[index] ?? min
    const ratio = max === min ? 0.55 : 0.08 + ((value - min) / (max - min)) * 0.92
    bar.style.height = `${Math.round(ratio * 100)}%`
    bar.title = useHeap
      ? `#${sample.cycle} · ${formatBytes(sample.heapBytes)}`
      : `#${sample.cycle} · DOM ${sample.domNodes}`
    return bar
  })
  chart.replaceChildren(...bars)
}

function renderRows(table: HTMLTableElement, samples: readonly BenchSample[]): void {
  const body = table.tBodies[0]
  if (body === undefined) return
  // Show only the newest rows; the full set stays in the copied report.
  const start = Math.max(0, samples.length - TABLE_LIMIT)
  const rows = samples.slice(start).map((sample) => {
    const previous = samples[sample.cycle - 2]
    const row = document.createElement('tr')
    if (sample.cycle <= WARMUP_CYCLES) row.dataset['warmup'] = 'true'
    row.append(
      cell(String(sample.cycle)),
      cell(formatBytes(sample.heapBytes)),
      cell(deltaBetween(previous, sample)),
      cell(String(sample.domNodes)),
      cell(String(sample.pluginStyles)),
      cell(String(sample.panels)),
      cell(String(sample.views)),
    )
    return row
  })
  body.replaceChildren(...rows)
}

function renderHistory(history: HTMLElement, title: HTMLElement): void {
  title.hidden = state.history.length === 0
  history.hidden = state.history.length === 0
  history.replaceChildren(
    ...state.history.map((report) => {
      const item = document.createElement('li')
      const label = document.createElement('span')
      label.textContent = `${report.target} · ${report.cycles}회`
      const value = document.createElement('span')
      value.textContent = `${VERDICT_LABELS[report.summary.verdict]} · ${formatSignedBytes(report.summary.heapDelta)}`
      item.append(label, value)
      return item
    }),
  )
}

function deltaBetween(previous: BenchSample | undefined, sample: BenchSample): string {
  if (previous === undefined || previous.heapBytes === null || sample.heapBytes === null) return '—'
  return formatSignedBytes(sample.heapBytes - previous.heapBytes)
}

function buildTable(): HTMLTableElement {
  const table = document.createElement('table')
  table.className = 'bench__table'

  const head = document.createElement('thead')
  const headRow = document.createElement('tr')
  for (const label of ['#', '힙', 'Δ힙', 'DOM', '스타일', '패널', '뷰']) {
    const th = document.createElement('th')
    th.scope = 'col'
    th.textContent = label
    headRow.append(th)
  }
  head.append(headRow)
  table.append(head, document.createElement('tbody'))
  return table
}

function cell(text: string): HTMLTableCellElement {
  const td = document.createElement('td')
  td.textContent = text
  return td
}

function card(list: HTMLElement, label: string): HTMLElement {
  const item = document.createElement('div')
  item.className = 'bench__card'
  const term = document.createElement('dt')
  term.textContent = label
  const value = document.createElement('dd')
  value.textContent = '—'
  item.append(term, value)
  list.append(item)
  return value
}

function setCard(value: HTMLElement, text: string): void {
  value.textContent = text
}

function targetOption(entry: PluginSummary): HTMLOptionElement {
  const option = document.createElement('option')
  option.value = entry.name
  option.textContent = `${entry.name} · ${entry.kind === 'view' ? '뷰' : '패널'}`
  return option
}

function field(label: string, control: HTMLElement, grow = false): HTMLLabelElement {
  const wrapper = document.createElement('label')
  wrapper.className = grow ? 'bench__field bench__field--grow' : 'bench__field'
  const text = document.createElement('span')
  text.textContent = label
  wrapper.append(text, control)
  return wrapper
}

function buttons(...items: HTMLButtonElement[]): HTMLElement {
  const wrapper = document.createElement('div')
  wrapper.className = 'bench__buttons'
  wrapper.append(...items)
  return wrapper
}

function button(label: string, primary = false): HTMLButtonElement {
  const element = document.createElement('button')
  element.type = 'button'
  element.className = primary ? 'bench__button bench__button--primary' : 'bench__button'
  element.textContent = label
  return element
}

function numberInput(value: string, min: number, max: number, step: number): HTMLInputElement {
  const element = document.createElement('input')
  element.type = 'number'
  element.value = value
  element.min = String(min)
  element.max = String(max)
  element.step = String(step)
  element.inputMode = 'numeric'
  return element
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}
