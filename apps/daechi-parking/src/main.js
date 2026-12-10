import './style.css';
import dataset from './data/parking-data.json';
import {
  loadJSON,
  saveJSON,
  setBackHandler,
  startAds,
  showInterstitialThen,
  interstitialReady,
  onInterstitialChange,
  escapeHtml,
} from './platform.js';
import {
  haversineMeters,
  formatDistance,
  walkingMinutes,
  formatWon,
  mergeParkingResults,
  evaluateCctvStatus,
  evaluateRoadsideZone,
} from './parking-logic.js';
import {
  hasKakaoSource,
  searchPrivateParkingKakao,
  describeKakaoStatus,
} from './kakao-places.js';
import { createSearchInputController, bindSearchInputEvents } from './search-input.js';
import {
  STORAGE_KEY,
  createInitialState,
  normalizeState,
  setMyAcademy,
  toggleFavoritePublic,
  toggleFavoriteKakao,
} from './store.js';
import { renderDaechiMap } from './map-view.js';

const view = document.getElementById('view');
const META = dataset.meta;
const RULES = dataset.gangnamCctvRules;
const ALERT_SVC = dataset.alertService;
const INSTANT_ZONES = dataset.instantFineZones;
const HUBS = dataset.hubs;
const PUBLIC_LOTS = dataset.publicLots;
const CCTVS = dataset.cctvs;
const ROADSIDE_ZONES = dataset.roadsideZones;

let state = createInitialState(HUBS[0]);
let tab = 'parking'; // 'parking' | 'map' | 'warning'
let searchQuery = '';
let filter = 'all'; // 'all' | 'realtime' | 'public' | 'favorite'
let mapLayers = { cctv: true, parking: true, roadside: true };
let selectedPin = null; // { kind, id }
let sheetOpen = false;

// 카카오 PK6 민영 주차장 검색 결과는 정책상 세션 메모리에만 유지 (스토리지 저장 금지)
let kakaoStatus = hasKakaoSource() ? 'idle' : 'no-key';
let kakaoReason = hasKakaoSource() ? '' : 'no-key';
let kakaoLivePlaces = [];
let kakaoRequestSeq = 0;

function persist() {
  saveJSON(STORAGE_KEY, state);
}

function getOrigin() {
  return {
    lat: state.myAcademy.lat,
    lng: state.myAcademy.lng,
    label: state.myAcademy.configured ? state.myAcademy.name : state.myAcademy.hubLabel,
    pickupTime: state.myAcademy.pickupTime,
  };
}

function syncBackHandler() {
  if (sheetOpen) {
    setBackHandler(() => closeSheet());
  } else if (tab !== 'parking') {
    setBackHandler(() => {
      tab = 'parking';
      render();
    });
  } else {
    setBackHandler(null);
  }
}

function switchTab(nextTab, allowAd = false) {
  if (tab === nextTab) return;
  const move = () => {
    tab = nextTab;
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  };
  if (nextTab === 'warning') {
    showInterstitialThen(move, allowAd);
  } else {
    move();
  }
}

function syncParkingViewOrRender() {
  if (tab === 'parking' && document.getElementById('parkingResultsCard')) {
    updateParkingDynamicSections();
  } else {
    render();
  }
}

async function refreshKakaoPrivateLots() {
  if (!hasKakaoSource()) {
    kakaoStatus = 'no-key';
    kakaoReason = 'no-key';
    kakaoLivePlaces = [];
    syncParkingViewOrRender();
    return;
  }
  const seq = ++kakaoRequestSeq;
  const origin = getOrigin();
  kakaoStatus = 'loading';
  kakaoReason = '';
  syncParkingViewOrRender();
  const res = await searchPrivateParkingKakao({ lat: origin.lat, lng: origin.lng, radius: 500 });
  if (seq !== kakaoRequestSeq) return;
  kakaoStatus = res.status;
  kakaoReason = res.reason || '';
  kakaoLivePlaces = res.items || [];
  syncParkingViewOrRender();
}

function closeSheet() {
  const el = document.getElementById('sheet');
  if (el) el.remove();
  sheetOpen = false;
  syncBackHandler();
}

function openSheet(html, onSubmit) {
  closeSheet();
  sheetOpen = true;
  const wrap = document.createElement('div');
  wrap.id = 'sheet';
  wrap.className = 'sheet-backdrop';
  wrap.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(wrap);
  wrap.addEventListener('click', (e) => {
    if (e.target === wrap || e.target.closest('[data-close-sheet]')) closeSheet();
  });
  const form = wrap.querySelector('form');
  if (form && onSubmit) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (onSubmit(form) !== false) {
        closeSheet();
        render();
      }
    });
  }
  syncBackHandler();
  return wrap;
}

