# 구글 캘린더 연동 백엔드 (Cloudflare Worker)

신용카드 등록이 필요 없는 **Cloudflare Workers 무료 티어 + KV**를 사용해 Google OAuth Refresh Token을 안전하게 보관하고, 벽걸이 iPad에서도 로그인 만료 없이 오늘 일정을 가져옵니다.

## 1. Google Cloud Console 설정

1. [Google Cloud Console](https://console.cloud.google.com/)에서 새 프로젝트를 만듭니다(예: `kid-board`).
2. **API 및 서비스 → 라이브러리**에서 **Google Calendar API**를 사용 설정합니다.
3. **Google Auth Platform (OAuth 동의 화면)** 을 설정합니다.
   - 사용자 유형: **외부(External)**
   - **게시 상태(Audience)** 를 **프로덕션(Production)** 으로 게시합니다.
     - *중요*: `테스트` 상태에서는 Refresh Token이 7일마다 만료됩니다. `프로덕션`으로 바꾸면 7일 만료가 사라집니다.
     - 개인/가족용이므로 Google 앱 검수는 신청하지 않아도 됩니다. 첫 로그인 시 *"확인되지 않은 앱"* 화면이 한 번 나오면 **고급 → 안전하지 않음(이동)** 을 눌러 통과하세요.
4. **클라이언트(사용자 인증 정보) → OAuth 클라이언트 ID 만들기**
   - 애플리케이션 유형: **웹 애플리케이션**
   - 승인된 리디렉션 URI: `https://kid-board-calendar.<내-서브도메인>.workers.dev/auth/callback`
     *(아래 2단계에서 Worker를 배포한 뒤 정확한 `workers.dev` 주소를 확인해 넣거나 수정하세요.)*
   - 발급된 **클라이언트 ID**와 **클라이언트 보안 비밀번호(Secret)** 를 메모합니다.

## 2. Cloudflare Worker 배포 (무료)

Node.js가 설치된 터미널에서 `worker/` 폴더로 이동해 실행합니다.

```bash
cd worker

# 1) Cloudflare 로그인 (브라우저 창이 열립니다)
npx wrangler login

# 2) 토큰 저장용 KV 네임스페이스 생성
npx wrangler kv namespace create CALENDAR_KV
```

출력된 `id = "..."` 값을 `worker/wrangler.toml`의 `REPLACE_WITH_KV_NAMESPACE_ID` 자리에 넣습니다.

```bash
# 3) Google OAuth 비밀키 등록 (코드에 남지 않습니다)
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET

# 4) Worker 배포
npx wrangler deploy
```

배포가 끝나면 출력되는 주소(예: `https://kid-board-calendar.xxxxx.workers.dev`)를 확인하고, 1단계 Google Cloud OAuth 클라이언트의 **승인된 리디렉션 URI**에 `https://kid-board-calendar.xxxxx.workers.dev/auth/callback`이 정확히 등록되어 있는지 확인하세요.

## 3. 할 일 보드 앱에서 연결

앱에는 `https://kid-board-calendar.kid-board.workers.dev` 주소가 들어 있습니다.
다른 주소에 Worker를 배포했다면 `web/src/core/calendar.ts`의 `DEFAULT_WORKER_URL`을 바꾸거나, 빌드할 때 환경 변수 `VITE_CALENDAR_WORKER_URL`을 지정합니다.

1. 할 일 보드 오른쪽 위 **설정 → 구글 캘린더**로 들어갑니다.
2. **Google 로그인**을 누르고 캘린더 읽기를 허락합니다.
3. 로그인 창을 닫고 보드로 돌아옵니다. 연결까지 1분쯤 걸릴 수 있습니다.
4. 자녀별로 표시할 캘린더를 고릅니다. 여러 개를 고를 수 있습니다.

보드는 카운트다운 칸에 오늘 일정을 최대 2개 표시합니다. 끝난 일정은 빼고, 시각이 있는 가까운 일정을 종일 일정보다 먼저 고릅니다.
