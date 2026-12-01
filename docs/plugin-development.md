# 플러그인 개발

EchoChat의 플러그인은 앱 전체를 다시 패키징하지 않고 하나만 따로 빌드할 수 있습니다. 이 문서는
`plugin.config.json`으로 소스를 정의하고, `pnpm build:plugin`으로 zip을 만든 뒤, 서버나 설정 화면에서
불러오는 과정을 설명합니다.

- **서버 플러그인**: 라우터, 히스토리 같은 서버 서비스를 등록합니다.
- **클라이언트 플러그인**: 메인 채팅 뷰(`view`)나 좌/우 도크 패널(`panel`)을 붙입니다.
- 두 엔트리를 함께 가진 패키지도 만들 수 있습니다.

바로 실행해 보려면 [`examples/hello-panel`](../examples/hello-panel/README.md)을 사용하세요.

## 빠른 시작

```sh
pnpm install
pnpm build:plugin examples/hello-panel
```

`examples/hello-panel/dist/hello-panel-0.1.0.zip`이 만들어집니다. `--out`으로 위치를 바꿀 수 있습니다.

```sh
pnpm build:plugin examples/hello-panel --out plugins_repo
```

출력 위치가 `plugins_repo/`라면 서버를 다시 시작한 뒤 헤더의 톱니바퀴를 열고 `hello-panel`의
`불러오기`를 누르면 오른쪽 도크에 패널이 붙습니다. `echochat.config.json`의 `plugins`에 zip 경로를
직접 넣어 부팅 시 자동으로 켤 수도 있습니다.

```json
"plugins": [
  "history-memory",
  "router-echo",
  "plugins_repo/echochat-0.1.0.zip",
  "plugins_repo/hello-panel-0.1.0.zip"
]
```

## 플러그인 디렉터리

예제 구조를 그대로 복사해 시작하는 것이 가장 빠릅니다.

```
my-plugin/
  plugin.config.json    소스 설정 (빌드 입력)
  src/
    client.ts           브라우저 엔트리 (선택)
    client.css          클라이언트 스타일 (선택)
    server.ts           서버 엔트리 (선택)
  dist/                 빌드 산출물 (기본값, 커밋하지 않음)
```

`pnpm build:plugin <plugin-dir>`은 다음 순서로 동작합니다.

1. `<plugin-dir>/plugin.config.json`을 읽고 검증합니다.
2. 엔트리를 esbuild로 번들해 외부 의존성 없는 ESM 모듈로 만듭니다.
3. 스타일시트를 번들 없이 그대로 복사합니다.
4. `plugin.json`, `package.json`, `README.md`를 생성해 `<name>-<version>.zip`으로 묶습니다.
5. `<plugin-dir>/.build` 작업 디렉터리를 지웁니다. 빌드가 실패해도 정리합니다.

## plugin.config.json

| 키 | 필수 | 설명 |
| --- | --- | --- |
| `name` | 예 | 런타임 이름. `^[a-z0-9][a-z0-9-]{1,63}$` |
| `version` | 예 | 패키지 버전. `1.2.3` 형식 |
| `description` | 예 | 한 줄 설명. zip의 `plugin.json`과 `README.md`에 들어감 |
| `client` | 아니오 | 브라우저 엔트리 경로. 기본 export는 설치 함수 |
| `server` | 아니오 | Node 엔트리 경로. 기본 export는 `(config) => Plugin` 팩토리 |
| `kind` | 아니오 | 클라이언트 UI 종류. `view` 또는 `panel`, 생략하면 패널 |
| `styles` | 아니오 | 클라이언트 스타일시트 경로 배열. 최대 20개, `.css`만 |
| `outDir` | 아니오 | 출력 디렉터리. 생략하면 `<plugin-dir>/dist` |

```json
{
  "name": "hello-panel",
  "version": "0.1.0",
  "description": "접속자 수와 인사 버튼을 보여주는 예제 패널 플러그인입니다.",
  "kind": "panel",
  "client": "src/client.ts",
  "styles": ["src/client.css"],
  "outDir": "dist"
}
```