function openAcademySheet() {
  const hubOptions = HUBS.map(
    (h) =>
      `<option value="${escapeHtml(h.id)}" ${state.myAcademy.hubId === h.id ? 'selected' : ''}>${escapeHtml(h.name)} (${escapeHtml(h.area)})</option>`,
  ).join('');

  const wrap = openSheet(
    `<h2>내 학원 · 하원 시간 등록</h2>
     <p style="margin:0 0 12px;font-size:13px;color:var(--sub)">등록해 두면 앱을 열 때마다 이 학원 기준 거리순 주차장과 하원 시간 단속 현황을 바로 보여 드려요.</p>
     <form id="academyForm">
       <label class="field">
         <span>학원 이름 (선택)</span>
         <input name="name" maxlength="30" value="${escapeHtml(state.myAcademy.name)}" placeholder="예) 대치 ○○수학학원" />
       </label>
       <label class="field">
         <span>가까운 대치동 학원가 거점</span>
         <select name="hubId">${hubOptions}</select>
       </label>
       <label class="field">
         <span>하원 예정 시간</span>
         <input type="time" name="pickupTime" value="${escapeHtml(state.myAcademy.pickupTime)}" required />
       </label>
       <div class="seg-row" style="margin:0 0 10px">
         <button type="button" class="pill soft" data-quick-time="19:00">19:00</button>
         <button type="button" class="pill soft" data-quick-time="20:00">20:00</button>
         <button type="button" class="pill soft" data-quick-time="21:50">21:50</button>
         <button type="button" class="pill soft" data-quick-time="22:00">22:00</button>
       </div>
       <p class="disclaimer">로그인 없이 이 기기에만 저장돼요.</p>
       <div class="sheet-actions">
         <button type="button" class="btn ghost" data-close-sheet>취소</button>
         <button type="submit" class="btn primary">기준 저장</button>
       </div>
     </form>`,
    (form) => {
      const fd = new FormData(form);
      const hub = HUBS.find((h) => h.id === fd.get('hubId')) || HUBS[0];
      state = setMyAcademy(state, {
        name: String(fd.get('name') || ''),
        hub,
        pickupTime: String(fd.get('pickupTime') || '21:50'),
      });
      persist();
      refreshKakaoPrivateLots();
      return true;
    },
  );

  wrap.addEventListener('click', (e) => {
    const qbtn = e.target.closest('[data-quick-time]');
    if (!qbtn) return;
    const input = wrap.querySelector('input[name="pickupTime"]');
    if (input) input.value = qbtn.dataset.quickTime;
  });
}

function openLotDetailSheet(lot) {
  if (!lot) return;
  const origin = getOrigin();
  const isKakao = lot.kind === 'kakao';
  const feeCells = !isKakao
    ? lot.shortFees
        .map(
          (f) => `<div class="fee-chip"><span class="t">${escapeHtml(f.label)}</span><span class="v">${formatWon(f.fee)}</span></div>`,
        )
        .join('')
    : '';

  const availabilityBlock = isKakao
    ? `<div class="detail-cell"><span class="k">구분</span><span class="v">민영 (카카오맵 실시간)</span></div>
       <div class="detail-cell"><span class="k">내 학원 기준 거리</span><span class="v">${formatDistance(lot.distance)} (도보 ${lot.walkMin}분)</span></div>`
    : `<div class="detail-cell">
         <span class="k">${lot.hasRealtime ? (lot.realtimeAvailable !== null ? '시영 실시간 잔여' : '시영 실시간 대상') : '총 주차 면수'}</span>
         <span class="v">${lot.hasRealtime ? (lot.realtimeAvailable !== null ? `${lot.realtimeAvailable}면 / 총 ${lot.totalSpaces}면` : `총 ${lot.totalSpaces}면 (OA-21709 대상)`) : `총 ${lot.totalSpaces}면 (실시간 미제공)`}</span>
       </div>
       <div class="detail-cell">
         <span class="k">내 학원 기준 거리</span>
         <span class="v">${formatDistance(lot.distance)} (도보 ${lot.walkMin}분)</span>
       </div>`;

  const wrap = openSheet(
    `<h2>${escapeHtml(lot.name)}</h2>
     <div class="badges" style="margin-bottom:8px">
       ${
         isKakao
           ? '<span class="badge kakao">민영 · 카카오맵 PK6</span>'
           : lot.hasRealtime
             ? '<span class="badge realtime">시영 실시간 (OA-21709)</span>'
             : '<span class="badge public">공영주차장</span>'
       }
       <span class="badge">${escapeHtml(lot.category)}</span>
     </div>
     <p class="lot-addr" style="margin:0 0 8px">${escapeHtml(lot.address)}</p>

     <div class="detail-grid">${availabilityBlock}</div>

     ${
       !isKakao
         ? `
       <h3 style="margin:12px 0 6px;font-size:14.5px">짧은 주차 예상 요금 (하원 대기 기준)</h3>
       <div class="short-fees">${feeCells}</div>
       <p class="disclaimer">
         <strong>요금 기준:</strong> ${escapeHtml(lot.feeSummary)} · <strong>운영시간:</strong> ${escapeHtml(lot.operatingHours)}<br/>
         <strong>출처:</strong> ${escapeHtml(lot.sourceCode)} (확인일 ${escapeHtml(lot.checkedDate)})<br/>
         ${escapeHtml(lot.note || '')}${lot.hasRealtime && META.isSample ? ' (현재 잔여 대수는 실시간 API 연동 전 예시 수치예요.)' : ''} 현장 요금표와 할인 조건에 따라 달라질 수 있어요.
       </p>
     `
         : `
       <p class="disclaimer">
         <strong>장소 검색: 카카오맵 오픈 API</strong><br/>
         민영 주차장의 상세 요금·운영시간은 카카오맵 상세 페이지에서 확인해 주세요.
         카카오 정책상 이름·주소·좌표는 기기에 저장하지 않으며, 즐겨찾기 시 장소 ID와 링크만 보관해요.
       </p>
     `
     }

     <p class="disclaimer" style="background:#fff1f2;color:#9f1239">
       합법 주차 구역 이용을 권장해요. 인근 도로 5분 이상 정차 시 운전자 탑승 상태에서도 단속될 수 있으며, 횡단보도·버스정류장·소화전·교차로 모퉁이·어린이보호구역은 잠깐도 정차할 수 없어요.
     </p>

     <div class="sheet-actions">
       <button type="button" class="btn ${lot.isFavorite ? 'danger' : 'tonal'}" id="sheetFavBtn">
         ${lot.isFavorite ? '즐겨찾기 해제' : '★ 즐겨찾기'}
       </button>
       ${
         isKakao && lot.placeUrl
           ? `<a class="btn primary" href="${escapeHtml(lot.placeUrl)}" target="_blank" rel="noopener noreferrer">카카오맵에서 보기</a>`
           : `<button type="button" class="btn primary" data-close-sheet>확인 (${escapeHtml(origin.pickupTime)} 기준)</button>`
       }
     </div>`,
  );

  const favBtn = wrap.querySelector('#sheetFavBtn');
  if (favBtn) {
    favBtn.addEventListener('click', () => {
      if (isKakao) {
        state = toggleFavoriteKakao(state, { placeId: lot.placeId, placeUrl: lot.placeUrl });
      } else {
        state = toggleFavoritePublic(state, lot.id);
      }
      persist();
      closeSheet();
      syncParkingViewOrRender();
    });
  }
}

