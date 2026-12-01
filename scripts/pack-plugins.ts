import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { strToU8, zipSync } from 'fflate'
import { PLUGIN_PACKAGES, type PluginPackage } from '../src/plugins/catalog.ts'
import { PACKAGE_API_VERSION } from '../src/plugins/package.ts'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const OUT_DIR = join(ROOT, 'plugins_repo')
const WORK_DIR = join(ROOT, '.echochat', 'pack')

const SERVER_BUNDLE = 'plugin.mjs'
const CLIENT_BUNDLE = 'client.mjs'

interface BuiltPackage {
  fileName: string
  bytes: number
  hasServer: boolean
  hasClient: boolean
  clientKind?: PluginPackage['kind']
}

/**
 * Bundle every catalog entry into a self-contained ESM module and write one
 * zip per plugin into `plugins_repo/`.
 *
 * Server entries build for Node and become `plugin.mjs`; browser entries build
 * for the browser and become `client.mjs`. Stylesheets are copied beside the
 * client bundle and listed in `plugin.json`.
 */
async function main(): Promise<void> {
  await mkdir(OUT_DIR, { recursive: true })
  await rm(WORK_DIR, { recursive: true, force: true })

  const built: BuiltPackage[] = []
  for (const pkg of PLUGIN_PACKAGES) {
    const workDir = join(WORK_DIR, pkg.name)
    const files: Record<string, Uint8Array> = {}

    if (pkg.entry) {
      const outfile = join(workDir, SERVER_BUNDLE)
      await build({
        entryPoints: [join(ROOT, pkg.entry)],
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

    if (pkg.client) {
      const outfile = join(workDir, CLIENT_BUNDLE)
      await build({
        entryPoints: [join(ROOT, pkg.client)],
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

    const styleNames = await copyStyles(pkg, workDir, files)
    const fileName = `${pkg.name}-${pkg.version}.zip`
    const manifest = manifestFor(pkg, styleNames)

    const archive = zipSync(
      {
        'plugin.json': strToU8(`${JSON.stringify(manifest, null, 2)}\n`),
        'package.json': strToU8(`${JSON.stringify(packageJsonFor(pkg, manifest), null, 2)}\n`),
        ...files,
        'README.md': strToU8(packageReadme(pkg, fileName, manifest)),
      },
      { level: 9 },
    )
    await writeFile(join(OUT_DIR, fileName), archive)
    built.push({
      fileName,
      bytes: archive.byteLength,
      hasServer: pkg.entry !== undefined,
      hasClient: pkg.client !== undefined,
      ...(pkg.kind === undefined ? {} : { clientKind: pkg.kind }),
    })
    console.log(`packed ${fileName} (${formatBytes(archive.byteLength)})`)
  }

  await writeFile(join(OUT_DIR, 'README.md'), indexReadme(built))
  await rm(WORK_DIR, { recursive: true, force: true })
  console.log(`wrote ${built.length} package(s) to plugins_repo/`)
}

/** Copy each declared stylesheet into the archive under its file name. */
async function copyStyles(
  pkg: PluginPackage,
  workDir: string,
  files: Record<string, Uint8Array>,
): Promise<string[]> {
  const names: string[] = []
  for (const source of pkg.styles ?? []) {
    const name = basename(source)
    if (names.includes(name)) {
      throw new Error(`plugin "${pkg.name}" declares two stylesheets named "${name}"`)
    }
    const bytes = await readFile(join(ROOT, source))
    await mkdir(workDir, { recursive: true })
    await writeFile(join(workDir, name), bytes)
    files[name] = bytes
    names.push(name)
  }
  return names
}

function manifestFor(pkg: PluginPackage, styleNames: readonly string[]): Record<string, unknown> {
  const manifest: Record<string, unknown> = {
    name: pkg.name,
    version: pkg.version,
    description: pkg.description,
    apiVersion: PACKAGE_API_VERSION,
  }
  if (pkg.entry) manifest['entry'] = SERVER_BUNDLE
  if (pkg.client) manifest['client'] = CLIENT_BUNDLE
  if (pkg.kind) manifest['kind'] = pkg.kind
  if (styleNames.length > 0) manifest['styles'] = [...styleNames]
  return manifest
}

function packageJsonFor(pkg: PluginPackage, manifest: Record<string, unknown>): Record<string, unknown> {
  const packageJson: Record<string, unknown> = {
    name: `@echochat/plugin-${pkg.name}`,
    version: pkg.version,
    description: pkg.description,
    type: 'module',
  }
  if (manifest['entry'] === SERVER_BUNDLE) packageJson['main'] = SERVER_BUNDLE
  if (manifest['client'] === CLIENT_BUNDLE) packageJson['browser'] = CLIENT_BUNDLE
  return packageJson
}

function packageReadme(
  pkg: PluginPackage,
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

  return `# ${pkg.name} ${pkg.version}

${pkg.description}

## 설치

\`echochat.config.json\`의 \`plugins\` 배열에 이 zip 경로를 추가하고 서버를 다시 시작합니다.

\`\`\`json
"plugins": ["history-memory", "plugins_repo/${fileName}"]
\`\`\`

첫 실행 시 압축이 풀려 \`.echochat/plugins/${pkg.name}@${pkg.version}/\`에서 로드됩니다.
클라이언트 엔트리는 서버가 \`/plugins/${pkg.name}@${pkg.version}/\`로 서빙합니다.

## 내용

| 파일 | 설명 |
| --- | --- |
${rows.join('\n')}

${sections.join('\n\n')}

- API 버전: ${PACKAGE_API_VERSION}
- 런타임: Node.js 24 이상 (서버), 최신 브라우저 (클라이언트)
`
}

function indexReadme(built: readonly BuiltPackage[]): string {
  const rows = built
    .map((entry) => {
      const kind = entry.hasServer && entry.hasClient
        ? '서버 + 클라이언트'
        : entry.hasClient
          ? `클라이언트 (${entry.clientKind === 'view' ? '뷰' : '패널'})`
          : '서버'
      return `| \`${entry.fileName}\` | ${kind} | ${formatBytes(entry.bytes)} |`
    })
    .join('\n')
  return `# plugins_repo

\`pnpm pack:plugins\`가 생성한 플러그인 패키지 모음입니다. 각 zip은 \`plugin.json\`과 번들된 ESM 모듈을
담고 있어 별도 의존성 없이 로드됩니다.

| 패키지 | 종류 | 크기 |
| --- | --- | --- |
${rows}

클라이언트 패키지의 \`kind\`는 \`view\`(메인 채팅 영역) 또는 \`panel\`(좌/우 도크)입니다.
\`kind\`가 없는 클라이언트 패키지는 패널로 취급됩니다.

## 사용

\`echochat.config.json\`의 \`plugins\`에 zip 경로를 그대로 넣습니다.

\`\`\`json
"plugins": ["history-memory", "plugins_repo/router-echo-0.1.0.zip", "plugins_repo/friends-list-0.1.0.zip"]
\`\`\`

내장 이름(\`router-echo\`)과 zip 경로는 같은 플러그인을 가리키므로, 배포본을 쓰려면 경로로 바꾸면 됩니다.
압축은 \`.echochat/plugins/<name>@<version>/\`에 풀립니다.

클라이언트 플러그인은 서버가 \`/plugins/index.json\`으로 목록을 알려주고, 브라우저가 모듈과 CSS를
동적으로 불러와 뷰나 패널을 붙입니다. \`echochat.config.json\`의 \`pluginCatalog\`가 이 디렉터리를 가리키면
설정에 넣지 않은 클라이언트 zip도 설정 화면의 \`불러오기\` 목록에 나타납니다.

설정 화면에서는 zip을 설정에서 빼지 않고도 이 탭에서만 뷰나 패널을 켜고 끌 수 있습니다.

## 다시 만들기

\`\`\`sh
pnpm pack:plugins
\`\`\`

패키지 목록과 버전은 \`src/plugins/catalog.ts\`에서 관리합니다. 이 README는 생성물이므로 직접 수정하지 마세요.
`
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  return `${(bytes / 1024).toFixed(1)} KiB`
}

main().catch((error: unknown) => {
  console.error(`pack:plugins failed: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
