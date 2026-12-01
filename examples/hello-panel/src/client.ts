import type { ChatClientApi } from '../../../src/core/client-plugin.ts'

/**
 * Hello panel example plugin.
 *
 * It reads participants and connection state through the host API and sends a
 * greeting when the button is pressed. The type import is erased, so the
 * bundle has no dependency on this repository.
 */
export default function installHelloPanel(api: ChatClientApi): void {
  api.mountPanel({
    id: 'hello-panel',
    title: '인사',
    side: 'right',
    render(body) {
      body.classList.add('hello-panel')

      const greeting = document.createElement('p')
      greeting.className = 'hello-panel__greeting'

      const count = document.createElement('p')
      count.className = 'hello-panel__count'

      const send = document.createElement('button')
      send.type = 'button'
      send.className = 'hello-panel__send'
      send.textContent = '인사 보내기'

      const draw = (): void => {
        const self = api.getSelf()
        greeting.textContent = self ? `${self.name}님, 안녕하세요!` : '안녕하세요!'
        count.textContent = `${api.getMembers().length}명 접속 중`
        send.disabled = !api.isConnected()
      }

      const onClick = (): void => {
        api.sendMessage('안녕하세요!')
      }

      send.addEventListener('click', onClick)
      const offMembers = api.onMembers(draw)
      const offConnection = api.onConnection(draw)
      draw()
      body.append(greeting, count, send)

      return () => {
        send.removeEventListener('click', onClick)
        offMembers()
        offConnection()
      }
    },
  })
}
