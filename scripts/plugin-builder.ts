import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { build } from 'esbuild'
import { strToU8, zipSync } from 'fflate'
import type { PluginKind } from '../src/core/client-plugin.ts'
import { PACKAGE_API_VERSION } from '../src/plugins/package.ts'

/** Bundle file name of a server entry inside the archive. */
export const SERVER_BUNDLE = 'plugin.mjs'

/** Bundle file name of a browser entry inside the archive. */
export const CLIENT_BUNDLE = 'client.mjs'

/** One plugin to bundle, with absolute source paths. */
export interface PluginBuildSpec {
  /** Runtime name; must match `^[a-z0-9][a-z0-9-]{1,63}$`. */
  name: string
  /** Package version; must match `^\d+\.\d+\.\d+$`. */
  version: string
  description: string
  /** UI a client entry contributes; defaults to `panel` when omitted. */
  kind?: PluginKind
  /** Absolute path to the Node entry whose default export is a plugin factory. */
  server?: string
  /** Absolute path to the browser entry whose default export is an install function. */
  client?: string
  /** Absolute paths to stylesheets copied beside the client bundle. */
  styles?: readonly string[]
}

/** Output locations for one bundle. */
export interface PluginBuildOptions {
  /** Scratch directory for the bundles before they are zipped. */
  workDir: string
  /** Directory the finished `<name>-<version>.zip` is written to. */
  outDir: string
}

/** A finished plugin archive. */
export interface BuiltPlugin {
  name: string
  version: string
  fileName: string
  bytes: number
  hasServer: boolean
  hasClient: boolean
  kind?: PluginKind
  manifest: Record<string, unknown>
}

/**
 * Bundle one plugin and write its zip archive.
 *
 * Both entries are bundled self-contained so the archive needs no installed
 * dependencies: the server entry builds for Node and the browser entry builds
 * for the browser. Stylesheets are copied under their base names and listed in
 * `plugin.json`.
 *
 * @throws when no entry is declared, when `kind` or `styles` appear without a
 * client entry, or when two stylesheets share a base name.
 */
export async function buildPluginZip(
  spec: PluginBuildSpec,
  options: PluginBuildOptions,
): Promise<BuiltPlugin> {
  if (spec.server === undefined && spec.client === undefined) {
    throw new Error(`plugin "${spec.name}" declares neither "server" nor "client"`)
  }
  if (spec.kind !== undefined && spec.client === undefined) {
    throw new Error(`plugin "${spec.name}" declares "kind" without a "client" entry`)
  }
  if ((spec.styles?.length ?? 0) > 0 && spec.client === undefined) {
    throw new Error(`plugin "${spec.name}" declares "styles" without a "client" entry`)
  }

  const files: Record<string, Uint8Array> = {}

  if (spec.server !== undefined) {
    const outfile = join(options.workDir, SERVER_BUNDLE)
    await build({
      entryPoints: [spec.server],
      outfile,
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'node24',
      legalComments: 'none',
      logLevel: 'warning',
    })
    files[SERVER_BUNDLE] = await readFile(outfile)
  }

  if (spec.client !== undefined) {
    const outfile = join(options.workDir, CLIENT_BUNDLE)
    await build({
      entryPoints: [spec.client],
      outfile,
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      legalComments: 'none',
      logLevel: 'warning',
    })
    files[CLIENT_BUNDLE] = await readFile(outfile)
  }

  const styleNames = await copyStyles(spec, files)
  const fileName = `${spec.name}-${spec.version}.zip`
  const manifest = manifestFor(spec, styleNames)

  const archive = zipSync(
    {
      'plugin.json': strToU8(`${JSON.stringify(manifest, null, 2)}\n`),
      'package.json': strToU8(`${JSON.stringify(packageJsonFor(spec, manifest), null, 2)}\n`),
      ...files,
      'README.md': strToU8(packageReadme(spec, fileName, manifest)),
    },
    { level: 9 },
  )

  await mkdir(options.outDir, { recursive: true })
  await writeFile(join(options.outDir, fileName), archive)

  return {
    name: spec.name,
    version: spec.version,
    fileName,
    bytes: archive.byteLength,
    hasServer: spec.server !== undefined,
    hasClient: spec.client !== undefined,
    ...(spec.kind === undefined ? {} : { kind: spec.kind }),
    manifest,
  }
}

/** Copy each declared stylesheet under its base name and return those names. */
async function copyStyles(
  spec: PluginBuildSpec,
  files: Record<string, Uint8Array>,
): Promise<string[]> {
  const names: string[] = []
  for (const source of spec.styles ?? []) {
    const name = basename(source)
    if (names.includes(name)) {
      throw new Error(`plugin "${spec.name}" declares two stylesheets named "${name}"`)
    }
    files[name] = await readFile(source)
    names.push(name)
  }
  return names
}

