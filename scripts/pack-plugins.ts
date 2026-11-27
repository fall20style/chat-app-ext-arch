import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { strToU8, zipSync } from 'fflate'
import { PLUGIN_PACKAGES, type PluginPackage } from '../src/plugins/catalog.ts'
import { PACKAGE_API_VERSION } from '../src/plugins/package.ts'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const OUT_DIR = join(ROOT, 'plugins_repo')
const WORK_DIR = join(ROOT, '.echochat', 'pack')

interface BuiltPackage {
  fileName: string
  bytes: number
}

/**
 * Bundle every catalog entry into a self-contained ESM module and write one
 * zip per plugin into `plugins_repo/`.
 */
async function main(): Promise<void> {
  await mkdir(OUT_DIR, { recursive: true })
  await rm(WORK_DIR, { recursive: true, force: true })

  const built: BuiltPackage[] = []
  for (const pkg of PLUGIN_PACKAGES) {
    const outfile = join(WORK_DIR, pkg.name, 'plugin.mjs')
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

    const fileName = `${pkg.name}-${pkg.version}.zip`
    const archive = zipSync(
      {
        'plugin.json': strToU8(`${JSON.stringify(manifestFor(pkg), null, 2)}\n`),
        'package.json': strToU8(`${JSON.stringify(packageJsonFor(pkg), null, 2)}\n`),
        'plugin.mjs': await readFile(outfile),
        'README.md': strToU8(packageReadme(pkg, fileName)),
      },
      { level: 9 },
    )
    await writeFile(join(OUT_DIR, fileName), archive)
    built.push({ fileName, bytes: archive.byteLength })
    console.log(`packed ${fileName} (${formatBytes(archive.byteLength)})`)
  }

  await writeFile(join(OUT_DIR, 'README.md'), indexReadme(built))
  await rm(WORK_DIR, { recursive: true, force: true })
  console.log(`wrote ${built.length} package(s) to plugins_repo/`)
}

function manifestFor(pkg: PluginPackage): Record<string, unknown> {
  return {
    name: pkg.name,
    version: pkg.version,
    description: pkg.description,
    entry: 'plugin.mjs',
    apiVersion: PACKAGE_API_VERSION,
  }
}

function packageJsonFor(pkg: PluginPackage): Record<string, unknown> {
  return {
    name: `@echochat/plugin-${pkg.name}`,
    version: pkg.version,
    description: pkg.description,
    type: 'module',
    main: 'plugin.mjs',
  }
}

function packageReadme(pkg: PluginPackage, fileName: string): string {
  return `# ${pkg.name} ${pkg.version}

${pkg.description}

## 설치

\`echochat.config.json\`의 \`plugins\` 배열에 이 zip 경로를 추가하고 서버를 다시 시작합니다.

\`\`\`json
"plugins": ["history-memory", "plugins_repo/${fileName}"]
\`\`\`

첫 실행 시 압축이 풀려 \`.echochat/plugins/${pkg.name}@${pkg.version}/\`에서 로드됩니다.

## 내용

| 파일 | 설명 |
| --- | --- |
| \`plugin.json\` | 이름, 버전, 엔트리, API 버전 |
| \`plugin.mjs\` | esbuild로 번들된 ESM 모듈 |
| \`package.json\` | 참고용 패키지 메타데이터 |
| \`README.md\` | 이 문서 |

## 계약

기본 export는 \`(config) => Plugin\` 팩토리입니다. \`apply(context)\`에서 필요한 서비스를
\`context.provide\`로 등록하고, \`context.effect\`로 등록한 정리는 플러그인 해제 시 역순으로 실행됩니다.

- API 버전: ${PACKAGE_API_VERSION}
- 런타임: Node.js 24 이상 (ESM)
`
}

function indexReadme(built: readonly BuiltPackage[]): string {
  const rows = built
    .map((entry) => `| \`${entry.fileName}\` | ${formatBytes(entry.bytes)} |`)
    .join('\n')
  return `# plugins_repo

\`pnpm pack:plugins\`가 생성한 플러그인 패키지 모음입니다. 각 zip은 \`plugin.json\`과 번들된 \`plugin.mjs\`를
담고 있어 별도 의존성 없이 로드됩니다.

| 패키지 | 크기 |
| --- | --- |
${rows}

## 사용

\`echochat.config.json\`의 \`plugins\`에 zip 경로를 그대로 넣습니다.

\`\`\`json
"plugins": ["history-memory", "plugins_repo/router-echo-0.1.0.zip"]
\`\`\`

내장 이름(\`router-echo\`)과 zip 경로는 같은 플러그인을 가리키므로, 배포본을 쓰려면 경로로 바꾸면 됩니다.
압축은 \`.echochat/plugins/<name>@<version>/\`에 풀립니다.

## 다시 만들기

\`\`\`sh
pnpm pack:plugins
\`\`\`

패키지 목록과 버전은 \`src/plugins/catalog.ts\`에서 관리합니다. 이 파일은 생성물이므로 직접 수정하지 마세요.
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
