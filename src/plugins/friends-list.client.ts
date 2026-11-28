import type { ChatClientApi } from '../core/client-plugin.ts'
import type { Member } from '../core/types.ts'

/**
 * Friends list panel.
 *
 * Client-only plugin: it reads participants from the host API and docks a
 * panel to the right by default. The dock button in the panel header moves it
 * to the other side, and the choice is remembered per browser.
 */
export default function installFriendsList(api: ChatClientApi): void {
  api.mountPanel({
    id: 'friends-list',
    title: '친구',
    side: 'right',
    render(body) {
      body.classList.add('friends')

      const search = document.createElement('input')
      search.type = 'search'
      search.className = 'friends__search'
      search.placeholder = '이름으로 찾기'
      search.setAttribute('aria-label', '친구 검색')
      search.autocomplete = 'off'

      const count = document.createElement('p')
      count.className = 'friends__count'

      const list = document.createElement('ul')
      list.className = 'friends__list'
      list.setAttribute('aria-label', '접속 중인 친구')

      const empty = document.createElement('p')
      empty.className = 'friends__empty'

      body.append(search, count, list, empty)

      let members: readonly Member[] = api.getMembers()

      const draw = (): void => {
        const self = api.getSelf()
        const query = search.value.trim().toLowerCase()
        const visible = members.filter((member) => member.name.toLowerCase().includes(query))

        count.textContent = `${members.length}명 접속 중`
        list.replaceChildren(...visible.map((member) => item(member, self)))

        empty.hidden = visible.length > 0
        empty.textContent =
          members.length === 0 ? '아직 접속한 친구가 없습니다.' : '검색 결과가 없습니다.'
      }

      const onInput = (): void => {
        draw()
      }
      search.addEventListener('input', onInput)

      const unsubscribe = api.onMembers((next) => {
        members = next
        draw()
      })
      draw()

      return () => {
        unsubscribe()
        search.removeEventListener('input', onInput)
      }
    },
  })
}

function item(member: Member, self: Member | null): HTMLLIElement {
  const entry = document.createElement('li')
  entry.className = 'friends__item'
  if (member.id === self?.id) entry.classList.add('friends__item--self')

  const avatar = document.createElement('span')
  avatar.className = 'friends__avatar'
  avatar.setAttribute('aria-hidden', 'true')
  avatar.textContent = member.name.slice(0, 1)
  avatar.style.background = hueFor(member.id)

  const name = document.createElement('span')
  name.className = 'friends__name'
  name.textContent = member.name

  const meta = document.createElement('span')
  meta.className = 'friends__meta'
  meta.textContent = member.id === self?.id ? '나' : '접속 중'

  entry.append(avatar, name, meta)
  return entry
}

function hueFor(id: string): string {
  let hash = 0
  for (const character of id) hash = (hash * 31 + (character.codePointAt(0) ?? 0)) % 360
  return `hsl(${hash} 70% 62%)`
}
