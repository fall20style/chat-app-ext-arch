# EchoChat

TypeScript로 만든 채팅 앱입니다. 기본 **EchoChat 뷰**는 혼자 메시지를 보내면 Echo가 같은 내용을 돌려주고,
같은 서버를 **라우터 플러그인 교체만으로** 여러 명 채팅으로 바꿀 수 있습니다. 메인 채팅 뷰 자체도
**클라이언트 플러그인 zip**이라 **AI 채팅 뷰(LLM Chat)로 교체**할 수 있고, 친구 목록 패널은 좌/우 도크에 붙습니다.
설정 화면에서는 zip으로 배포된 뷰와 패널을 서버 재시작 없이 **불러오고 내릴 수 있고**,
디버그용 **플러그인 벤치 뷰**로 로드/언로드 메모리도 잴 수 있습니다.
플러그인은 `plugin.config.json`과 `pnpm build:plugin`으로 **하나만 따로 빌드**할 수 있습니다.

- 서버: Node.js + `ws` (WebSocket), 별도 빌드 없이 TypeScript를 그대로 실행
- 클라이언트: TypeScript + DOM, esbuild로 번들
- 의존성: `ws`, `fflate` (+ 개발용 `typescript`, `esbuild`)
- Node.js 24.9 이상 필요

## 실행

```sh
pnpm install
pnpm start        # 클라이언트 빌드 후 http://127.0.0.1:4310
```

개발 중에는 클라이언트 번들 watch와 서버 자동 재시작을 함께 돌립니다.

```sh
pnpm dev
```

| 스크립트 | 하는 일 |
| --- | --- |
| `pnpm start` | 클라이언트 번들 빌드 → 서버 실행 |
| `pnpm dev` | esbuild watch + `node --watch` 서버 |
| `pnpm build:client` | 클라이언트 번들만 빌드 (`public/app.js`) |
| `pnpm watch:client` | 클라이언트 번들 watch |
| `pnpm pack:plugins` | 플러그인 zip을 `plugins_repo/`에 생성 |
| `pnpm build:plugin <dir>` | 플러그인 하나만 빌드해 zip 생성 ([가이드](docs/plugin-development.md)) |
| `pnpm test` | 단위/통합 테스트 (실제 WebSocket 서버 사용) |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm check` | typecheck + test |

## 구조

```
src/
  core/                  공유 계약 (타입, 프로토콜, 커널)
    types.ts             Member, ChatMessage, InboxEntry, Delivery
    services.ts          ServiceMap + MessageRouter / HistoryStore 인터페이스
    kernel.ts            플러그인 커널 (effect, provide, get, dispose)
    protocol.ts          WebSocket 프레임 검증
    client-plugin.ts     클라이언트 플러그인 API (mountView, mountPanel, getPlugins, 메시지/연결)
  plugins/
    history-memory.ts    참여자별 인메모리 히스토리
    router-echo.ts       기본값: 보낸 사람에게 Echo 응답
    router-broadcast.ts  확장 예시: 다른 모든 참여자에게 전달
    echochat.client.ts       기본 Echo 채팅 뷰 (브라우저 엔트리)
    echochat.client.css      채팅 뷰 레이아웃
    friends-list.client.ts   친구 목록 패널 (브라우저 엔트리)
    friends-list.client.css  패널 스타일
    notes.client.ts          메모 패널 (카탈로그 전용 브라우저 엔트리)
    notes.client.css         메모 패널 스타일
    llm-chat.client.ts       로컬 LLM / Mock AI 채팅 뷰 (브라우저 엔트리)
    llm-chat.client.css      AI 채팅 뷰 스타일
    llm-chat.core.ts         AI 채팅 설정, 요청/응답 변환, Mock 응답
    plugin-bench.client.ts   플러그인 로드/언로드 메모리 벤치 뷰 (디버그)
    plugin-bench.client.css  벤치 뷰 스타일
    plugin-bench.core.ts     벤치 샘플 통계, 판정, 리포트 포맷
    catalog.ts           배포 패키지 목록과 버전
    package.ts           zip 매니페스트 검증 + 안전한 압축 해제 + 로드 + 카탈로그 탐색
    index.ts             내장 카탈로그 + 모듈/zip 로더
  server/
    config.ts            echochat.config.json 검증
    server.ts            HTTP 정적 서빙 + WebSocket 세션/전달 + 플러그인 자산
    main.ts              부트스트랩
  client/
    main.ts              연결, 재연결, 메시지 상태, 뷰/패널 호스팅
    docks.ts             좌/우 도크와 패널 위치 기억
    plugins.ts           클라이언트 플러그인 런타임 (종류, load/unload, 스코프 API)
    settings.ts          설정 화면과 플러그인 목록 (뷰/패널 배지)
