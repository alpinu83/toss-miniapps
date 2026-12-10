# `daechi-parking-kakao-proxy` (Cloudflare Worker)

대치동 하원 주차(`daechi-parking`) 토스 WebView 환경에서 카카오 지도 JS SDK 로드 실패 문제를 해결하기 위한 **카카오 로컬 REST API 중계 Worker**입니다.
- `GET /api/pk6`: 주변 민영 주차장(`PK6`, 반경 `100~500m`)
- `GET /api/search`: 학원·건물·주소 키워드 위치 검색(강남 좌표 범위 제한, 최대 10건)

## 설계 원칙
- **보안**: `KAKAO_REST_API_KEY`는 코드·설정에 절대 넣지 않고 Worker 비밀값(Secret)으로만 보관합니다.
- **CORS 제한**: 기본 허용 출처는 토스 미니앱 2개 도메인으로 고정됩니다.
  - `https://daechi-parking.apps.tossmini.com`
  - `https://daechi-parking.private-apps.tossmini.com`
- **카카오 약관 준수**: 검색 결과를 DB/KV/D1에 저장하지 않고 Edge HTTP 캐시 **10분(600초)**만 사용합니다.
- **남용 방지**: 강남구·대치동 좌표 범위(`lat 37.45~37.55`, `lng 127.00~127.12`) 및 반경 `100~500m`만 허용합니다.

## 배포 및 연결 절차 (PC / Cloudflare 대시보드)

> **현재 PC 환경 확인 결과 (2026-12-10)**: 이 PC에는 `wrangler` 글로벌 설치 및 Cloudflare 로그인 세션(`~/.wrangler`, `CLOUDFLARE_API_TOKEN`)이 없습니다. Node 런타임은 `C:\Users\Administrator\.aside\runtime\node`에 설치되어 있습니다.

### 방법 A. PC에서 Wrangler 로그인 후 배포 (권장)
```powershell
$env:PATH = "C:\Users\Administrator\.aside\runtime\node;" + $env:PATH
cd workers\kakao-parking-proxy
npx wrangler login
npx wrangler deploy
npx wrangler secret put KAKAO_REST_API_KEY
# ↑ 프롬프트에 카카오 앱(1688281) REST API 키 입력
```

### 방법 B. Cloudflare 대시보드에서 배포 + 비밀값 입력
1. Cloudflare Dashboard → **Workers & Pages** → **Create** → Worker 생성 (`daechi-parking-kakao-proxy`)
2. `src/index.js` 업로드(또는 GitHub 저장소 연결 시 루트 디렉터리 `workers/kakao-parking-proxy` 지정)
3. **Settings → Variables and Secrets → Add** 에서 `KAKAO_REST_API_KEY`를 **Secret**으로 등록

### 동작 확인 (curl)
```bash
curl -i "https://<worker-url>/health"
curl -i -H "Origin: https://daechi-parking.private-apps.tossmini.com" \
  "https://<worker-url>/api/pk6?lat=37.4981&lng=127.0626&radius=500"
curl -i -H "Origin: https://daechi-parking.private-apps.tossmini.com" \
  "https://<worker-url>/api/search?q=%EC%9D%80%EB%A7%88%EC%83%81%EA%B0%80"
```

### 앱(`daechi-parking`) 연결
1. GitHub 저장소 **Settings → Secrets and variables → Actions → Variables** (또는 Secrets)에 `KAKAO_PROXY_URL` 추가
   - 값 예시: `https://daechi-parking-kakao-proxy.<subdomain>.workers.dev`
2. `.github/workflows/build.yml`이 빌드 시 자동으로 `KAKAO_PROXY_URL`을 번들에 주입합니다.
   - `KAKAO_PROXY_URL`이 설정되면 앱은 WebView에서 `fetch()`로 중계만 호출합니다(실패 시 `KAKAO_JS_KEY`가 있으면 SDK 예비 폴백).
   - `KAKAO_PROXY_URL`이 아직 비어 있으면 기존 `KAKAO_JS_KEY` SDK 경로(15초 타임아웃 + 실패 이유 코드 표시 + 다시 시도 버튼)로 동작합니다.

## 테스트
```bash
npm test
```