function openShortcutGuideSheet() {
  openSheet(
    `<h2>홈 화면에 바로가기 추가</h2>
     <p style="margin:0 0 10px;color:var(--sub);font-size:14px">
       하원 출발 전 1초 만에 대치동 합법 주차장과 단속 구역을 확인하려면 홈 화면에 추가해 두세요.
     </p>
     <ol style="margin:0 0 14px;padding-left:18px;font-size:14px;line-height:1.7">
       <li>토스 앱 오른쪽 위 <strong>⋯ (더보기)</strong> 버튼을 눌러 주세요.</li>
       <li>메뉴에서 <strong>홈 화면에 추가</strong>를 선택하세요.</li>
       <li>등록한 내 학원·하원 시간 기준으로 바로 열려요.</li>
     </ol>
     <button type="button" class="btn primary full" data-close-sheet>확인했어요</button>`,
  );
}

function getMergedLots() {
  const origin = getOrigin();
  const visibleKakao = hasKakaoSource() ? kakaoLivePlaces : [];
  return mergeParkingResults(PUBLIC_LOTS, visibleKakao, origin, {
    query: searchQuery,
    filter,
    favoritePublicIds: state.favoritePublicIds,
    favoriteKakaoIds: state.favoriteKakaoPlaces.map((x) => x.placeId),
  });
}

function renderOriginBanner() {
  const origin = getOrigin();
  const activeCctvCount = CCTVS.filter((c) => evaluateCctvStatus(c, origin.pickupTime).active).length;
  const count24h = CCTVS.filter((c) => c.is24h).length;
  return `
    <div class="origin-bar">
      <div>
        <div class="origin-title">
          ${state.myAcademy.configured ? `📍 ${escapeHtml(state.myAcademy.name)}` : `📍 기준 위치: ${escapeHtml(origin.label)}`}
        </div>
        <div class="origin-sub">
          하원 ${escapeHtml(origin.pickupTime)} 기준 · 대치동 단속 CCTV ${activeCctvCount}대 운영 시간대 (${count24h > 0 ? `24시간 ${count24h}곳` : '학원가 일부 24시간'})
        </div>
      </div>
      <button type="button" class="btn tonal sm" id="openAcademyBtn">${state.myAcademy.configured ? '변경' : '학원 등록'}</button>
    </div>
  `;
}

function renderKakaoStatusBanner(kakaoShownCount) {
  const info = describeKakaoStatus({
    status: kakaoStatus,
    reason: kakaoReason,
    totalFetched: kakaoLivePlaces.length,
    shownCount: kakaoShownCount,
  });
  const codeBadge = info.code ? ` <code class="status-code">${escapeHtml(info.code)}</code>` : '';
  const retryBtn = info.showRetry
    ? `<button type="button" class="btn tonal sm" id="retryKakaoBtn" data-retry-kakao="1">다시 시도</button>`
    : '';
  return `
    <div class="disclaimer kakao-status ${escapeHtml(info.tone)}" role="${info.tone === 'error' ? 'alert' : 'status'}" aria-live="polite">
      <div class="kakao-status-body">
        <p class="kakao-status-title">${escapeHtml(info.text)}${codeBadge}</p>
        <p class="kakao-status-detail">${escapeHtml(info.detail)}</p>
      </div>
      ${retryBtn}
    </div>
  `;
}