public/
  index.html, styles.css
plugins_repo/            pnpm pack:plugins가 만든 배포용 zip
examples/
  hello-panel/           단독 빌드 예제 클라이언트 플러그인
    plugin.config.json   이름, 버전, 엔트리, UI 종류, 스타일
    src/client.ts        패널 설치 함수
    src/client.css       패널 스타일
docs/
  plugin-development.md  플러그인 단독 빌드·설치 가이드
scripts/
  plugin-builder.ts      플러그인 번들 + zip 생성 (공용)
  plugin-config.ts       plugin.config.json 검증
  build-plugin.ts        플러그인 하나만 빌드하는 CLI
  pack-plugins.ts        카탈로그 전체를 plugins_repo/에 패킹
  dev.ts                 개발 실행
```

메시지가 흐르는 순서는 항상 같습니다.

```
브라우저 ──send──▶ 서버
                  1. 메시지 생성 (id, 시각, 작성자)
                  2. history.append(보낸 사람, self)   ──▶ history 서비스
                  3. 보낸 사람에게 self 전달
                  4. router.route(...)                 ──▶ router 서비스
                  5. 라우터가 돌려준 Delivery를 각 수신자에게 기록·전달
```

**서버는 "보낸 사람의 사본"을 항상 직접 전달하고, 라우터는 "그 밖에 누가 무엇을 더 받는가"만 결정합니다.**
그래서 라우터를 바꿔도 전달·기록·재연결 로직은 그대로입니다.

## 플러그인 교체

`echochat.config.json`의 `plugins` 배열만 바꾸면 됩니다. 코드는 건드리지 않습니다.

```json
{
  "host": "127.0.0.1",
  "port": 4310,
  "plugins": [
    "history-memory",
    "router-echo",
    "plugins_repo/echochat-0.1.0.zip",
    "plugins_repo/friends-list-0.1.0.zip"
  ],
  "pluginCatalog": "plugins_repo",
  "historyCapacity": 200,
  "messageMaxLength": 4000
}
```

여러 명 채팅으로 전환:

```json
"plugins": ["history-memory", "router-broadcast", "plugins_repo/friends-list-0.1.0.zip"]
```

서버를 다시 시작하고 브라우저 탭을 두 개 열면(`http://127.0.0.1:4310?name=앨리스`, `...?name=밥`)
서로의 메시지가 `broadcast`로 도착합니다. 같은 설정으로 Echo 응답은 사라집니다.

`friends-list` zip을 빼면 친구 패널만 사라지고 채팅은 그대로 동작합니다. UI 확장도 설정만으로 켜고 끌 수 있습니다.
서버를 다시 시작하지 않고 이 탭에서만 잠시 내리려면 헤더의 톱니바퀴(설정)를 여세요.

채팅 뷰를 AI 채팅으로 교체:

```json
"plugins": [
  "history-memory",
  "router-echo",
  "plugins_repo/llm-chat-0.1.0.zip",
  "plugins_repo/friends-list-0.1.0.zip"
]
```

`echochat`과 `llm-chat`은 메인 채팅 영역을 차지하는 뷰 플러그인이라 한 번에 하나만 켭니다.
아래 **채팅 뷰 교체** 절에서 실행 중 교체 방법을 설명합니다.

