# 앱인토스 스토어 등록 자료 (`store/`)

앱인토스 콘솔 "첫 버전 등록"(앱 정보 + `.ait` 번들 동시 검토)에 넣을 **대치동 학원비 시세 (`daechi-tuition`)** · **대치동 하원 주차 (`daechi-parking`)** 출시 자료 모음입니다.

- 기준 가이드: 앱인토스 개발자센터 [미니앱 등록하기](https://developers-apps-in-toss.toss.im/guide/operation/console-workspace.md) · [비게임 출시 가이드](https://developers-apps-in-toss.toss.im/checklist/app-nongame.md)
- 운영자: `GoM World (지엠코퍼레이션)` · 문의: `alpinu83@gmail.com`

---

## 규격 요약 (공식 가이드 기준)

| 항목 | 공식 규격 | 반영 상태 |
|---|---|---|
| 앱 로고 (아이콘) | `600 × 600 px` PNG, 정사각형, 불투명 배경, 모서리 직각 | 앱별 1종 완료 |
| 세로형 스크린샷 | `636 × 1048 px` PNG, 최소 3장 | 앱별 4장 완료 (실제 앱 화면 캡처) |
| 가로형 스크린샷 | `1504 × 741 px` PNG, 최소 1장 | 앱별 1장 완료 |
| 앱 이름 (국문 / 영문) | 국문 10자 이내 / 영문 15자 이내 명사형 | 완료 |
| 한 줄 소개 (부제) | 20자 이내(공백 포함), 느낌표·쉼표·비속어 금지 | 완료 (19자 · 18자) |
| 상세 설명 | 500자 이내, 과장·순위 표현 금지, 공공데이터 출처 표기 | 완료 |
| 이용약관 · 개인정보처리방침 | 개인정보 수집 항목 없음·기기 로컬 저장 기준 | 앱별 작성 완료 |

---

## 폴더 구성

- [`daechi-tuition/`](./daechi-tuition/)
  - [`store-info.md`](./daechi-tuition/store-info.md) — 앱 이름·부제·상세 설명·키워드·번들 경로
  - [`terms.md`](./daechi-tuition/terms.md) — 서비스 이용약관
  - [`privacy.md`](./daechi-tuition/privacy.md) — 개인정보처리방침 (수집 항목 없음)
  - [`icon-600x600.png`](./daechi-tuition/icon-600x600.png) — 앱 로고 (`600 × 600 px`)
  - `screenshots/` — 세로 4장(`636 × 1048 px`) + 가로 1장(`1504 × 741 px`)
- [`daechi-parking/`](./daechi-parking/)
  - [`store-info.md`](./daechi-parking/store-info.md) — 앱 이름·부제·상세 설명·키워드·번들 경로
  - [`terms.md`](./daechi-parking/terms.md) — 서비스 이용약관
  - [`privacy.md`](./daechi-parking/privacy.md) — 개인정보처리방침 (수집 항목 없음)
  - [`icon-600x600.png`](./daechi-parking/icon-600x600.png) — 앱 로고 (`600 × 600 px`)
  - `screenshots/` — 세로 4장(`636 × 1048 px`) + 가로 1장(`1504 × 741 px`)

---

## 출시용 `.ait` 번들 (`VITE_AD_MODE=live`, `deploy=false`)

`.ait` 파일은 `.gitignore` 대상이므로 저장소에 커밋하지 않고, 아래 로컬 경로와 GitHub Actions CI 아티팩트로 제공합니다. (`ait deploy` 및 콘솔 검토 요청은 수행하지 않았습니다.)

| 앱 | 로컬 PC `.ait` 경로 | `.ait` 크기 | CI 아티팩트 (`ad_mode=live`, Run `#48486334412`) | CI zip 크기 |
|---|---|---|---|---|
| `daechi-tuition` | `C:\Users\Administrator\ceo-hub-work\toss-miniapps\apps\daechi-tuition\daechi-tuition.ait` | `68,711 bytes` (67.1 KB) | [daechi-tuition-live](https://github.com/alpinu83/toss-miniapps/actions/runs/48486334412/artifacts/16372958005) | `68,427 bytes` |
| `daechi-parking` | `C:\Users\Administrator\ceo-hub-work\toss-miniapps\apps\daechi-parking\daechi-parking.ait` | `44,580 bytes` (43.5 KB) | [daechi-parking-live](https://github.com/alpinu83/toss-miniapps/actions/runs/48486334412/artifacts/16372158213) | `44,286 bytes` |

- CI Run 전체 링크: `https://github.com/alpinu83/toss-miniapps/actions/runs/48486334412`
- 운영 광고 ID 포함 검증: 두 번들 모두 `ait.v2.live.*` 배너·전면형 ID 반영 확인 완료.