function renderParkingResultsInner(lots) {
  const rows = lots
    .map((lot) => {
      const isKakao = lot.kind === 'kakao';
      const feesHtml = !isKakao
        ? `<div class="short-fees">
            ${lot.shortFees
              .map(
                (f) => `<div class="fee-chip"><span class="t">${escapeHtml(f.label)}</span><span class="v">${formatWon(f.fee)}</span></div>`,
              )
              .join('')}
          </div>`
        : '';

      const capacityBadge = isKakao
        ? `<span class="badge kakao">민영 · 카카오맵 PK6</span>`
        : lot.hasRealtime
          ? `<span class="badge realtime">${lot.realtimeAvailable !== null ? `실시간 잔여 ${lot.realtimeAvailable}면 / ` : '시영 실시간 대상 · '}총 ${lot.totalSpaces}면</span>`
          : `<span class="badge public">총 ${lot.totalSpaces}면 · 실시간 미제공</span>`;

      return `<li class="lot-item">
        <div class="lot-top">
          <p class="lot-name">${escapeHtml(lot.name)}</p>
          <span class="lot-dist">${formatDistance(lot.distance)} · 도보 ${lot.walkMin}분</span>
        </div>
        <div class="badges">
          ${capacityBadge}
          <span class="badge">${escapeHtml(lot.category)}</span>
          ${lot.isFavorite ? '<span class="badge amber">★ 즐겨찾기</span>' : ''}
        </div>
        <p class="lot-addr">${escapeHtml(lot.address)}</p>
        ${feesHtml}
        <div class="lot-actions">
          <button type="button" class="btn tonal sm" data-lot-detail="${escapeHtml(lot.id)}">상세·요금 보기</button>
          <button type="button" class="btn ghost sm" data-toggle-fav="${escapeHtml(lot.id)}">${lot.isFavorite ? '★ 해제' : '☆ 즐겨찾기'}</button>
          ${
            isKakao && lot.placeUrl
              ? `<a class="btn ghost sm" href="${escapeHtml(lot.placeUrl)}" target="_blank" rel="noopener noreferrer">카카오맵</a>`
              : ''
          }
        </div>
      </li>`;
    })
    .join('');

  // 즐겨찾기에 저장된 카카오 placeId 중 현재 세션 검색에 없는 항목은 ID + place_url 링크만 안전하게 표시
  const liveKakaoIds = new Set(kakaoLivePlaces.map((k) => String(k.placeId)));
  const savedOnlyKakao =
    filter === 'favorite'
      ? state.favoriteKakaoPlaces.filter((f) => !liveKakaoIds.has(f.placeId))
      : [];

  const savedOnlyKakaoHtml = savedOnlyKakao.length
    ? `<div class="disclaimer" style="margin-top:10px">
        <strong>저장된 민영 주차장 링크 (카카오 정책상 ID·URL만 보관)</strong>
        <ul class="list" style="margin-top:6px">
          ${savedOnlyKakao
            .map(
              (f) => `<li style="display:flex;justify-content:space-between;align-items:center;padding:6px 0">
                <a href="${escapeHtml(f.placeUrl)}" target="_blank" rel="noopener noreferrer">카카오맵 주차장 (#${escapeHtml(f.placeId)})</a>
                <button type="button" class="btn ghost sm" data-remove-kakao-fav="${escapeHtml(f.placeId)}">삭제</button>
              </li>`,
            )
            .join('')}
        </ul>
      </div>`
    : '';

  return `
    ${lots.length ? `<ul class="list">${rows}</ul>` : '<p class="empty">조건에 맞는 주차장이 없어요.</p>'}
    ${savedOnlyKakaoHtml}
  `;
}

function updateParkingDynamicSections() {
  const lots = getMergedLots();
  const kakaoShownCount = lots.filter((x) => x.kind === 'kakao').length;

  const badgeEl = document.getElementById('parkingCountBadge');
  if (badgeEl) badgeEl.textContent = `${lots.length}곳`;

  const statusEl = document.getElementById('kakaoStatusBox');
  if (statusEl) statusEl.innerHTML = renderKakaoStatusBanner(kakaoShownCount);

  const resultsEl = document.getElementById('parkingResultsCard');
  if (resultsEl) resultsEl.innerHTML = renderParkingResultsInner(lots);

  const filterRow = document.getElementById('parkingFilterRow');
  if (filterRow) {
    filterRow.querySelectorAll('[data-filter]').forEach((btn) => {
      btn.classList.toggle('on', btn.dataset.filter === filter);
      if (btn.dataset.filter === 'favorite') {
        btn.textContent = `★ 즐겨찾기 (${state.favoritePublicIds.length + state.favoriteKakaoPlaces.length})`;
      }
    });
  }
}

function renderParkingTab() {
  const origin = getOrigin();
  const lots = getMergedLots();
  const kakaoShownCount = lots.filter((x) => x.kind === 'kakao').length;

  const roadsideRows = ROADSIDE_ZONES.map((z) => {
    const dist = haversineMeters(origin.lat, origin.lng, z.lat, z.lng);
    const evalRes = evaluateRoadsideZone(z, origin.pickupTime);
    return `<li class="lot-item">
      <div class="lot-top">
        <p class="lot-name">${escapeHtml(z.name)}</p>
        <span class="lot-dist">${formatDistance(dist)}</span>
      </div>
      <div class="badges">
        <span class="badge ${evalRes.allowedNow ? 'realtime' : 'amber'}">${
          evalRes.allowedNow ? `${escapeHtml(origin.pickupTime)} ${escapeHtml(evalRes.matchedLabel)}` : `${escapeHtml(origin.pickupTime)} 허용 외 시간`
        }</span>
        <span class="badge">확인일 ${escapeHtml(z.checkedDate)}</span>
      </div>
      <p class="lot-addr">${escapeHtml(z.allowText)}</p>
      <p class="lot-addr" style="color:#9f1239">${escapeHtml(z.caution)}</p>
    </li>`;
  }).join('');

  return `
    ${renderOriginBanner()}

    <section class="card">
      <div class="card-head">
        <h2>학원가 합법 주차장 검색</h2>
        <span class="badge" id="parkingCountBadge">${lots.length}곳</span>
      </div>
      <input id="searchInput" type="search" value="${escapeHtml(searchQuery)}" placeholder="주차장 이름, 도로명, 대치동 지번 검색" aria-label="주차장 검색" autocomplete="off" />
      <div class="seg-row" id="parkingFilterRow" role="group" aria-label="주차장 필터">
        <button class="pill soft ${filter === 'all' ? 'on' : ''}" data-filter="all">전체</button>
        <button class="pill soft ${filter === 'realtime' ? 'on' : ''}" data-filter="realtime">시영 실시간 (2곳)</button>
        <button class="pill soft ${filter === 'public' ? 'on' : ''}" data-filter="public">공영만</button>
        <button class="pill soft ${filter === 'favorite' ? 'on' : ''}" data-filter="favorite">★ 즐겨찾기 (${state.favoritePublicIds.length + state.favoriteKakaoPlaces.length})</button>
      </div>
      <p class="disclaimer">
        시영 실시간 잔여 대수(OA-21709)는 대치동 <strong>학여울역 공영주차장(180면)·영동6교밑 공영주차장(39면)</strong> 2곳만 제공돼요. 나머지 공영주차장은 총 면수와 짧은 주차 요금을 표시해요.
      </p>
      <div id="kakaoStatusBox">${renderKakaoStatusBanner(kakaoShownCount)}</div>
    </section>

    <section class="card" id="parkingResultsCard" aria-label="주차장 검색 결과">
      ${renderParkingResultsInner(lots)}
    </section>

    <section class="card" aria-label="길가 주차 허용 구역">
      <div class="card-head">
        <h2>길가 주차 허용 구역 · 시간</h2>
        <span class="badge">기준일 ${escapeHtml(META.datasetDates?.data15037648 || META.checkedDate)}</span>
      </div>
      <ul class="list">${roadsideRows}</ul>
      <p class="disclaimer">출처: 공공데이터포털 강남구 주정차 허용 구역(data.go.kr 15037648, 데이터기준일 ${escapeHtml(META.datasetDates?.data15037648 || META.checkedDate)} · 확인일 ${escapeHtml(META.checkedDate)}). 도로 공사·임시 규제가 있을 수 있어 현장 표지판을 우선 확인해 주세요.</p>
    </section>

    ${
      !state.shortcutDismissed
        ? `
      <section class="card notice-card">
        <div class="card-head">
          <h3>홈 화면에 바로가기 두기</h3>
          <button type="button" class="btn ghost sm" id="dismissShortcut">닫기</button>
        </div>
        <p style="margin:0 0 8px;font-size:13px;color:var(--sub)">하원 출발 전 한 번에 등록한 학원 기준 주차장과 단속 구역을 확인할 수 있어요.</p>
        <button type="button" class="btn tonal sm" id="openShortcutGuide">홈 화면 추가 방법</button>
      </section>
    `
        : ''
    }
  `;
}

function renderSelectedPinCard(origin) {
  if (!selectedPin) return '';
  if (selectedPin.kind === 'cctv') {
    const c = CCTVS.find((x) => x.id === selectedPin.id);
    if (!c) return '';
    const st = evaluateCctvStatus(c, origin.pickupTime);
    const dist = haversineMeters(origin.lat, origin.lng, c.lat, c.lng);
    return `<div class="disclaimer" style="background:${c.is24h ? '#fff1f2' : '#fff7e6'};color:#191f28;margin-top:10px">
      <strong>📷 ${escapeHtml(c.location)}</strong> (${formatDistance(dist)})<br/>
      <span style="color:${c.is24h ? '#e11d48' : '#b45309'};font-weight:700">${escapeHtml(st.label)}</span> · ${escapeHtml(c.hoursLabel)}<br/>
      촬영 반경 약 ${c.radiusMeters}m · ${escapeHtml(RULES.driverInsideRule)} (${escapeHtml(c.sourceCode)})
    </div>`;
  }
  if (selectedPin.kind === 'roadside') {
    const z = ROADSIDE_ZONES.find((x) => x.id === selectedPin.id);
    if (!z) return '';
    return `<div class="disclaimer" style="background:#e6f7ef;color:#191f28;margin-top:10px">
      <strong>🅿️ ${escapeHtml(z.name)}</strong> (확인일 ${escapeHtml(z.checkedDate)})<br/>
      ${escapeHtml(z.allowText)}<br/>
      ${escapeHtml(z.caution)}
    </div>`;
  }
  return '';
}

function renderMapTab() {
  const origin = getOrigin();
  const sortedCctvs = CCTVS.map((c) => ({
    ...c,
    distance: haversineMeters(origin.lat, origin.lng, c.lat, c.lng),
    status: evaluateCctvStatus(c, origin.pickupTime),
  })).sort((a, b) => Number(b.is24h) - Number(a.is24h) || a.distance - b.distance);

  const cctvRows = sortedCctvs
    .map(
      (c) => `<li class="lot-item">
        <div class="lot-top">
          <p class="lot-name">${escapeHtml(c.location)}</p>
          <span class="lot-dist">${formatDistance(c.distance)}</span>
        </div>
        <div class="badges">
          <span class="badge ${c.is24h ? 'red' : c.status.active ? 'amber' : ''}">${escapeHtml(c.status.label)}</span>
          <span class="badge">${escapeHtml(c.hoursLabel)}</span>
          <span class="badge">반경 ${c.radiusMeters}m</span>
        </div>
        <p class="lot-addr">${escapeHtml(RULES.driverInsideRule)} · 출처 ${escapeHtml(c.sourceCode)}</p>
      </li>`,
    )
    .join('');

  return `
    ${renderOriginBanner()}

    <section class="card">
      <div class="card-head">
        <h2>단속 CCTV · 합법 주차 지도</h2>
        <span class="badge">OA-20494</span>
      </div>
      <div class="seg-row" style="margin-top:0">
        <button class="pill soft ${mapLayers.cctv ? 'on' : ''}" data-layer="cctv">단속 CCTV</button>
        <button class="pill soft ${mapLayers.parking ? 'on' : ''}" data-layer="parking">공영주차장</button>
        <button class="pill soft ${mapLayers.roadside ? 'on' : ''}" data-layer="roadside">길가 허용</button>
      </div>
      ${renderDaechiMap({
        origin,
        publicLots: PUBLIC_LOTS,
        cctvs: CCTVS,
        roadsideZones: ROADSIDE_ZONES,
        pickupTime: origin.pickupTime,
        layers: mapLayers,
        selectedPinId: selectedPin?.id || null,
      })}
      ${renderSelectedPinCard(origin)}
      <p class="disclaimer">지도 핀을 누르면 공영주차장 요금 상세나 CCTV 100m 단속 반경·운영시간을 바로 확인할 수 있어요.</p>
    </section>

    <section class="card">
      <div class="card-head">
        <h2>대치동 단속 CCTV 목록 (${CCTVS.length}대)</h2>
        <span class="badge red">일부 24시간</span>
      </div>
      <ul class="list">${cctvRows}</ul>
    </section>

    <section class="card notice-card">
      <div class="card-head">
        <h2>${escapeHtml(ALERT_SVC.name)}</h2>
        <span class="badge public">공식</span>
      </div>
      <p style="margin:0 0 8px;font-size:13.5px">${escapeHtml(ALERT_SVC.summary)}</p>
      <ul class="excl-list">
        ${ALERT_SVC.exclusions.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}
      </ul>
      <a class="btn primary full" href="${escapeHtml(ALERT_SVC.url)}" target="_blank" rel="noopener noreferrer">강남구 별별강남 공식 가입 안내 보기</a>
    </section>
  `;
}

/**
 * 단속 경고 화면 렌더링.
 *
 * 과태료 금액 공식 출처 확인 (2026-12-08, 법제처 국가법령정보센터 law.go.kr · 대통령령 제36881호, 2026.12.3. 시행):
 * - 일반 주정차 금지 위반(횡단보도·버스정류장·교차로 모퉁이 등):
 *   도로교통법 시행령 [별표 6] 제6호(제88조제4항 본문 관련) — 승용자동차등 4만원 (같은 장소 2시간 이상 5만원)
 * - 소화전(소방시설 주변 5m 이내, 안전표지·적색 노면표시 설치 구간):
 *   도로교통법 시행령 [별표 6] 제6호의2 가목 — 승용자동차등 8만원 (같은 장소 2시간 이상 9만원, 일반 대비 2배)
 * - 어린이보호구역(스쿨존, 제88조제4항 단서 적용):
 *   도로교통법 시행령 [별표 7] 제3호 가목 — 승용자동차등 12만원 (같은 장소 2시간 이상 13만원, 일반 대비 3배)
 */
function renderWarningTab() {
  const zoneCards = INSTANT_ZONES.map(
    (z) => `<div class="zone-card">
      <div class="z-head">
        <span class="z-name">🚫 ${escapeHtml(z.name)}</span>
        <span class="badge red">잠깐도 안 됨</span>
      </div>
      <p class="z-rule">${escapeHtml(z.rule)}</p>
      <p class="z-warn">${escapeHtml(z.warning)}</p>
    </div>`,
  ).join('');

  return `
    <div class="warn-hero" role="alert">
      <h2>잠깐도 안 됨 · 주민신고 즉시 단속 구역</h2>
      <p>아래 5곳은 5분 유예 없이 안전신문고 주민신고로 즉시 과태료가 부과돼요. 하원 대기 중이라도 반드시 합법 주차장을 이용해 주세요.</p>
    </div>

    <section class="card danger-card" aria-label="주민신고 즉시 단속 장소">
      <div class="card-head">
        <h2>주민신고 즉시 단속 5대 장소</h2>
        <span class="badge red">유예 없음</span>
      </div>
      ${zoneCards}
      <p class="disclaimer">
        <strong>과태료 출처:</strong> 도로교통법 시행령 별표 6(제6호 일반 4만원 · 제6호의2 가목 소화전 안전표지 구간 8만원) · 별표 7(제3호 가목 어린이보호구역 12만원). 승용자동차등 기준이며 같은 장소 2시간 이상 위반 시 1만원 가산돼요.
      </p>
    </section>

    <section class="card" aria-label="강남구 고정형 CCTV 일반기준">
      <div class="card-head">
        <h2>강남구 고정형 CCTV 단속 기준</h2>
        <span class="badge">gangnam.go.kr</span>
      </div>
      <div class="rule-grid">
        <div class="rule-box">
          <span class="k">강남구 고정형 CCTV</span>
          <span class="v">총 ${RULES.totalUnits}대</span>
        </div>
        <div class="rule-box">
          <span class="k">촬영 반경</span>
          <span class="v">약 ${RULES.radiusMeters}m 내외</span>
        </div>
        <div class="rule-box">
          <span class="k">간선도로 운영시간</span>
          <span class="v">${escapeHtml(RULES.arterialHours)}</span>
        </div>
        <div class="rule-box">
          <span class="k">이면도로 운영시간</span>
          <span class="v">${escapeHtml(RULES.sideStreetHours)}</span>
        </div>
      </div>
      <p class="disclaimer" style="background:#fff1f2;color:#9f1239">
        <strong>핵심 주의:</strong> ${escapeHtml(RULES.driverInsideRule)}<br/>
        <strong>대치동 특수:</strong> ${escapeHtml(RULES.daechi24hNote)}
      </p>
    </section>

    <section class="card notice-card" aria-label="별별강남 단속 문자 알림 안내">
      <div class="card-head">
        <h2>${escapeHtml(ALERT_SVC.name)}</h2>
        <span class="badge public">사전 알림</span>
      </div>
      <p style="margin:0 0 6px;font-size:13.5px">${escapeHtml(ALERT_SVC.summary)}</p>
      <p style="margin:0 0 4px;font-size:12.5px;font-weight:700;color:#9f1239">※ 별별강남 알림 제외 범위 (반드시 확인)</p>
      <ul class="excl-list">
        ${ALERT_SVC.exclusions.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}
      </ul>
      <a class="btn primary full" href="${escapeHtml(ALERT_SVC.url)}" target="_blank" rel="noopener noreferrer">강남구 공식 서비스(별별강남) 가입 안내</a>
    </section>

    <section class="card">
      <div class="card-head">
        <h2>내 학원·하원 기준 & 바로가기</h2>
        <button type="button" class="btn tonal sm" id="openAcademyBtn">기준 설정</button>
      </div>
      <p style="margin:0 0 8px;font-size:13px;color:var(--sub)">
        현재 기준: <strong>${escapeHtml(getOrigin().label)}</strong> · 하원 <strong>${escapeHtml(getOrigin().pickupTime)}</strong>
      </p>
      <button type="button" class="btn ghost sm" id="openShortcutGuide">홈 화면 바로가기 안내</button>
    </section>
  `;
}

function render() {
  view.innerHTML = `
    <header class="top">
      <span class="top-badge">서울 강남구 대치동 · 합법 주차 & 단속 예방</span>
      <h1>대치동 하원 주차</h1>
      <p class="subtitle">공영주차장·짧은 주차 요금·단속 CCTV·즉시단속 구역을 한눈에</p>
    </header>

    <nav class="tabs" role="tablist" aria-label="주요 화면">
      <button class="tab ${tab === 'parking' ? 'active' : ''}" role="tab" aria-selected="${tab === 'parking'}" data-tab="parking">주차 찾기</button>
      <button class="tab ${tab === 'map' ? 'active' : ''}" role="tab" aria-selected="${tab === 'map'}" data-tab="map">단속 지도</button>
      <button class="tab ${tab === 'warning' ? 'active' : ''}" role="tab" aria-selected="${tab === 'warning'}" data-tab="warning" data-ad="${tab !== 'warning' && interstitialReady() ? '1' : '0'}">${tab !== 'warning' && interstitialReady() ? '<span class="ad-badge">AD</span>' : ''}단속 경고</button>
    </nav>

    ${tab === 'parking' ? renderParkingTab() : tab === 'map' ? renderMapTab() : renderWarningTab()}

    <footer class="footer-note">
      <p><strong>자료 출처 (확인일 ${escapeHtml(META.checkedDate)})</strong></p>
      <p>• ${escapeHtml(META.sources.publicParking)}</p>
      <p>• ${escapeHtml(META.sources.realtimeParking)}</p>
      <p>• ${escapeHtml(META.sources.cctv)}</p>
      <p>• ${escapeHtml(META.sources.roadside)}</p>
      <p>• ${escapeHtml(META.sources.privateParking)}</p>
      ${META.sources.fines ? `<p>• ${escapeHtml(META.sources.fines)}</p>` : ''}
      <p>합법 주차장 이용과 단속 구역 예방을 위한 안내 서비스이며, 모든 설정과 즐겨찾기는 로그인 없이 기기에만 저장돼요.</p>
    </footer>
  `;

  searchController.reset(searchQuery);
  syncBackHandler();
}

function updateWarningTabAdBadge() {
  const warningTab = view.querySelector('[data-tab="warning"]');
  if (!warningTab) return;
  const showAd = tab !== 'warning' && interstitialReady();
  warningTab.dataset.ad = showAd ? '1' : '0';
  warningTab.innerHTML = `${showAd ? '<span class="ad-badge">AD</span>' : ''}단속 경고`;
}

view.addEventListener('click', (e) => {
  const pinEl = e.target.closest('[data-map-pin]');
  if (pinEl) {
    const [kind, id] = pinEl.dataset.mapPin.split(':');
    if (kind === 'parking') {
      const lot = getMergedLots().find((x) => x.id === id);
      if (lot) openLotDetailSheet(lot);
      return;
    }
    selectedPin = { kind, id };
    render();
    return;
  }

  const btn = e.target.closest('button');
  if (!btn) return;

  if (btn.dataset.tab) return switchTab(btn.dataset.tab, btn.dataset.ad === '1');
  if (btn.id === 'openAcademyBtn') return openAcademySheet();
  if (btn.id === 'openShortcutGuide') return openShortcutGuideSheet();
  if (btn.id === 'dismissShortcut') {
    state = { ...state, shortcutDismissed: true };
    persist();
    return render();
  }
  if (btn.dataset.retryKakao === '1') {
    refreshKakaoPrivateLots();
    return;
  }
  if (btn.dataset.filter) {
    filter = btn.dataset.filter;
    syncParkingViewOrRender();
    return;
  }
  if (btn.dataset.layer) {
    mapLayers = { ...mapLayers, [btn.dataset.layer]: !mapLayers[btn.dataset.layer] };
    return render();
  }
  if (btn.dataset.lotDetail) {
    const lot = getMergedLots().find((x) => x.id === btn.dataset.lotDetail);
    if (lot) openLotDetailSheet(lot);
    return;
  }
  if (btn.dataset.toggleFav) {
    const lot = getMergedLots().find((x) => x.id === btn.dataset.toggleFav);
    if (!lot) return;
    if (lot.kind === 'kakao') {
      state = toggleFavoriteKakao(state, { placeId: lot.placeId, placeUrl: lot.placeUrl });
    } else {
      state = toggleFavoritePublic(state, lot.id);
    }
    persist();
    syncParkingViewOrRender();
    return;
  }
  if (btn.dataset.removeKakaoFav) {
    state = toggleFavoriteKakao(state, { placeId: btn.dataset.removeKakaoFav, placeUrl: '' });
    persist();
    syncParkingViewOrRender();
    return;
  }
});

view.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const pinEl = e.target.closest('[data-map-pin]');
  if (!pinEl) return;
  e.preventDefault();
  pinEl.dispatchEvent(new MouseEvent('click', { bubbles: true }));
});

const searchController = createSearchInputController({
  debounceMs: 150,
  onQueryChange: (nextQuery) => {
    searchQuery = nextQuery;
    syncParkingViewOrRender();
  },
});

bindSearchInputEvents(view, 'searchInput', searchController);

async function init() {
  state = normalizeState(await loadJSON(STORAGE_KEY, null), HUBS[0]);
  const params = new URLSearchParams(window.location.search);
  const initialTab = params.get('tab');
  if (['parking', 'map', 'warning'].includes(initialTab)) tab = initialTab;

  onInterstitialChange(() => updateWarningTabAdBadge());
  render();

  const detailId = params.get('detail');
  if (detailId) {
    const lot = getMergedLots().find((x) => x.id === detailId);
    if (lot) openLotDetailSheet(lot);
  }

  refreshKakaoPrivateLots();
  startAds(document.getElementById('ad-banner'));
}

init();
