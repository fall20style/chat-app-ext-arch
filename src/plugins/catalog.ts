/**
 * Metadata for one distributable plugin package.
 *
 * `pnpm pack:plugins` bundles each entry into a self-contained ESM module and
 * writes `plugins_repo/<name>-<version>.zip`. A package may ship a server
 * plugin (`entry`), a browser plugin (`client`), or both.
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
    name: 'friends-list',
    version: '0.1.0',
    description: '접속 중인 친구 목록을 좌/우 도크에 붙이는 클라이언트 플러그인입니다.',
    client: 'src/plugins/friends-list.client.ts',
    styles: ['src/plugins/friends-list.client.css'],
  },
  {
    name: 'notes',
    version: '0.1.0',
    description: '브라우저에 저장되는 메모 패널입니다. 카탈로그에만 있어 설정에서 직접 불러옵니다.',
    client: 'src/plugins/notes.client.ts',
    styles: ['src/plugins/notes.client.css'],
  },
]