- `server`와 `client` 중 최소 하나는 있어야 합니다.
- `kind`와 `styles`는 `client`가 있을 때만 쓸 수 있습니다.
- 경로는 모두 플러그인 디렉터리 기준 상대 경로이며, 디렉터리 밖으로 나갈 수 없습니다.
- 정의되지 않은 키는 오타를 잡기 위해 거부합니다.
- `apiVersion`은 빌더가 현재 값(`1`)으로 채우므로 설정에 쓰지 않습니다.

`name`과 `version`은 런타임 로더가 zip의 `plugin.json`을 검증할 때와 같은 규칙입니다. 이름이 바뀌면
설정과 카탈로그에서도 같은 이름을 써야 하고, 버전이 바뀌면 `.echochat/plugins/`의 추출 경로도 바뀝니다.

## 빌드 CLI

```sh
pnpm build:plugin <plugin-dir> [--out <dir>]
```

| 옵션 | 설명 |
| --- | --- |
| `--out <dir>` | zip을 쓸 디렉터리. 현재 디렉터리 기준 |
| `--out=<dir>` | 같은 옵션의 `=` 표기 |
| `-h`, `--help` | 사용법 출력 |

`--out`이 없으면 `plugin.config.json`의 `outDir`, 그것도 없으면 `<plugin-dir>/dist`를 씁니다.
디렉터리는 없으면 만들고, 같은 이름의 zip은 덮어씁니다.

```
built hello-panel-0.1.0.zip (2.3 KiB)
out C:\Users\me\work\chat-app-ext-arch\examples\hello-panel\dist
```

카탈로그 전체를 다시 만들 때는 `pnpm pack:plugins`를 씁니다. 두 명령은 같은 빌더
(`scripts/plugin-builder.ts`)를 사용하므로 zip 구조와 매니페스트가 같습니다.

## 클라이언트 플러그인

브라우저 엔트리의 기본 export는 설치 함수입니다. 설치 함수는 호스트 API를 받고, 선택적으로 정리
함수를 반환합니다.

```ts
import type { ChatClientApi } from '../../../src/core/client-plugin.ts'

export default function install(api: ChatClientApi): (() => void) | void {
  api.mountPanel({
    id: 'my-panel',
    title: '내 패널',
    side: 'right',
    render(body) {
      const draw = (): void => {
        body.textContent = `${api.getMembers().length}명 접속 중`
      }
      const unsubscribe = api.onMembers(draw)
      draw()
      return unsubscribe
    },
  })
}
```

- `mountPanel`은 좌/우 도크에 패널을 붙입니다. `side`를 생략하면 오른쪽이고, 사용자가 헤더의 `⇄`로
  옮긴 위치가 `localStorage`에 패널 id별로 기억됩니다.
- `mountView`는 메인 채팅 영역을 차지합니다. **한 번에 하나만** 마운트할 수 있고, 다른 뷰가 이미
  있으면 오류가 납니다.
- `render`가 반환한 함수는 뷰나 패널이 제거될 때 실행됩니다. `onMembers`/`onMessages`/`onConnection`이
  돌려주는 구독 해제 함수도 정리에 쓸 수 있습니다.
- 설치 함수가 반환한 함수는 설정에서 플러그인을 내릴 때 실행됩니다.
- `mountPanel`/`mountView`와 API로 만든 구독은 관리자가 추적하므로 직접 해제하지 않아도 됩니다.

### 호스트 API

| 메서드 | 설명 |
| --- | --- |
| `getSelf()` | 현재 참여자. 서버가 인사하기 전에는 `null` |
| `getMembers()` / `onMembers(listener)` | 접속 중인 참여자 목록과 변경 구독 |
| `getMessages()` / `onMessages(listener)` | 받은 메시지(오래된 것부터)와 변경 구독 |
| `sendMessage(text)` | 메시지 전송. 연결이 끊겼거나 빈 문자열·길이 초과면 `false` |
| `isConnected()` / `onConnection(listener)` | 연결 상태와 변경 구독 |
| `getMaxTextLength()` | 서버가 허용하는 한 메시지 최대 길이 |
| `mountPanel(options)` | 도크 패널 마운트. `remove()`/`setSide()` 핸들 반환 |
| `mountView(options)` | 메인 채팅 뷰 마운트. `remove()` 핸들 반환 |
| `getPlugins()` | 이 탭의 플러그인 목록과 `load`/`unload` 제어 |