### 내장 플러그인

| 이름 | 제공 서비스 | 동작 |
| --- | --- | --- |
| `history-memory` | `history` | 참여자별 최근 메시지 보관, 재연결 시 재생 |
| `router-echo` | `router` | 보낸 사람에게 같은 내용의 Echo 응답 |
| `router-broadcast` | `router` | 보낸 사람을 제외한 모든 접속자에게 전달 |

정확히 하나의 플러그인이 `router`를 제공해야 하며, 없으면 부팅이 실패합니다.
친구 목록은 서버 서비스가 없는 **클라이언트 전용 패키지**라 내장 이름 없이 zip으로만 배포합니다.

### 외부 플러그인 파일

`plugins` 항목은 내장 이름 대신 **모듈 경로**일 수 있습니다. 기본 export가 `(config) => Plugin` 팩토리이면 됩니다.

```ts
// my-router.ts
import type { Plugin } from './src/core/kernel.ts'
import { createMessage } from './src/core/message.ts'

export default function createMyRouter(): Plugin {
  return {
    name: 'router-my',
    apply(context) {
      context.provide('router', {
        name: 'my',
        route({ message, sender }) {
          return [
            { to: sender.id, kind: 'echo', message: createMessage(sender, `받았어요: ${message.text}`) },
          ]
        },
      })
    },
  }
}
```

```json
"plugins": ["history-memory", "./my-router.ts"]
```

경로는 설정 파일 위치 기준으로 해석됩니다. 외부 모듈은 타입 시스템 밖이므로 로더가 `name`/`apply` 모양을 검사하고,
모양이 맞지 않으면 부팅 시점에 어떤 파일이 잘못됐는지 알려주며 실패합니다.

### 플러그인 패키지 (zip)

내장 플러그인은 배포 가능한 zip으로 묶어 `plugins_repo/`에 보관합니다.

```sh
pnpm pack:plugins
```

```
plugins_repo/
  history-memory-0.1.0.zip
  router-echo-0.1.0.zip
  router-broadcast-0.1.0.zip
  echochat-0.1.0.zip
  friends-list-0.1.0.zip
  notes-0.1.0.zip
  llm-chat-0.1.0.zip
  plugin-bench-0.1.0.zip
  README.md
```

각 zip은 esbuild로 번들된 ESM 모듈이라 외부 의존성이 없습니다. 서버 플러그인은 `plugin.mjs`,
클라이언트 플러그인은 `client.mjs`와 CSS를 담습니다.

| 파일 | 역할 |
| --- | --- |
| `plugin.json` | `name`, `version`, `entry`/`client`, `kind`, `styles`, `apiVersion` |
| `plugin.mjs` | 서버 엔트리 (기본 export = `(config) => Plugin`) |
| `client.mjs` | 브라우저 엔트리 (기본 export = `(api) => void \| cleanup`) |
| `*.css` | 클라이언트 패널 스타일 |
| `package.json` | 참고용 메타데이터 |
| `README.md` | 패키지 설명 |

클라이언트 패키지의 `kind`는 UI 종류를 정합니다. `view`는 메인 채팅 영역, `panel`은 좌/우 도크 패널이며,
값이 없으면 `panel`로 봅니다. 목록에 없는 값은 패키지 로드 단계에서 거부됩니다. 서버 전용 패키지에는 쓰지
않고, 서버가 `/plugins/index.json`에 그대로 실어 보내므로 설정 화면에서 `뷰`/`패널` 배지로 보입니다.

zip을 그대로 설정에 넣으면 됩니다.

```json
"plugins": ["history-memory", "plugins_repo/router-echo-0.1.0.zip"]
```

