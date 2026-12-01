import type { PluginKind } from '../core/client-plugin.ts'

/**
 * Metadata for one distributable plugin package.
 *
 * `pnpm pack:plugins` bundles each entry into a self-contained ESM module and
 * writes `plugins_repo/<name>-<version>.zip`. A package may ship a server
 * plugin (`entry`), a browser plugin (`client`), or both. Client packages
 * declare whether they take the chat area (`view`) or dock beside it (`panel`).
 */
export interface PluginPackage {
  /** Runtime plugin name; must match the built-in catalog when one exists. */
  name: string
  version: string
  description: string
  /** Server entry, relative to the project root. */
  entry?: string
  /** Browser entry, relative to the project root. */
  client?: string
  /** UI the browser entry contributes; defaults to `panel`. */
  kind?: PluginKind
  /** Stylesheets shipped with the client entry, relative to the project root. */
  styles?: readonly string[]
}

/** Packages published into `plugins_repo/`. */
export const PLUGIN_PACKAGES: readonly PluginPackage[] = [
  {
    name: 'history-memory',
    version: '0.1.0',
    description: '참여자별 최근 메시지를 메모리에 보관하고 재연결 시 재생합니다.',
    entry: 'src/plugins/history-memory.ts',
  },
  {
    name: 'router-echo',
    version: '0.1.0',
    description: '보낸 사람에게 같은 내용의 Echo 응답을 돌려줍니다.',
    entry: 'src/plugins/router-echo.ts',
  },
  {
    name: 'router-broadcast',
    version: '0.1.0',
    description: '보낸 사람을 제외한 모든 접속자에게 메시지를 전달합니다.',
    entry: 'src/plugins/router-broadcast.ts',
  },
  {
    name: 'echochat',
    version: '0.1.0',
    description: '기본 Echo 채팅 뷰입니다. 다른 채팅 뷰 플러그인과 교체할 수 있습니다.',
    client: 'src/plugins/echochat.client.ts',
    kind: 'view',
    styles: ['src/plugins/echochat.client.css'],
  },
  {
    name: 'friends-list',
    version: '0.1.0',
    description: '접속 중인 친구 목록을 좌/우 도크에 붙이는 클라이언트 플러그인입니다.',
    client: 'src/plugins/friends-list.client.ts',
    kind: 'panel',
    styles: ['src/plugins/friends-list.client.css'],
  },
  {
    name: 'notes',
    version: '0.1.0',
    description: '브라우저에 저장되는 메모 패널입니다. 카탈로그에만 있어 설정에서 직접 불러옵니다.',
    client: 'src/plugins/notes.client.ts',
    kind: 'panel',
    styles: ['src/plugins/notes.client.css'],
  },
  {
    name: 'llm-chat',
    version: '0.1.0',
    description:
      '로컬 LLM과 대화하는 AI 채팅 뷰입니다. EchoChat 뷰와 교체할 수 있고, 로컬 LLM이 없으면 Mock 테스트 모드로 동작합니다.',
    client: 'src/plugins/llm-chat.client.ts',
    kind: 'view',
    styles: ['src/plugins/llm-chat.client.css'],
  },
  {
    name: 'plugin-bench',
    version: '0.1.0',
    description:
      '플러그인을 반복해서 불러오고 내리면서 힙 사용량을 재는 디버그 뷰입니다. 카탈로그에만 있습니다.',
    client: 'src/plugins/plugin-bench.client.ts',
    kind: 'view',
    styles: ['src/plugins/plugin-bench.client.css'],
  },
]