`getPlugins().load(name)`은 설치에 실패해도 reject하지 않고 해당 항목의 `error`를 채웁니다. 벤치처럼
다른 플러그인을 켜고 끄는 도구 플러그인에서 씁니다.

클라이언트 패키지에는 서버 서비스가 없습니다. `plugins`에 넣으면 부팅 시 클라이언트 자산만 수집되고,
`pluginCatalog`에만 두면 설정 화면에서 내려간 상태로 나타납니다.

## 서버 플러그인

서버 엔트리의 기본 export는 `(config) => Plugin` 팩토리입니다. `Plugin`은 `name`, 선택적 `requires`,
`apply(context)`를 가집니다.

```ts
import type { Plugin } from '../../../src/core/kernel.ts'
import { createMessage } from '../../../src/core/message.ts'

export default function createMyRouter(): Plugin {
  return {
    name: 'router-my',
    apply(context) {
      context.provide('router', {
        name: 'my',
        route({ message, sender }) {
          return [
            {
              to: sender.id,
              kind: 'echo',
              message: createMessage(sender, `받았어요: ${message.text}`),
            },
          ]
        },
      })
    },
  }
}
```

- `context.provide(name, service)`는 서비스를 등록합니다. 같은 이름을 두 번 제공하면 부팅이 실패합니다.
- `context.effect(dispose)`로 등록한 정리는 플러그인을 내릴 때 역순으로 실행됩니다.
- `context.get(name)`과 `requires`로 다른 플러그인의 서비스를 읽습니다. 필요한 서비스가 없으면
  부팅 시점에 어떤 서비스가 빠졌는지 알려주며 실패합니다.
- 라우터는 보낸 사람의 사본을 직접 전달하는 서버를 대신하지 않습니다. `route`는 **추가로** 누가 무엇을
  받을지만 결정합니다.
- `router`는 정확히 하나의 플러그인이 제공해야 합니다. 없으면 부팅이 실패합니다.

현재 서비스 이름은 `router`와 `history`입니다. 새 서비스를 추가하려면 `src/core/services.ts`의
`ServiceMap`을 확장하고, 제공자와 소비자를 함께 고쳐야 합니다.

## 패키지 내용

빌드 결과 zip에는 다음 파일이 들어갑니다.

| 파일 | 설명 |
| --- | --- |
| `plugin.json` | 로더가 검증하는 매니페스트 (`name`, `version`, `entry`/`client`, `kind`, `styles`, `apiVersion`) |
| `plugin.mjs` | 서버 엔트리 번들 (선언한 경우) |
| `client.mjs` | 브라우저 엔트리 번들 (선언한 경우) |
| `*.css` | 선언한 스타일시트를 그대로 복사 |
| `package.json` | 참고용 메타데이터 |
| `README.md` | 설치 방법과 계약 설명 (생성물) |

두 엔트리 모두 esbuild로 번들되므로 zip을 풀어도 `node_modules`가 필요 없습니다. 서버 번들은 Node 24,
클라이언트 번들은 ES2022 브라우저를 대상으로 합니다.

## 설치와 배포

### 설정에 직접 넣기

`echochat.config.json`의 `plugins` 배열에 zip 경로를 넣고 서버를 다시 시작합니다.

```json
"plugins": ["history-memory", "router-echo", "plugins_repo/hello-panel-0.1.0.zip"]
```

경로는 설정 파일 위치 기준이고, 절대 경로와 `file:` URL도 됩니다. 첫 로드 시
`.echochat/plugins/<name>@<version>/`에 풀리고 그 디렉터리의 엔트리를 import합니다.

### 카탈로그에 넣기

`pluginCatalog`가 가리키는 디렉터리에 zip을 두면 설정 화면의 `불러오기` 목록에 나타납니다.

```json
"pluginCatalog": "plugins_repo"
```

- 카탈로그는 서버 부팅 시 한 번 스캔합니다. zip을 추가·교체한 뒤에는 서버를 다시 시작하세요.
- 카탈로그의 클라이언트 패키지는 `enabled: false`로 시작하고, 설정 화면에서 이 탭에만 켭니다.
- 서버 전용 패키지는 카탈로그에서 검증만 하고 압축을 풀지 않습니다.
- 깨진 zip은 부팅을 막지 않고 경고로 보고됩니다.
- 설정에 넣은 패키지가 카탈로그의 같은 이름보다 우선합니다.