- 경로는 설정 파일 위치 기준이며 절대 경로와 `file:` URL도 됩니다.
- 첫 로드 시 `.echochat/plugins/<name>@<version>/`에 풀리고 그 디렉터리의 엔트리를 import합니다.
- 로더는 `plugin.json`을 검증하고 API 버전 불일치, 엔트리 누락, `..` 경로(zip slip), 과대 압축을 부팅 시점에 거부합니다.
- 패키지 목록과 버전은 `src/plugins/catalog.ts`에서 관리하며, 각 플러그인의 기본 export가 패키지 엔트리입니다.

배포본을 쓰도록 바꿔도 동작은 같습니다. 내장 이름(`router-echo`)은 개발 편의를 위한 별칭입니다.

### 플러그인 단독 빌드

카탈로그 전체가 아니라 플러그인 하나만 빌드하려면 `plugin.config.json`이 있는 디렉터리를 넘깁니다.

```sh
pnpm build:plugin examples/hello-panel
pnpm build:plugin examples/hello-panel --out plugins_repo
```

```json
{
  "name": "hello-panel",
  "version": "0.1.0",
  "description": "접속자 수와 인사 버튼을 보여주는 예제 패널 플러그인입니다.",
  "kind": "panel",
  "client": "src/client.ts",
  "styles": ["src/client.css"]
}
```

- `client`(브라우저 엔트리)와 `server`(Node 엔트리) 중 최소 하나를 선언합니다.
- `kind`는 `view` 또는 `panel`이고, `styles`는 클라이언트 스타일시트 목록입니다.
- 출력은 기본적으로 `<plugin-dir>/dist/<name>-<version>.zip`이고, `--out` 또는 설정의 `outDir`로 바꿉니다.
- 빌드는 esbuild 번들과 `plugin.json`/`README.md` 생성까지 앱의 `pack:plugins`와 같은 경로를 씁니다.
- `examples/hello-panel`을 복사하면 새 플러그인의 출발점이 됩니다.

설정 레퍼런스, 클라이언트/서버 계약, 설치 방법, 트러블슈팅은
[플러그인 개발 가이드](docs/plugin-development.md)에 정리되어 있습니다.

### 친구 목록 (클라이언트 플러그인)

`friends-list-0.1.0.zip`은 서버 서비스 없이 브라우저 UI만 확장합니다.

```json
"plugins": ["history-memory", "router-echo", "plugins_repo/friends-list-0.1.0.zip"]
```

- 접속 중인 참여자를 이름으로 검색하고, 자기 자신을 표시합니다.
- 패널 헤더의 `⇄` 버튼으로 왼쪽/오른쪽 도크를 바꿉니다. 선택은 `localStorage`에 패널 id별로 기억됩니다.
- 참여자가 접속/해제되면 서버의 `members` 프레임을 받아 목록이 즉시 갱신됩니다.
- zip을 빼면 패널만 사라지고 채팅·히스토리·라우팅은 그대로입니다.

동작 방식:

1. 서버가 부팅 시 `plugins`에 설정된 zip을 `.echochat/plugins/<name>@<version>/`에 풀고 클라이언트 자산을 수집합니다.
2. `pluginCatalog` 디렉터리도 스캔해 설정에 없는 클라이언트 zip을 **내려간 상태**(`enabled: false`)로 목록에 더합니다.
3. 브라우저가 `/plugins/index.json`에서 `{ name, version, description, kind, module, styles, enabled }` 목록을 읽습니다.
4. 설정에서 켜진(`enabled: true`) 플러그인만 모듈을 동적 import하고 CSS를 주입한 뒤 설치 함수를 호출합니다.

### 채팅 뷰 교체 (EchoChat ↔ LLM Chat)

메인 채팅 영역은 `api.mountView`로 붙는 클라이언트 플러그인입니다. 기본값은 `echochat-0.1.0.zip`이고,
`llm-chat-0.1.0.zip`으로 바꾸면 같은 자리에 AI 채팅이 들어옵니다. 한 번에 하나만 마운트됩니다.

- `echochat`: 서버가 보낸 메시지·Echo 응답을 그리고, 입력을 서버로 보냅니다.
- `llm-chat`: 로컬 LLM 또는 Mock 테스트와 대화합니다.

