# 스토어 등록 정보 — 대치동 하원 주차 (`daechi-parking`)

앱인토스 콘솔 "첫 버전 등록"에 그대로 옮겨 적을 수 있게 공식 가이드(`https://developers-apps-in-toss.toss.im/guide/operation/console-workspace.md`) 규격에 맞춰 정리했습니다.

---

## 1. 기본 정보

| 항목 | 입력값 | 규격 체크 |
|---|---|---|
| 앱 유형 | 비게임 | - |
| `appName` | `daechi-parking` | 변경 불가 (`apps-in-toss.config.ts` 일치) |
| 앱 이름 (국문) | `대치동 하원 주차` | 8자 (10자 이내) |
| 앱 영문명 | `Daechi Parking` | 14자 (15자 이내, 명사형) |
| 제작자 이름 | `GoM World` | 워크스페이스 공통 |
| 사용 연령 | 만 19세 이상 | 앱인토스 공통 정책 |
| 고객문의 이메일 | `alpinu83@gmail.com` | 기존 앱과 동일 |
| 카테고리 제안 | 생활 · 교통/주차 (또는 생활 · 지도/위치) | 콘솔 비게임 대/중/소분류에서 선택 |

---

## 2. 한 줄 소개 (콘솔 부제)

> 20자 이내(공백 포함), 느낌표·쉼표·비속어·과장·순위 표현 금지

```text
대치동 학원가 공영주차·단속 안내
```

- 글자 수: **18자** (공백 포함)

---

## 3. 상세 설명

> 500자 이내, 접속 → 행동 → 결과 흐름, 사람이 쓴 자연스러운 말투, 과장·순위 표현 금지, 공공데이터 출처 명시

```text
서울 강남구 대치동 학원가 하원 길에 합법 공영주차장과 주정차 단속 구역을 미리 확인하는 미니앱이에요.

앱을 열고 지도에서 직접 찍거나 위치 검색으로 내 학원 좌표와 하원 예정 시간을 정해 두면, 가까운 대치동 공영주차장 14곳의 거리·도보 시간과 10분·15분·30분·1시간 예상 요금을 바로 볼 수 있어요. 확대·이동되는 단속 지도에서 대치동 고정형 CCTV 57대(100m 반경)와 길가 주차 허용 구역 9곳을 함께 확인하고, 단속 경고 탭에서 즉시 단속 5대 구역과 강남구 사전 알림(별별강남) 가입 안내도 볼 수 있어요.

회원가입과 위치 권한(GPS) 없이 사용자가 직접 고른 위치 좌표와 즐겨찾기는 기기에만 저장돼요.

[출처]
서울시 열린데이터광장(OA-13122·OA-15012·OA-21709·OA-20494), 공공데이터포털(15037648), 강남구청, 국가법령정보센터(도로교통법 시행령). 현장 표지판과 요금표가 우선해요.
```

---

## 4. 검색 키워드 제안

> 불법 정차·단속 회피를 연상시키는 표현은 제외하고 합법 주차·공영주차장·단속 예방 중심으로 구성했습니다.

- `대치동 주차`
- `대치동 공영주차장`
- `대치동 학원가 주차`
- `하원 주차`
- `강남구 공영주차장`
- `주정차 단속 구역`
- `별별강남`

---

## 5. 이미지 에셋 (규격 확인 완료)

| 항목 | 파일 경로 | 규격 | 비고 |
|---|---|---|---|
| 앱 로고 | `store/daechi-parking/icon-600x600.png` | `600 × 600 px` PNG | 정사각형, 불투명 배경, 모서리 직각 |
| 세로 스크린샷 1 | `store/daechi-parking/screenshots/portrait-01-parking.png` | `636 × 1048 px` PNG | 기준 위치 · 공영주차장 14곳 검색 |
| 세로 스크린샷 2 | `store/daechi-parking/screenshots/portrait-02-detail.png` | `636 × 1048 px` PNG | 학여울역 공영주차장 상세·짧은 주차 요금 |
| 세로 스크린샷 3 | `store/daechi-parking/screenshots/portrait-03-map.png` | `636 × 1048 px` PNG | 확대·이동 가능한 대치동 단속 CCTV 57대 · 합법 주차 지도 |
| 세로 스크린샷 4 | `store/daechi-parking/screenshots/portrait-04-warning.png` | `636 × 1048 px` PNG | 주민신고 즉시 단속 5대 장소 경고 |
| 가로 스크린샷 1 | `store/daechi-parking/screenshots/landscape-01-overview.png` | `1504 × 741 px` PNG | 핵심 화면 3종 가로 미리보기 |

---

## 6. 약관 · 개인정보처리방침

- 서비스 이용약관: [`terms.md`](./terms.md)
- 개인정보처리방침 (수집 항목 없음 기준): [`privacy.md`](./privacy.md)

---

## 7. 출시용 `.ait` 번들 (`VITE_AD_MODE=live`)

- **PC 로컬 경로**: `C:\Users\Administrator\ceo-hub-work\toss-miniapps\apps\daechi-parking\daechi-parking.ait`
  - 크기: **44,580 bytes** (약 43.5 KB / 압축 해제 한도 100 MB 대비 여유)
- **GitHub Actions CI 아티팩트** (`ad_mode=live`, `deploy=false`, Run `#48486334412`):
  - 주소: `https://github.com/alpinu83/toss-miniapps/actions/runs/48486334412/artifacts/16372158213`
  - 아티팩트 이름: `daechi-parking-live` (`44,286 bytes` zip)
- **포함된 운영 광고 ID 확인**:
  - 배너: `ait.v2.live.ab7dddb0ebe54adc`
  - 전면형: `ait.v2.live.c08cb7bad1004b5a`
- **참고**: `KAKAO_JS_KEY` 미설정 상태에서도 공영주차장·단속 CCTV·즉시 단속 경고·길가 허용 구역 전체 기능이 정상 동작합니다.
