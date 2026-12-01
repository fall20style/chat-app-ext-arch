# hello-panel

EchoChat 클라이언트 플러그인 예제입니다. 오른쪽 도크에 인사 패널을 붙이고, 접속자 수와 연결 상태를
API에서 읽어 갱신하며, 버튼으로 메시지를 보냅니다.

## 빌드

```sh
pnpm build:plugin examples/hello-panel
```

`plugin.config.json`의 `outDir`에 따라 `examples/hello-panel/dist/hello-panel-0.1.0.zip`이 만들어집니다.
다른 위치에 쓰려면 `--out`을 넘깁니다.

```sh
pnpm build:plugin examples/hello-panel --out plugins_repo
```

## 설치

빌드한 zip을 `plugins_repo/`에 두고 `echochat.config.json`에 경로를 추가한 뒤 서버를 다시 시작합니다.

```json
"plugins": [
  "history-memory",
  "router-echo",
  "plugins_repo/echochat-0.1.0.zip",
  "plugins_repo/hello-panel-0.1.0.zip"
]
```

`pluginCatalog`가 `plugins_repo`를 가리키면 설정 파일에 넣지 않고 설정 화면의 `불러오기`로도 켤 수
있습니다. 서버를 다시 시작한 뒤 헤더의 톱니바퀴를 열고 `hello-panel`을 불러오세요.

## 수정

- `plugin.config.json`: 이름, 버전, 엔트리, UI 종류, 스타일, 출력 위치
- `src/client.ts`: 패널 설치 함수 (`ChatClientApi`)
- `src/client.css`: 패널 스타일. 번들 없이 그대로 zip에 복사됩니다.

이 디렉터리를 복사해 이름을 바꾸면 새 플러그인의 출발점이 됩니다. 자세한 내용은
[플러그인 개발 가이드](../../docs/plugin-development.md)를 참고하세요.
