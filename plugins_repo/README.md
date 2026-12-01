# plugins_repo

`pnpm pack:plugins`가 생성한 플러그인 패키지 모음입니다. 각 zip은 `plugin.json`과 번들된 ESM 모듈을
담고 있어 별도 의존성 없이 로드됩니다.

| 패키지 | 종류 | 크기 |
| --- | --- | --- |
| `history-memory-0.1.0.zip` | 서버 | 1.9 KiB |
| `router-echo-0.1.0.zip` | 서버 | 1.8 KiB |
| `router-broadcast-0.1.0.zip` | 서버 | 1.7 KiB |
| `echochat-0.1.0.zip` | 클라이언트 (뷰) | 3.5 KiB |
| `friends-list-0.1.0.zip` | 클라이언트 (패널) | 3.5 KiB |
| `notes-0.1.0.zip` | 클라이언트 (패널) | 2.7 KiB |
| `llm-chat-0.1.0.zip` | 클라이언트 (뷰) | 8.9 KiB |
| `plugin-bench-0.1.0.zip` | 클라이언트 (뷰) | 9.6 KiB |

클라이언트 패키지의 `kind`는 `view`(메인 채팅 영역) 또는 `panel`(좌/우 도크)입니다.
`kind`가 없는 클라이언트 패키지는 패널로 취급됩니다.

## 사용

`echochat.config.json`의 `plugins`에 zip 경로를 그대로 넣습니다.

```json
"plugins": ["history-memory", "plugins_repo/router-echo-0.1.0.zip", "plugins_repo/friends-list-0.1.0.zip"]
```

내장 이름(`router-echo`)과 zip 경로는 같은 플러그인을 가리키므로, 배포본을 쓰려면 경로로 바꾸면 됩니다.
압축은 `.echochat/plugins/<name>@<version>/`에 풀립니다.

클라이언트 플러그인은 서버가 `/plugins/index.json`으로 목록을 알려주고, 브라우저가 모듈과 CSS를
동적으로 불러와 뷰나 패널을 붙입니다. `echochat.config.json`의 `pluginCatalog`가 이 디렉터리를 가리키면
설정에 넣지 않은 클라이언트 zip도 설정 화면의 `불러오기` 목록에 나타납니다.

설정 화면에서는 zip을 설정에서 빼지 않고도 이 탭에서만 뷰나 패널을 켜고 끌 수 있습니다.

## 다시 만들기

```sh
pnpm pack:plugins
```

패키지 목록과 버전은 `src/plugins/catalog.ts`에서 관리합니다. 이 README는 생성물이므로 직접 수정하지 마세요.
