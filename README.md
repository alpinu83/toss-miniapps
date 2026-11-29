# 앱인토스 미니앱 (GoM World)

| 앱 | appName | 폴더 |
|---|---|---|
| 1분 습관 체크 | `onemin-habit` | `apps/onemin-habit` |
| 오늘 지출 한 줄 | `oneline-spend` | `apps/oneline-spend` |

- 웹(WebView) 미니앱, Vite + `@apps-in-toss/web-framework` 3.x, 화면은 순수 JS.
- 데이터는 기기 안에만 저장(토스 `Storage`, 없으면 `localStorage`). 서버·로그인·개인정보 수집 없음.
- 광고: 배너 1개(화면 하단) + 전면형 1개(기록·돌아보기 화면으로 넘어갈 때, 3분에 한 번까지).

## 빌드

GitHub Actions `build-miniapps`가 `npm run build`(= `vite build && ait build`)로 `<appName>.ait`를 만든다.

- `main`에 push: 테스트 광고 ID로 빌드 + 미리보기 페이지(GitHub Pages) 갱신.
- 수동 실행(`ad_mode=live`): 운영 광고 ID로 빌드. 심사·출시용 번들은 이것만 쓴다.
- 결과 `.ait`는 실행 결과의 Artifacts에서 받아 앱인토스 콘솔 > 앱 출시 > 버전 등록하기로 올린다.

## 광고 ID 규칙

- 개발·QR 테스트: 테스트 ID(`ait-ad-test-banner-id`, `ait-ad-test-interstitial-id`). 운영 ID로 테스트하면 제재 대상.
- 운영 ID는 `apps/*/src/ad-ids.js`에 있다(`VITE_AD_MODE=live`일 때만 사용).
