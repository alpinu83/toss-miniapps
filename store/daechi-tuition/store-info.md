# 스토어 등록 정보 — 대치동 학원비 시세 (`daechi-tuition`)

앱인토스 콘솔 "첫 버전 등록"에 그대로 옮겨 적을 수 있게 공식 가이드(`https://developers-apps-in-toss.toss.im/guide/operation/console-workspace.md`) 규격에 맞춰 정리했습니다.

---

## 1. 기본 정보

| 항목 | 입력값 | 규격 체크 |
|---|---|---|
| 앱 유형 | 비게임 | - |
| `appName` | `daechi-tuition` | 변경 불가 (`apps-in-toss.config.ts` 일치) |
| 앱 이름 (국문) | `대치동 학원비 시세` | 9자 (10자 이내) |
| 앱 영문명 | `Daechi Tuition` | 14자 (15자 이내, 명사형) |
| 제작자 이름 | `GoM World` | 워크스페이스 공통 |
| 사용 연령 | 만 19세 이상 | 앱인토스 공통 정책 |
| 고객문의 이메일 | `alpinu83@gmail.com` | 기존 앱과 동일 |
| 카테고리 제안 | 생활 · 교육 (또는 생활 · 정보) | 콘솔 비게임 대/중/소분류에서 선택 |

---

## 2. 한 줄 소개 (콘솔 부제)

> 20자 이내(공백 포함), 느낌표·쉼표·비속어·과장·순위 표현 금지

```text
대치동 중등 수학·영어 교습비 조회
```

- 글자 수: **19자** (공백 포함)

---

## 3. 상세 설명

> 500자 이내, 접속 → 행동 → 결과 흐름, 사람이 쓴 자연스러운 말투, 과장·순위 표현 금지, 공공데이터 출처 명시

```text
서울 강남구 대치동 중등(중1~중3) 수학·영어 학원과 교습소의 교육청 신고 교습비를 로그인 없이 확인하는 미니앱이에요.

앱을 열고 과목(수학·영어), 학년, 학원·교습소 구분을 고르면 월 교습비 중앙값과 하위·상위 25% 구간, 1분당 교습비를 바로 볼 수 있어요. 상담 때 들은 월 교습비를 입력하면 전체 신고 자료 가운데 어느 위치인지 확인하고, 학원 이름으로 검색해 내 학원 목록에 담아 형제별 월 합계와 상담 메모를 기기에 정리해 둘 수 있어요.

회원가입 없이 모든 기록은 사용자 기기에만 저장돼요.

[안내 및 출처]
· 출처: 서울특별시교육청 학원·교습소 교습비 정보공개(2026.1.1 기준, 강남구), 강남서초교육지원청 교습비 조정기준(2022.7.1), 서울시 열린데이터광장(OA-20528)
· 신고 교습비 기준이며 교재비·모의고사비·차량비 등 기타경비는 포함되지 않아요.
```

---

## 4. 검색 키워드 제안

> 실제 서비스 범위(대치동·중등 수학·영어·교습비)와 무관하거나 금융 오인 소지가 있는 키워드는 제외했습니다.

- `대치동 학원비`
- `대치동 교습비`
- `대치동 수학학원`
- `대치동 영어학원`
- `중등 학원비`
- `교습비 시세`
- `학원비 가계부`

---

## 5. 이미지 에셋 (규격 확인 완료)

| 항목 | 파일 경로 | 규격 | 비고 |
|---|---|---|---|
| 앱 로고 | `store/daechi-tuition/icon-600x600.png` | `600 × 600 px` PNG | 정사각형, 불투명 배경, 모서리 직각 |
| 세로 스크린샷 1 | `store/daechi-tuition/screenshots/portrait-01-market.png` | `636 × 1048 px` PNG | 수학·중등 신고 교습비 시세·1분당 교습비 |
| 세로 스크린샷 2 | `store/daechi-tuition/screenshots/portrait-02-rank.png` | `636 × 1048 px` PNG | 상담받은 금액 위치 계산(100곳 중 몇 번째) |
| 세로 스크린샷 3 | `store/daechi-tuition/screenshots/portrait-03-search.png` | `636 × 1048 px` PNG | 대치동 학원·교습소 1,148건 검색 |
| 세로 스크린샷 4 | `store/daechi-tuition/screenshots/portrait-04-my.png` | `636 × 1048 px` PNG | 형제별 월 학원비 합계 · 내 학원(기기 저장) |
| 가로 스크린샷 1 | `store/daechi-tuition/screenshots/landscape-01-overview.png` | `1504 × 741 px` PNG | 핵심 화면 3종 가로 미리보기 |

---

## 6. 약관 · 개인정보처리방침

- 서비스 이용약관: [`terms.md`](./terms.md)
- 개인정보처리방침 (수집 항목 없음 기준): [`privacy.md`](./privacy.md)

---

## 7. 출시용 `.ait` 번들 (`VITE_AD_MODE=live`)

- **PC 로컬 경로**: `C:\Users\Administrator\ceo-hub-work\toss-miniapps\apps\daechi-tuition\daechi-tuition.ait`
  - 크기: **68,711 bytes** (약 67.1 KB / 압축 해제 한도 100 MB 대비 여유)
- **GitHub Actions CI 아티팩트** (`ad_mode=live`, `deploy=false`, Run `#48486334412`):
  - 주소: `https://github.com/alpinu83/toss-miniapps/actions/runs/48486334412/artifacts/16372958005`
  - 아티팩트 이름: `daechi-tuition-live` (`68,427 bytes` zip)
- **포함된 운영 광고 ID 확인**:
  - 배너: `ait.v2.live.1a5e2088265d42e9`
  - 전면형: `ait.v2.live.25894d478f50497e`
- **주의**: 운영 광고 ID 번들은 콘솔 업로드 및 심사·출시용이며, 일상 개발·QR 반복 테스트에는 테스트 빌드(`ad_mode=test`)를 사용합니다.