function manifestFor(
  spec: PluginBuildSpec,
  styleNames: readonly string[],
): Record<string, unknown> {
  const manifest: Record<string, unknown> = {
    name: spec.name,
    version: spec.version,
    description: spec.description,
    apiVersion: PACKAGE_API_VERSION,
  }
  if (spec.server !== undefined) manifest['entry'] = SERVER_BUNDLE
  if (spec.client !== undefined) manifest['client'] = CLIENT_BUNDLE
  if (spec.kind !== undefined) manifest['kind'] = spec.kind
  if (styleNames.length > 0) manifest['styles'] = [...styleNames]
  return manifest
}

function packageJsonFor(
  spec: PluginBuildSpec,
  manifest: Record<string, unknown>,
): Record<string, unknown> {
  const packageJson: Record<string, unknown> = {
    name: `@echochat/plugin-${spec.name}`,
    version: spec.version,
    description: spec.description,
    type: 'module',
  }
  if (manifest['entry'] === SERVER_BUNDLE) packageJson['main'] = SERVER_BUNDLE
  if (manifest['client'] === CLIENT_BUNDLE) packageJson['browser'] = CLIENT_BUNDLE
  return packageJson
}

function packageReadme(
  spec: PluginBuildSpec,
  fileName: string,
  manifest: Record<string, unknown>,
): string {
  const rows = [
    manifest['client'] === CLIENT_BUNDLE
      ? '| `plugin.json` | 이름, 버전, 엔트리, UI 종류, API 버전 |'
      : '| `plugin.json` | 이름, 버전, 엔트리, API 버전 |',
    '| `package.json` | 참고용 패키지 메타데이터 |',
    '| `README.md` | 이 문서 |',
  ]
  if (manifest['entry'] === SERVER_BUNDLE) {
    rows.push('| `plugin.mjs` | 서버용 esbuild ESM 번들 |')
  }
  if (manifest['client'] === CLIENT_BUNDLE) {
    rows.push('| `client.mjs` | 브라우저용 esbuild ESM 번들 |')
  }
  for (const style of (manifest['styles'] as string[] | undefined) ?? []) {
    rows.push(`| \`${style}\` | 클라이언트 패널 스타일시트 |`)
  }

  const sections: string[] = []
  if (manifest['entry'] === SERVER_BUNDLE) {
    sections.push(`## 서버 계약

기본 export는 \`(config) => Plugin\` 팩토리입니다. \`apply(context)\`에서 필요한 서비스를
\`context.provide\`로 등록하고, \`context.effect\`로 등록한 정리는 플러그인 해제 시 역순으로 실행됩니다.`)
  }
  if (manifest['client'] === CLIENT_BUNDLE) {
    sections.push(`## 클라이언트 계약

\`client.mjs\`의 기본 export는 \`(api) => void | cleanup\` 설치 함수입니다. 메인 채팅 영역은
\`api.mountView({ id, render })\`로, 좌/우 도크 패널은 \`api.mountPanel({ id, title, side, render })\`로 붙입니다.
\`plugin.json\`의 \`kind\`는 둘 중 무엇인지(\`view\` 또는 \`panel\`, 생략 시 \`panel\`)를 정합니다.
뷰는 한 번에 하나만 마운트되며, 메시지는 \`getMessages\`/\`onMessages\`/\`sendMessage\`, 접속자는
\`getMembers\`/\`onMembers\`로 읽고 구독합니다. 다른 플러그인을 켜고 끄려면 \`api.getPlugins()\`의
\`list\`/\`load\`/\`unload\`를 씁니다. 설정 화면에서 내리면 뷰·패널·구독·스타일이 함께 정리되며,
반환한 정리 함수도 실행됩니다.`)
  }

  return `# ${spec.name} ${spec.version}

${spec.description}

## 설치

\`echochat.config.json\`의 \`plugins\` 배열에 이 zip 경로를 추가하고 서버를 다시 시작합니다.

\`\`\`json
"plugins": ["history-memory", "plugins_repo/${fileName}"]
\`\`\`

첫 실행 시 압축이 풀려 \`.echochat/plugins/${spec.name}@${spec.version}/\`에서 로드됩니다.
클라이언트 엔트리는 서버가 \`/plugins/${spec.name}@${spec.version}/\`로 서빙합니다.

## 내용

| 파일 | 설명 |
| --- | --- |
${rows.join('\n')}

${sections.join('\n\n')}

- API 버전: ${PACKAGE_API_VERSION}
- 런타임: Node.js 24 이상 (서버), 최신 브라우저 (클라이언트)
`
}

/** Render a byte count for build logs. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  return `${(bytes / 1024).toFixed(1)} KiB`
}