### 로더가 거부하는 것

로더는 import 전에 다음을 검사합니다. 빌드한 zip이 거부되면 서버 로그의 패키지 경로와 사유를 보세요.

- `plugin.json` 누락 또는 JSON 오류
- `name`/`version` 형식 위반
- `apiVersion` 불일치 (현재 `1`)
- `entry`/`client`가 모두 없음
- 선언한 엔트리나 스타일 파일이 zip에 없음
- `..`나 절대 경로가 들어간 항목 (zip slip)
- 압축 파일 8 MiB, 풀린 크기 16 MiB, 항목 200개, 스타일 20개 초과

## 타입 사용

`ChatClientApi`, `Plugin`, `Member` 같은 타입은 저장소의 소스에서 가져옵니다.

```ts
import type { ChatClientApi } from '../../../src/core/client-plugin.ts'
```

- `import type`은 esbuild가 지우므로 번들에 저장소 경로가 남지 않습니다. 예제 플러그인이 이 방식을 씁니다.
- 저장소 밖에서 개발한다면 타입 파일을 복사하거나 `tsconfig.json`의 `paths`로 소스 위치를 잡아 주세요.
- 타입은 편집용입니다. 런타임 계약은 zip의 `plugin.json`과 기본 export 모양입니다.

## 제약과 주의

- 클라이언트 뷰는 한 번에 하나만 마운트됩니다. 다른 뷰를 쓰려면 기존 뷰를 먼저 내리세요.
- 스타일은 번들하지 않고 그대로 복사합니다. `@import` 같은 상대 경로는 zip 안의 파일 기준으로
  해석되므로, 필요한 파일을 모두 `styles`에 선언하거나 한 파일에 합치세요.
- 패널과 뷰의 DOM 클래스는 다른 플러그인과 겹치지 않게 접두사를 붙이세요.
- 같은 이름·버전으로 다시 빌드하면 추출 디렉터리를 덮어씁니다. 브라우저는 이미 import한 모듈을
  캐시하므로, 코드를 바꾼 뒤에는 새로고침하거나 `version`을 올리는 편이 확실합니다.
- 서버 플러그인은 부팅 시 로드됩니다. 설정 화면에서는 클라이언트 플러그인만 켜고 끌 수 있습니다.
- 플러그인 저장소 안에서 빌드한다면 `dist/`와 `.build/`를 `.gitignore`에 추가하세요.

## 트러블슈팅

| 증상 | 확인할 것 |
| --- | --- |
| `build:plugin failed: Cannot read ...plugin.config.json` | 플러그인 디렉터리 경로와 파일 이름 |
| `"name" must match ...` | 소문자·숫자·하이픈만, 2자 이상 |
| `"kind" requires a "client" entry` | `client`를 추가하거나 `kind`를 지움 |
| `must stay inside the plugin directory` | `..`나 절대 경로를 상대 경로로 바꿈 |
| esbuild가 엔트리를 찾지 못함 | `client`/`server` 경로가 실제 파일과 일치하는지 |
| 설정 화면 목록에 없음 | zip에 `client`가 있는지, `pluginCatalog` 경로가 맞는지, 서버를 다시 시작했는지 |
| `이미 설치되어 있습니다` 오류 | 다른 뷰를 먼저 내림 |
| 패널이 안 보임 | `kind`가 `panel`인지, 도크가 접혀 있지 않은지, 설치 오류가 목록에 있는지 |
| 스타일이 적용되지 않음 | `styles`에 파일을 선언했는지, 선택자가 실제 DOM 클래스와 맞는지 |
| 이전 코드가 계속 동작 | 새로고침 또는 `version` 증가 |

## 더 보기

- [README](../README.md): 앱 실행, 내장 플러그인, 설정과 런타임 로드/언로드
- [hello-panel 예제](../examples/hello-panel/README.md): 패널 플러그인 전체 예제
- `src/plugins/package.ts`: 매니페스트 검증과 zip 로딩 규칙
- `src/plugins/catalog.ts`: 카탈로그 패키지 목록과 버전
- `scripts/plugin-builder.ts`: 번들·매니페스트·README 생성