설정 파일에서 교체하려면 `plugins`의 뷰 zip만 바꾸고 서버를 다시 시작합니다. `echochat`은 카탈로그에 남으므로
나중에 설정 화면에서 다시 불러올 수 있습니다.

```json
"plugins": [
  "history-memory",
  "router-echo",
  "plugins_repo/llm-chat-0.1.0.zip",
  "plugins_repo/friends-list-0.1.0.zip"
]
```

실행 중 교체는 설정 화면에서 합니다.

1. `echochat`의 `내리기`를 누르면 메인 영역에 "채팅 뷰 플러그인이 없습니다" 안내가 나옵니다.
2. `llm-chat`의 `불러오기`를 누르면 AI 채팅 뷰가 같은 자리에 붙습니다.
3. 되돌리려면 반대로 내리고 불러옵니다.

이미 뷰가 있는데 다른 뷰를 불러오면 `채팅 뷰 "echochat"이(가) 이미 설치되어 있습니다` 오류가 목록에 표시되고
기존 뷰는 그대로 유지됩니다. 메시지와 히스토리는 셸과 서버에 남아 있으므로 뷰를 바꿔도 Echo 대화는 사라지지 않습니다.

### AI 채팅 (로컬 LLM + Mock 테스트)

`llm-chat-0.1.0.zip`은 메인 채팅 영역을 AI 채팅 뷰로 바꿉니다. 로컬 LLM과 대화하되, 모델이 없어도
바로 시험할 수 있도록 **Mock 테스트 모드**가 기본값입니다.

```json
"plugins": [
  "history-memory",
  "router-echo",
  "plugins_repo/llm-chat-0.1.0.zip",
  "plugins_repo/friends-list-0.1.0.zip"
]
```

| 모드 | 호출 | 기본 주소 / 모델 |
| --- | --- | --- |
| `Mock 테스트` | 네트워크 없음, 입력에 따른 고정 응답 | — |
| `Ollama` | `POST <주소>/api/chat` | `http://127.0.0.1:11434` / `llama3.2` |
| `OpenAI 호환` | `POST <주소>/v1/chat/completions` | `http://127.0.0.1:1234/v1` / `local-model` |

- 뷰 위쪽 `모드` 선택으로 백엔드를 바꾸고, `연결 설정`을 펼쳐 주소와 모델을 고칩니다.
  주소는 베이스 URL, `/api`, 전체 채팅 경로 중 무엇이든 받습니다.
- Mock 모드는 같은 입력에 항상 같은 답을 돌려주므로 로컬 모델 없이 화면과 흐름을 확인할 수 있습니다.
- 설정과 대화는 각각 `echochat.llm-chat.settings`, `echochat.llm-chat.history`에 저장됩니다.
  대화는 최근 40개까지만 남고, `대화 지우기`로 비웁니다.
- 요청은 **브라우저에서 로컬 서버로 직접** 나갑니다. 서버 프록시가 없으므로 CORS를 열어야 합니다.
  Ollama는 `OLLAMA_ORIGINS=http://127.0.0.1:4310`, LM Studio 같은 OpenAI 호환 서버는 서버 설정에서
  같은 출처를 허용하세요.
- 연결 실패·타임아웃(60초)·모델 없음은 빨간 말풍선으로 표시되고, 확인할 항목과 Mock 모드 안내를 함께 보여줍니다.
- 설정에서 내리면 AI 뷰만 사라집니다. `echochat`을 다시 불러오면 Echo 대화가 그대로 보입니다.

### 플러그인 벤치 (디버그 뷰)

`plugin-bench-0.1.0.zip`은 플러그인을 반복해서 불러오고 내리면서 메모리 사용량을 재는 **디버그 전용 뷰**입니다.
기본 설정에는 넣지 않았고 카탈로그에만 있어, 설정 화면에서 직접 불러옵니다.

