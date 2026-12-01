import type { ClientPluginEntry, ClientPluginManager } from './plugins.ts'

/** Elements the settings view needs from the document. */
export interface SettingsViewOptions {
  root: HTMLElement
  trigger: HTMLButtonElement
  manager: ClientPluginManager
}

/** Handle for opening or closing the settings view. */
export interface SettingsView {
  open(): void
  close(): void
}

const FOCUSABLE =
  'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'

/**
 * Build the settings view that lists client plugins and toggles them.
 *
 * The dialog traps Tab, closes on Escape or a backdrop click, and returns focus
 * to the trigger. Plugin state comes from the manager, so the list stays in
 * sync with installs that fail or finish asynchronously.
 */
export function createSettingsView(options: SettingsViewOptions): SettingsView {
  const { root, trigger, manager } = options
  const dialog = required<HTMLElement>(root, '.settings__dialog')
  const closeButton = required<HTMLButtonElement>(root, '.settings__close')
  const list = required<HTMLElement>(root, '.settings__plugins')
  const empty = required<HTMLElement>(root, '.settings__empty')

  let busy = false
  let returnFocus: HTMLElement | null = null

  const render = (entries: readonly ClientPluginEntry[]): void => {
    empty.hidden = entries.length > 0
    list.replaceChildren(...entries.map((entry) => renderEntry(entry, busy, toggle)))
  }

  const toggle = (entry: ClientPluginEntry): void => {
    if (busy) return
    if (entry.loaded) {
      manager.unload(entry.name)
      return
    }
    busy = true
    render(manager.list())
    void manager
      .load(entry.name)
      .catch(() => undefined)
      .finally(() => {
        busy = false
        render(manager.list())
      })
  }

  function open(): void {
    if (!root.hidden) return
    returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    root.hidden = false
    document.body.classList.add('settings-open')
    render(manager.list())
    closeButton.focus()
  }

  function close(): void {
    if (root.hidden) return
    root.hidden = true
    document.body.classList.remove('settings-open')
    returnFocus?.focus()
  }

  trigger.addEventListener('click', () => {
    if (root.hidden) open()
    else close()
  })
  closeButton.addEventListener('click', close)

  root.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('[data-settings-close]')) close()
  })

  document.addEventListener('keydown', (event) => {
    if (root.hidden) return
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
      return
    }
    if (event.key !== 'Tab') return

    const focusable = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (element) => !element.hasAttribute('disabled'),
    )
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (!first || !last) return
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  })

  manager.onChange(render)
  render(manager.list())

  return { open, close }
}

function renderEntry(
  entry: ClientPluginEntry,
  busy: boolean,
  toggle: (entry: ClientPluginEntry) => void,
): HTMLLIElement {
  const item = document.createElement('li')
  item.className = 'plugin'
  item.dataset['plugin'] = entry.name

  const info = document.createElement('div')
  info.className = 'plugin__info'

  const heading = document.createElement('p')
  heading.className = 'plugin__heading'

  const name = document.createElement('span')
  name.className = 'plugin__name'
  name.textContent = entry.name

  const version = document.createElement('span')
  version.className = 'plugin__version'
  version.textContent = `v${entry.version}`

  const kind = document.createElement('span')
  kind.className = 'plugin__kind'
  kind.textContent = entry.kind === 'view' ? '뷰' : '패널'

  heading.append(name, version, kind)
  info.append(heading)

  if (entry.description !== undefined) {
    const description = document.createElement('p')
    description.className = 'plugin__description'
    description.textContent = entry.description
    info.append(description)
  }

  if (entry.error !== undefined) {
    const error = document.createElement('p')
    error.className = 'plugin__error'
    error.textContent = entry.error
    info.append(error)
  }

  const status = document.createElement('span')
  status.className = 'plugin__status'
  status.dataset['state'] = entry.loaded ? 'loaded' : 'idle'
  status.textContent = entry.loaded ? '불러옴' : '내려감'

  const action = document.createElement('button')
  action.type = 'button'
  action.className = 'plugin__action'
  action.dataset['loaded'] = String(entry.loaded)
  action.textContent = entry.loaded ? '내리기' : '불러오기'
  action.disabled = busy
  action.addEventListener('click', () => toggle(entry))

  item.append(info, status, action)
  return item
}

function required<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector(selector)
  if (!element) throw new Error(`missing ${selector}`)
  return element as T
}
