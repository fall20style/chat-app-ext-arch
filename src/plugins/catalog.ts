/**
 * Metadata for one distributable plugin package.
 *
 * `pnpm pack:plugins` bundles each entry into a self-contained ESM module and
 * writes `plugins_repo/<name>-<version>.zip`.
 */
export interface PluginPackage {
  /** Runtime plugin name; must match the built-in catalog when one exists. */
  name: string
  version: string
  description: string
  /** Source entry, relative to the project root. */
  entry: string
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
]