1. 설정에서 현재 채팅 뷰를 내리고 `plugin-bench`를 불러옵니다 (뷰는 한 번에 하나만 켤 수 있음).
2. 대상 플러그인, 반복 횟수(1–100), 사이클 사이 대기(0–2000ms)를 고르고 `시작`을 누릅니다.
3. 사이클마다 대상을 불러오고 내린 뒤 힙, DOM 노드, 플러그인 스타일, 패널/뷰 수를 샘플로 남깁니다.
4. `중지`는 남은 사이클을 건너뛰고, `리포트 복사`는 요약과 전체 샘플을 클립보드로 보냅니다. `초기화`는 결과를 비웁니다.

샘플은 대상을 내린 직후에 찍습니다. 그래서 사이클이 끝난 뒤에도 남아 있는 힙·DOM 노드·스타일이 곧 정리
누수 신호입니다.

- **패널 대상**(`friends-list`, `notes`)은 그 자리에서 켜고 끕니다. 측정이 끝나면 실행 전 상태로 되돌립니다.
- **뷰 대상**(`echochat`, `llm-chat`)은 메인 영역을 하나만 쓸 수 있어서, 벤치가 사이클마다 잠시 내려갔다가
  다시 붙습니다. 측정 중 화면이 깜빡이는 것은 정상이고, 진행 상황은 모듈 상태에 남아 계속됩니다.
- 첫 사이클은 모듈 import와 스타일 로딩 비용이 들어 **워밍업**으로 제외합니다. 판정은 나머지 사이클의
  **사이클당 힙 증가 중간값**이 256 KiB를 넘을 때만 "누수 의심"입니다.
- 워밍업을 뺀 샘플이 3개 미만이면(반복 3회 이하) 추세를 판단하지 않고 `판정 불가`로 둡니다.
- 같은 모듈은 두 번째 import부터 캐시되므로 모듈 재평가 비용은 다시 들어가지 않습니다. 이 벤치가 재는 것은
  설치·정리 코드가 남기는 메모리입니다.
- `performance.memory`는 Chromium 계열에만 있습니다. `--js-flags=--expose-gc`로 실행하면 샘플 전에 GC를 돌려
  값이 더 안정적입니다. GC가 없으면 수집 시점에 따라 판정이 흔들릴 수 있습니다.
- 벤치 자신의 UI는 DOM 노드 수에서 빼고, 표는 최근 20행만 보여줍니다. 전체 샘플은 복사한 리포트에 남습니다.
- 카드에는 시작 힙, 최근 힙, 순증가, 사이클당 중간값, DOM/스타일 델타, 판정이 나옵니다. 리포트에는 이 요약과
  함께 `cycle`, `heap`, `heapDelta`, `dom`, `styles`, `panels`, `views` 열의 전체 샘플 표가 들어갑니다.
  최근 5회 측정은 뷰 아래 `이전 측정` 목록에 남습니다.

### 설정과 런타임 로드/언로드

헤더 오른쪽 톱니바퀴 버튼을 누르면 설정 화면이 열립니다. **사용자 뷰/패널** 목록에는 서버가 광고하는
클라이언트 플러그인이 모두 나오고, 각 항목의 `불러오기`/`내리기` 버튼으로 이 탭에서만 즉시 켜고 끌 수 있습니다.

- `enabled: true`인 플러그인은 페이지를 열 때 자동으로 설치됩니다. 설정에서 내리면 새로고침 전까지 그 상태가 유지됩니다.
- `enabled: false`인 카탈로그 플러그인은 `불러오기`를 눌러야 뷰나 패널이 붙습니다. 새로고침하면 다시 내려간 상태로 돌아갑니다.
- 이름 옆의 `뷰`/`패널` 배지는 `kind`를 보여줍니다. `view`는 메인 채팅 영역, `panel`은 도크에 붙고, 값이 없으면 패널로 봅니다.
- 내리면 그 플러그인이 만든 뷰·패널, `onMembers`/`onMessages`/`onConnection` 구독, 주입한 `<link>`까지 함께 정리됩니다.
- 설치가 실패하면 목록에 오류가 표시되고 채팅과 다른 플러그인은 계속 동작합니다. 이미 다른 채팅 뷰가 켜져 있으면
  그 뷰를 먼저 내려야 합니다.
