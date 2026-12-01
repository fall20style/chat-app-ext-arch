import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PLUGIN_PACKAGES } from '../src/plugins/catalog.ts'
import { buildPluginZip, formatBytes, type BuiltPlugin } from './plugin-builder.ts'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const OUT_DIR = join(ROOT, 'plugins_repo')
const WORK_DIR = join(ROOT, '.echochat', 'pack')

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

  const built: BuiltPlugin[] = []
  try {
    for (const pkg of PLUGIN_PACKAGES) {
      const result = await buildPluginZip(
        {
          name: pkg.name,
          version: pkg.version,
          description: pkg.description,
          ...(pkg.kind === undefined ? {} : { kind: pkg.kind }),
          ...(pkg.entry === undefined ? {} : { server: join(ROOT, pkg.entry) }),
          ...(pkg.client === undefined ? {} : { client: join(ROOT, pkg.client) }),
          styles: (pkg.styles ?? []).map((style) => join(ROOT, style)),
        },
        { workDir: join(WORK_DIR, pkg.name), outDir: OUT_DIR },
      )
      built.push(result)
      console.log(`packed ${result.fileName} (${formatBytes(result.bytes)})`)
    }

    await writeFile(join(OUT_DIR, 'README.md'), indexReadme(built))
  } finally {
    await rm(WORK_DIR, { recursive: true, force: true })
  }

  console.log(`wrote ${built.length} package(s) to plugins_repo/`)
}

function indexReadme(built: readonly BuiltPlugin[]): string {
  const rows = built
    .map((entry) => {
      const kind = entry.hasServer && entry.hasClient
        ? '서버 + 클라이언트'
        : entry.hasClient
          ? `클라이언트 (${entry.kind === 'view' ? '뷰' : '패널'})`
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

main().catch((error: unknown) => {
  console.error(`pack:plugins failed: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
