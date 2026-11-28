import type { PanelHandle, PanelOptions, PanelSide } from '../core/client-plugin.ts'

const STORAGE_PREFIX = 'echochat.panel.'

export interface DockHostOptions {
  left: HTMLElement
  right: HTMLElement
}

/** Creates and positions plugin panels in the left/right docks. */
export interface DockHost {
  mountPanel(options: PanelOptions): PanelHandle
}

/**
 * Build a dock host over two containers.
 *
 * A panel's side is remembered per panel id, so moving it to the left or right
 * survives reloads. Multiple panels stack inside the same dock.
 */
export function createDockHost(options: DockHostOptions): DockHost {
  const mounted = new Set<string>()

  return {
    mountPanel(panelOptions) {
      if (mounted.has(panelOptions.id)) {
        throw new Error(`panel "${panelOptions.id}" is already mounted`)
      }
      mounted.add(panelOptions.id)

      const element = document.createElement('section')
      element.className = 'panel'
      element.dataset['panelId'] = panelOptions.id

      const header = document.createElement('header')
      header.className = 'panel__header'

      const title = document.createElement('h2')
      title.className = 'panel__title'
      title.textContent = panelOptions.title

      const dockButton = document.createElement('button')
      dockButton.type = 'button'
      dockButton.className = 'panel__dock'
      dockButton.textContent = '⇄'

      header.append(title, dockButton)

      const body = document.createElement('div')
      body.className = 'panel__body'
      element.append(header, body)

      let side: PanelSide = readSide(panelOptions.id) ?? panelOptions.side ?? 'right'

      const applySide = (next: PanelSide): void => {
        side = next
        element.dataset['side'] = next
        const target = next === 'left' ? options.left : options.right
        target.append(element)
        const label = next === 'left' ? '오른쪽으로 이동' : '왼쪽으로 이동'
        dockButton.title = label
        dockButton.setAttribute('aria-label', label)
        writeSide(panelOptions.id, next)
      }

      dockButton.addEventListener('click', () => {
        applySide(side === 'left' ? 'right' : 'left')
      })
      applySide(side)

      let cleanup: void | (() => void)
      try {
        cleanup = panelOptions.render(body)
      } catch (error) {
        element.remove()
        mounted.delete(panelOptions.id)
        throw error
      }

      return {
        setSide: applySide,
        remove() {
          if (typeof cleanup === 'function') cleanup()
          element.remove()
          mounted.delete(panelOptions.id)
        },
      }
    },
  }
}

function readSide(panelId: string): PanelSide | null {
  try {
    const stored = localStorage.getItem(STORAGE_PREFIX + panelId + '.side')
    return stored === 'left' || stored === 'right' ? stored : null
  } catch {
    return null
  }
}

function writeSide(panelId: string, side: PanelSide): void {
  try {
    localStorage.setItem(STORAGE_PREFIX + panelId + '.side', side)
  } catch {
    // Private-mode storage failures must not break the panel.
  }
}