- 서버 플러그인(`router`, `history`)은 부팅 시 로드되므로 설정 화면에서는 안내만 하고, 교체하려면 서버를 재시작합니다.

`notes-0.1.0.zip`은 설정 화면을 시험하기 위한 카탈로그 전용 패널입니다. 왼쪽 도크에 메모 패널을 붙이고
입력 내용을 `localStorage`에 저장합니다. `plugins`에는 넣지 않았으므로 부팅 직후에는 내려가 있습니다.
`llm-chat-0.1.0.zip`도 카탈로그에만 있어, 설정에서 불러오면 기본 `echochat` 뷰 대신 AI 채팅이 붙습니다.
뷰 플러그인은 한 번에 하나만 켤 수 있습니다. `plugin-bench-0.1.0.zip`도 카탈로그 전용이며, 로드/언로드
메모리를 재는 디버그 뷰입니다.

```json
"pluginCatalog": "plugins_repo"
```

카탈로그 경로는 설정 파일 위치 기준입니다. 없는 디렉터리는 무시되고, 깨진 zip은 부팅을 막지 않고
경고로 보고됩니다. 서버 전용 zip은 카탈로그에서 검증만 하고 압축을 풀지 않습니다.

클라이언트 플러그인의 기본 export 계약:

```ts
import type { ChatClientApi } from './src/core/client-plugin.ts'

export default function install(api: ChatClientApi): (() => void) | void {
  api.mountPanel({
    id: 'my-panel',
    title: '내 패널',
    side: 'right', // 기억된 위치가 있으면 그 값이 우선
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

메인 채팅 뷰를 제공하려면 `api.mountView({ id, render })`를 씁니다. 한 번에 하나만 마운트되고,
`getMessages`/`onMessages`/`sendMessage`/`isConnected`/`onConnection`/`getMaxTextLength`로 셸의 메시지 상태와
전송을 사용합니다. `echochat.client.ts`가 기본 뷰 구현입니다. `api.getPlugins()`는 이 탭의 플러그인
목록(`list`)과 `load`/`unload`를 노출합니다. 항목은 `name`, `version`, `kind`, `enabled`, `loaded`, 마지막 오류를
담고, `load`는 설치에 실패해도 reject 대신 그 항목의 `error`를 채웁니다. 벤치 같은 도구 플러그인이 다른
플러그인을 켜고 끌 때 씁니다.

`mountView`/`mountPanel`은 `remove()` 핸들을 돌려줍니다. `render`가 반환한 함수는 뷰나 패널이 제거될 때
구독 정리에 사용됩니다. 설치 함수가 정리 함수를 반환하면 설정에서 플러그인을 내릴 때 함께 실행됩니다.
`mountView`/`mountPanel`과 구독으로 만든 것은 매니저가 추적하므로 따로 정리하지 않아도 됩니다.
서버는 패키지 디렉터리 밖으로 벗어나는 요청을 403으로 거부하므로, zip에 선언된 `client`/`styles`만 서빙됩니다.

### 확장 지점

- **다른 전달 규칙**: 방/채널 라우터, DM 라우터, 특정 사용자만 받는 라우터를 같은 `MessageRouter`로 구현
- **서버 쪽 AI 응답**: `route`가 비동기이므로 LLM 호출 후 `kind: 'direct'` 응답을 반환 가능
  (지금의 `llm-chat`은 브라우저에서 로컬 모델을 직접 호출하는 클라이언트 뷰)
- **히스토리 영속화**: `HistoryStore`를 SQLite/Redis 구현으로 교체 (`history-memory` 대신 새 플러그인)
- **도구 뷰**: `getPlugins()`로 다른 뷰/패널을 켜고 끄는 디버그·관리 뷰 (예: `plugin-bench`)
- **서비스 추가**: `ServiceMap`에 이름을 추가하고 `provide`/`get`으로 연결

## 동작 세부

- 참여자 id는 탭별 `sessionStorage`에 저장됩니다. 새 탭은 새 참여자로 접속하므로 `?name=`만 바꿔
  두 사용자를 흉내 낼 수 있습니다. 같은 탭에서 재연결하면 id가 유지되어 받았던 메시지가 재생됩니다.
- 표시 이름은 `localStorage`에 저장되고, `?name=`은 그 탭에서만 우선합니다 (저장된 기본 이름은 덮어쓰지 않음).
- 클라이언트 플러그인은 `/plugins/index.json` 목록을 읽어 동적 import하며, 모듈 로드나 설치가 실패하면
  해당 뷰나 패널만 건너뛰고 채팅은 계속 동작합니다. 설정 화면의 로드/언로드도 같은 목록을 사용합니다.
- 연결이 끊기면 0.6초부터 최대 8초까지 지수 백오프로 재연결합니다.
- 서버는 WebSocket 경계에서 프레임을 검증합니다: JSON 여부, `type`, 문자열 길이(설정값), 공백-only 거부.
  거부 사유는 `error` 프레임의 코드(`invalid_frame`, `message_rejected`, `route_failed`)로 전달됩니다.
- 한글 IME 조합 중 Enter는 전송하지 않고, 조합이 끝난 Enter만 전송합니다.
- 30초 하트비트로 끊긴 소켓을 정리합니다.

## 테스트

`pnpm test`는 실제 서버를 임시 포트에 띄우고 WebSocket 클라이언트로 붙어서 검증합니다.

- Echo 응답과 자기 사본, 히스토리 재생, 길이/빈 메시지 거부
- 브로드캐스트 전달, 보낸 사람 중복 수신 없음
- 설정에 따라 전달 방식이 실제로 바뀌는지 (플러그인 교체 검증)
- 커널의 의존성 검증, 중복 제공 거부, 실패 시 롤백, 역순 정리
- 외부 플러그인 모듈 로딩과 잘못된 모듈 거부
- zip 패키지 로딩, 매니페스트/API 버전/`kind` 검증, zip slip 차단
- `plugin.config.json` 검증, 예제 플러그인 단독 빌드, 생성된 zip의 매니페스트·엔트리·로드
- 클라이언트 전용 zip 로딩, `/plugins/index.json`(종류 포함)·모듈·CSS 서빙, 플러그인 경로 탈출 차단
- 카탈로그 탐색, 설정에 없는 뷰의 `enabled: false` 노출, 깨진 zip 경고, 설정된 뷰와의 병합
- AI 채팅 설정 병합, Ollama/OpenAI 요청 경로 정규화, 응답 파싱, 오류 메시지, Mock 응답의 결정성
- 플러그인 벤치의 입력 범위, 워밍업 제외, 중간값 기반 누수 판정, 바이트/델타 포맷, 리포트 형식
- 정적 파일 서빙과 경로 탈출 차단

## 알려진 한계

- 히스토리는 프로세스 메모리에만 있어 재시작하면 사라집니다.
- 인증이 없습니다. 참여자 id와 이름은 클라이언트가 보내는 값을 신뢰합니다 (데모 범위).
- 방/채널 개념이 없어 접속자 전체가 한 공간입니다.
- 참여자 목록은 현재 접속 중인 소켓 기준입니다.
- 메인 채팅 뷰는 한 번에 하나만 켤 수 있습니다. 다른 뷰를 쓰려면 기존 뷰를 먼저 내려야 합니다.
- AI 채팅은 서버 프록시 없이 브라우저에서 로컬 모델로 직접 요청하므로, 모델 서버의 CORS 설정이 필요합니다.
- AI 채팅은 스트리밍 없이 한 번에 응답을 받고, 대화는 이 브라우저의 `localStorage`에만 남습니다.
- 플러그인 벤치의 힙 측정은 Chromium의 `performance.memory`에 의존하고, GC를 강제하지 않으면 값이 흔들립니다.
