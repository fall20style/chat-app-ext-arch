import type { ChatClientApi } from '../core/client-plugin.ts'

const STORAGE_KEY = 'echochat.notes'

/**
 * Notes panel.
 *
 * Client-only plugin: it docks a scratchpad to the left and keeps its text in
 * this browser. It ships in the plugin catalog but is not enabled by config, so
 * the settings view can load and unload it on demand.
 */
export default function installNotes(api: ChatClientApi): void {
  api.mountPanel({
    id: 'notes',
    title: '메모',
    side: 'left',
    render(body) {
      body.classList.add('notes')

      const label = document.createElement('label')
      label.className = 'sr-only'
      label.htmlFor = 'notes-input'
      label.textContent = '메모'

      const input = document.createElement('textarea')
      input.id = 'notes-input'
      input.className = 'notes__input'
      input.placeholder = '이 브라우저에 저장되는 메모'
      input.value = readNotes()

      const onInput = (): void => {
        writeNotes(input.value)
      }
      input.addEventListener('input', onInput)
      body.append(label, input)

      return () => {
        input.removeEventListener('input', onInput)
      }
    },
  })
}

function readNotes(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

function writeNotes(value: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, value)
  } catch {
    // Private-mode storage failures must not break the panel.
  }
}
