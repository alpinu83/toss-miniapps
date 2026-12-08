# 대치동 학원비 시세 (`daechi-tuition`)

앱인토스 WebView 미니앱 A — 서울 강남구 대치동 수학·영어 중등(중1~중3) 신고 교습비 시세·순위·개인 가계부.

## 범위 및 정책 준수
- 대상: 서울 강남구 대치동 수학·영어 중등(중1~중3)만
- 로그인 없음: 내 학원·형제별 월 합계·상담 메모·바로가기 설정은 모두 기기 로컬(`Storage` / `localStorage`)에만 저장
- 고지: `교재비·모의고사비·차량비 등 기타경비 미포함`, `교육청 신고 교습비, 학원 2026.1.1 기준 / 교습소 최신`, 출처(`서울시 학원 교습소정보 OA-20528` · `강남서초교육지원청 신고 교습비`)
- 금지 준수: 다른 자사 미니앱 링크 없음, 인앱 광고는 앱인토스 공식 광고 SDK(`TossAds`, `loadFullScreenAd`/`showFullScreenAd`)만 사용

## 실데이터 교체 방법 (Aside 데이터 주입용)
현재 `src/data/tuition-data.json`에는 UI·계산 검증용 시범 데이터(`isSample: true`)가 들어 있습니다.
Aside가 추출한 실데이터(교육청 2026.1.1 학원 엑셀 JSON + OA-20528 대치동 교습소 135곳 JSON)는 아래 명령으로 바로 반영할 수 있습니다.

```bash
node scripts/import-tuition-data.mjs \
  --academy ./raw/edu-2026-01.json \
  --gyoseupso ./raw/oa-20528-daechi.json \
  --academy-date "2026.1.1 기준" \
  --gyoseupso-date "최신" \
  --out ./src/data/tuition-data.json
```

반영 후 `meta.isSample`이 `false`로 바뀌며 화면의 시범 데이터 안내 배지가 자동으로 사라집니다.

## 개발 · 테스트 · 빌드
```bash
npm install
npm test
npm run build
```
