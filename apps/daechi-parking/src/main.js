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
  logEvent,
  requestReviewOnce,
  shareScreen,
} from './platform.js';
import {
  haversineMeters,
  formatDistance,
  walkingMinutes,
  formatWon,
  formatLotFeeOneLine,
  formatPublicLotCategory,
  getFreeMinutesBadgeText,
  getParkingMethodInfo,
  getCurrentKstHHMM,
  mergeParkingResults,
  evaluateCctvStatus,
  evaluateRoadsideZone,
  normalizePickupTimeInput,
  getLotTimeFeeStatus,
  getNextRoadsideOpening,
  applyTimeFeeToShortFees,
  formatLotFeeDisplay,
  formatLotDetailMeta,
} from './parking-logic.js';
import {
  hasKakaoSource,
  searchPrivateParkingKakao,
  searchLocationsKakao,
  describeKakaoStatus,
  extractSeoulDistrict,
} from './kakao-places.js';
import { createSearchInputController, bindSearchInputEvents } from './search-input.js';
import {
  STORAGE_KEY,
  createInitialState,
  normalizeState,
  setMyAcademy,
  roundCoord5,
  toggleFavoritePublic,
  toggleFavoriteKakao,
} from './store.js';
import { mountInteractiveMap, isInsideDaechiSvgBounds, formatParkingMapBadge } from './map-view.js';

const view = document.getElementById('view');
const META = dataset.meta;
const RULES = dataset.gangnamCctvRules;
const ALERT_SVC = dataset.alertService;
const INSTANT_ZONES = dataset.instantFineZones;
const HUBS = dataset.hubs;
const PUBLIC_LOTS = dataset.publicLots;
const CCTVS = dataset.cctvs;
const ROADSIDE_ZONES = dataset.roadsideZones;

const QUICK_JUMP_CHIPS = [
  { id: 'eunma', shortLabel: '은마사거리', lat: 37.4981, lng: 127.0626 },
  { id: 'daechi-stn', shortLabel: '대치역', lat: 37.4946, lng: 127.0636 },
  { id: 'hanti-stn', shortLabel: '한티역', lat: 37.4962, lng: 127.0529 },
  { id: 'daechi-sagori', shortLabel: '대치사거리', lat: 37.5038, lng: 127.0604 },
  { id: 'hangnyeoul-stn', shortLabel: '학여울역', lat: 37.4967, lng: 127.0706 },
];

let state = createInitialState(HUBS[0]);
let tab = 'parking'; // 'parking' | 'map' | 'warning'
let searchQuery = '';
let filter = 'all'; // 'all' | 'realtime' | 'public' | 'favorite'
let searchHelpOpen = false;
let enforcementTimeMode = 'now'; // 'now' | 'custom'
let customEnforcementTime = '';
let mapLayers = { cctv: true, parking: true, roadside: true };
let selectedPin = null; // { kind, id }
let mapPickMode = false;
let mapCrosshairCoord = null;
let sheetOpen = false;

let activeMapController = null;
let activeSheetCleanup = null;

// 카카오 PK6 민영 주차장 검색 결과는 정책상 세션 메모리에만 유지 (스토리지 저장 금지)
let kakaoStatus = hasKakaoSource() ? 'idle' : 'no-key';
let kakaoReason = hasKakaoSource() ? '' : 'no-key';
let kakaoLivePlaces = [];
let kakaoRequestSeq = 0;

function persist() {
  saveJSON(STORAGE_KEY, state);
}

// 리뷰 요청은 첫 길찾기(대표 전환) 직후 한 번만. 기기 저장 상태와 따로 둠(저장 항목 최소화).
const REVIEW_KEY = 'daechi-parking:review-requested';
let reviewRequested = true;
loadJSON(REVIEW_KEY, false).then((v) => {
  reviewRequested = Boolean(v);
});

function onNavigate(kind) {
  logEvent('parking_navigate', { kind });
  if (!reviewRequested) {
    reviewRequested = true;
    saveJSON(REVIEW_KEY, true);
    setTimeout(() => requestReviewOnce(), 1500);
  }
}

function getKakaoDirectionsUrl(lot) {
  if (!lot || !Number.isFinite(lot.lat) || !Number.isFinite(lot.lng)) return '';
  const name = String(lot.name || '주차장').replace(/,/g, ' ');
  return `https://map.kakao.com/link/to/${encodeURIComponent(name)},${lot.lat},${lot.lng}`;
}

function renderTimeFeeBadge(lot, pickupTime, { compact = false } = {}) {
  const st = getLotTimeFeeStatus(lot, pickupTime);
  // 주말 안내는 목록마다 반복하지 않고 상세에서만 한 줄로
  if (!st.kind || st.kind === 'weekend-check') return '';
  const cls = st.kind === 'free-offhours' ? 'badge free-highlight' : st.kind === 'night-discount' ? 'badge realtime' : 'badge';
  const text = compact && st.cardBadgeLabel ? st.cardBadgeLabel : st.label;
  return `<span class="${cls}" data-time-fee="${st.kind}">${escapeHtml(text)}</span>`;
}

function renderLotFeeLine(lot, timeSt, origin, { extraClass = '' } = {}) {
  const display = formatLotFeeDisplay(lot, timeSt, {
    isNowTime: origin.isNowTime,
    pickupTime: origin.pickupTime,
  });
  const extra = extraClass ? ` ${extraClass}` : '';
  if (display.mode === 'night' || display.mode === 'free') {
    return {
      display,
      html: `<p class="lot-fee-line is-applied${extra}" data-lot-fee-line="public" data-fee-mode="${display.mode}"><strong class="lot-fee-applied">${escapeHtml(display.primary)}</strong>${
        display.secondary ? `<span class="lot-fee-base">${escapeHtml(display.secondary)}</span>` : ''
      }</p>`,
    };
  }
  return {
    display,
    html: `<p class="lot-fee-line${extra}" data-lot-fee-line="public"><span class="lot-fee-label">${escapeHtml(display.label)}</span><strong>${escapeHtml(display.primary)}</strong></p>`,
  };
}

// 하원 시각 기준 요금 칩(야간 감면·운영시간 밖 0원 반영). 조정되면 칩 아래에 기본가를 작게 보여 두 값이 헷갈리지 않게 한다.
function renderShortFeeChips(lot, status) {
  const { adjusted, fees } = applyTimeFeeToShortFees(lot.shortFees, status);
  const chips = fees
    .map(
      (f) =>
        `<div class="fee-chip"><span class="t">${escapeHtml(f.label)}</span><span class="v">${formatWon(f.fee)}</span>${
          adjusted && f.baseFee !== f.fee ? `<span class="b">기본가 ${formatWon(f.baseFee)}</span>` : ''
        }</div>`,
    )
    .join('');
  return { adjusted, chips };
}

function timeFeeCaption(status, pickupTime) {
  if (status?.caption) return `${pickupTime} 기준 ${status.caption}`;
  if (status?.kind === 'night-discount') return `${pickupTime} 기준 야간 50% 감면 반영`;
  if (status?.kind === 'free-offhours') return `${pickupTime} 기준 운영시간 밖 0원`;
  return '';
}

function formatCoordPair(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return '-';
  return `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`;
}

function getEnforcementTimeInfo() {
  if (enforcementTimeMode === 'custom') {
    const normalized = normalizePickupTimeInput(customEnforcementTime);
    if (normalized) {
      return {
        time: normalized,
        isNow: false,
        badgeLabel: `${normalized} 기준`,
      };
    }
  }
  const nowHHMM = getCurrentKstHHMM();
  return {
    time: nowHHMM,
    isNow: true,
    badgeLabel: `지금 ${nowHHMM} 기준`,
  };
}

function getOrigin() {
  const defaultName = HUBS[0]?.name || '은마아파트 입구 사거리';
  const label = state.myAcademy.configured
    ? state.myAcademy.name || `내 학원 위치 (${formatCoordPair(state.myAcademy.lat, state.myAcademy.lng)})`
    : defaultName;
  const timeInfo = getEnforcementTimeInfo();
  return {
    lat: state.myAcademy.lat,
    lng: state.myAcademy.lng,
    label,
    pickupTime: timeInfo.time,
    isNowTime: timeInfo.isNow,
    timeBadgeLabel: timeInfo.badgeLabel,
  };
}

function destroyMainMap() {
  if (activeMapController) {
    activeMapController.destroy();
    activeMapController = null;
  }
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
    mapPickMode = false;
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
  } else if (tab !== 'map') {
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
  if (activeSheetCleanup) {
    activeSheetCleanup();
    activeSheetCleanup = null;
  }
  const el = document.getElementById('sheet');
  if (el) el.remove();
  sheetOpen = false;
  syncBackHandler();
}

function openSheet(html, onSubmit, { sheetClass = '' } = {}) {
  closeSheet();
  sheetOpen = true;
  const wrap = document.createElement('div');
  wrap.id = 'sheet';
  wrap.className = 'sheet-backdrop';
  const cls = sheetClass ? `sheet ${sheetClass}` : 'sheet';
  wrap.innerHTML = `<div class="${cls}" role="dialog" aria-modal="true">${html}</div>`;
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

function buildTimePickerFieldsHtml(initialTime, quickTimes = ['18:00', '19:00', '20:00', '21:50', '22:00', '23:00']) {
  const safeInit = normalizePickupTimeInput(initialTime) || getCurrentKstHHMM();
  const [initHour, initMin] = safeInit.split(':');
  const hourOptionsHtml = Array.from({ length: 24 }, (_, h) => {
    const val = String(h).padStart(2, '0');
    return `<option value="${val}"${val === initHour ? ' selected' : ''}>${val}시</option>`;
  }).join('');
  const minValues = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'));
  if (initMin && !minValues.includes(initMin)) {
    minValues.push(initMin);
    minValues.sort();
  }
  const minOptionsHtml = minValues
    .map((val) => `<option value="${val}"${val === initMin ? ' selected' : ''}>${val}분</option>`)
    .join('');

  const quickTimeButtonsHtml = quickTimes
    .map(
      (t) => `<button type="button" class="pill soft${safeInit === t ? ' on' : ''}" data-quick-time="${t}">${t}</button>`,
    )
    .join('');

  return { safeInit, hourOptionsHtml, minOptionsHtml, quickTimeButtonsHtml };
}

function bindTimePickerControls(wrap, { onUserEdit } = {}) {
  const pickupTimeInputEl = wrap.querySelector('#pickupTimeInput');
  const pickupHourSelectEl = wrap.querySelector('#pickupHourSelect');
  const pickupMinSelectEl = wrap.querySelector('#pickupMinSelect');
  const pickupTimeErrorEl = wrap.querySelector('#pickupTimeError');

  function syncQuickTimeHighlight(val) {
    wrap.querySelectorAll('[data-quick-time]').forEach((btn) => {
      btn.classList.toggle('on', btn.dataset.quickTime === val);
    });
  }

  function syncSelectsFromTime(hhmm) {
    const normalized = normalizePickupTimeInput(hhmm);
    if (!normalized) return;
    const [h, m] = normalized.split(':');
    if (pickupHourSelectEl) pickupHourSelectEl.value = h;
    if (pickupMinSelectEl) {
      if (!Array.from(pickupMinSelectEl.options).some((opt) => opt.value === m)) {
        const opt = document.createElement('option');
        opt.value = m;
        opt.textContent = `${m}분`;
        pickupMinSelectEl.appendChild(opt);
      }
      pickupMinSelectEl.value = m;
    }
  }

  function applyPickupTimeValue(nextVal, { formatInput = false, fromUser = false } = {}) {
    const normalized = normalizePickupTimeInput(nextVal);
    if (fromUser && typeof onUserEdit === 'function') onUserEdit(normalized);
    if (normalized) {
      if (formatInput && pickupTimeInputEl) pickupTimeInputEl.value = normalized;
      if (pickupTimeErrorEl) pickupTimeErrorEl.hidden = true;
      syncSelectsFromTime(normalized);
      syncQuickTimeHighlight(normalized);
    } else {
      syncQuickTimeHighlight('');
    }
  }

  if (pickupTimeInputEl) {
    pickupTimeInputEl.addEventListener('input', () => applyPickupTimeValue(pickupTimeInputEl.value, { fromUser: true }));
    pickupTimeInputEl.addEventListener('change', () =>
      applyPickupTimeValue(pickupTimeInputEl.value, { formatInput: true, fromUser: true }),
    );
    pickupTimeInputEl.addEventListener('blur', () =>
      applyPickupTimeValue(pickupTimeInputEl.value, { formatInput: true }),
    );
  }

  const handleTimeSelectChange = () => {
    if (!pickupHourSelectEl || !pickupMinSelectEl) return;
    const nextVal = `${pickupHourSelectEl.value}:${pickupMinSelectEl.value}`;
    if (pickupTimeInputEl) pickupTimeInputEl.value = nextVal;
    applyPickupTimeValue(nextVal, { formatInput: true, fromUser: true });
  };
  if (pickupHourSelectEl) pickupHourSelectEl.addEventListener('change', handleTimeSelectChange);
  if (pickupMinSelectEl) pickupMinSelectEl.addEventListener('change', handleTimeSelectChange);

  return {
    setTime(val, { fromUser = false } = {}) {
      if (pickupTimeInputEl) pickupTimeInputEl.value = val;
      applyPickupTimeValue(val, { formatInput: true, fromUser });
    },
  };
}

function openTimeSheet() {
  const nowKst = getCurrentKstHHMM();
  const timeInfo = getEnforcementTimeInfo();
  const { safeInit, hourOptionsHtml, minOptionsHtml, quickTimeButtonsHtml } = buildTimePickerFieldsHtml(
    timeInfo.time,
    ['07:30', '12:30', '19:00', '21:50', '22:30', '23:30'],
  );

  const wrap = openSheet(
    `<div class="sheet-title-row">
       <h2>단속 시간 기준 바꾸기</h2>
       <button type="button" class="sheet-close-btn" data-close-sheet aria-label="닫기">✕</button>
     </div>
     <p class="picker-guide">
       기본값은 <strong>지금 시각(KST ${escapeHtml(nowKst)})</strong>이에요. 다른 시각의 단속 CCTV·길가 허용 구역을 미리 확인하려면 시각을 바꿀 수 있어요.
     </p>
     <form id="timeSheetForm" novalidate>
       <div class="field">
         <span>단속 확인 시각 (24시간제 직접 입력 또는 선택)</span>
         <div class="time-picker-row">
           <input type="text" id="pickupTimeInput" name="pickupTime" inputmode="numeric" maxlength="8" value="${escapeHtml(safeInit)}" placeholder="예: 21:50, 23:30" aria-label="단속 기준 시각 24시간제 입력" autocomplete="off" required />
           <select id="pickupHourSelect" aria-label="기준 시 선택">${hourOptionsHtml}</select>
           <select id="pickupMinSelect" aria-label="기준 분 선택">${minOptionsHtml}</select>
         </div>
         <p id="pickupTimeError" class="field-error" hidden></p>
       </div>
       <div class="seg-row" id="quickTimeRow" style="margin:0 0 12px">
         ${quickTimeButtonsHtml}
       </div>
       <div class="sheet-actions">
         <button type="button" class="btn ghost" id="applyNowTimeBtn">지금 기준 (${escapeHtml(nowKst)})</button>
         <button type="submit" class="btn primary" id="applyCustomTimeBtn">이 시각 적용</button>
       </div>
     </form>`,
    (form) => {
      const fd = new FormData(form);
      const rawTime = String(fd.get('pickupTime') || '');
      const normalizedTime = normalizePickupTimeInput(rawTime);
      const timeErrEl = form.querySelector('#pickupTimeError');
      if (!normalizedTime) {
        if (timeErrEl) {
          timeErrEl.textContent = '시각은 00:00~23:59 형식으로 입력해 주세요 (예: 21:50, 23:30).';
          timeErrEl.hidden = false;
        }
        form.querySelector('#pickupTimeInput')?.focus();
        return false;
      }
      if (timeErrEl) timeErrEl.hidden = true;
      enforcementTimeMode = 'custom';
      customEnforcementTime = normalizedTime;
      return true;
    },
  );

  const timeControls = bindTimePickerControls(wrap);
  wrap.addEventListener('click', (e) => {
    const nowBtn = e.target.closest('#applyNowTimeBtn');
    if (nowBtn) {
      enforcementTimeMode = 'now';
      customEnforcementTime = '';
      closeSheet();
      render();
      return;
    }
    const qbtn = e.target.closest('[data-quick-time]');
    if (qbtn) {
      timeControls.setTime(qbtn.dataset.quickTime, { fromUser: true });
    }
  });
}

function openAcademySheet(prefill = {}) {
  const savedLat = roundCoord5(state.myAcademy.lat);
  const savedLng = roundCoord5(state.myAcademy.lng);
  const initialLat = Number.isFinite(prefill.lat) ? roundCoord5(prefill.lat) : savedLat;
  const initialLng = Number.isFinite(prefill.lng) ? roundCoord5(prefill.lng) : savedLng;
  let pickedCoord = { lat: initialLat, lng: initialLng };
  const prefillChanged =
    Number.isFinite(prefill.lat) &&
    Number.isFinite(prefill.lng) &&
    (initialLat !== savedLat || initialLng !== savedLng);
  // 위치 검색 결과는 시트 세션 메모리에만 유지하며 기기 저장소에 절대 저장하지 않는다.
  let locationResults = [];
  let locationSearchSeq = 0;

  const quickChipsHtml = QUICK_JUMP_CHIPS.map(
    (h) =>
      `<button type="button" class="pill soft" data-jump-lat="${h.lat}" data-jump-lng="${h.lng}">${escapeHtml(h.shortLabel)}</button>`,
  ).join('');

  const timeInfo = getEnforcementTimeInfo();
  const { safeInit, hourOptionsHtml, minOptionsHtml, quickTimeButtonsHtml } = buildTimePickerFieldsHtml(
    timeInfo.time,
    ['18:00', '19:00', '20:00', '21:50', '22:00', '23:00'],
  );
  let academyTimeEdited = false;
  let academyResetToNow = false;

  const wrap = openSheet(
    `<div class="sheet-header">
       <h2>내 학원 위치 · 하원 시간 정하기</h2>
       <button type="button" class="sheet-close-btn" data-close-sheet aria-label="닫기">✕</button>
     </div>

     <div class="sheet-body" id="academySheetBody">
       <p class="picker-guide">
         학원·건물·주소를 검색해 고르거나 지도에서 위치를 옮긴 뒤 아래 <strong>이 위치로 저장</strong>을 누르세요.
       </p>

       <div class="picker-search-box">
         <div class="picker-search-row">
           <input id="locationSearchInput" type="search" maxlength="60" placeholder="학원·건물·주소 검색 (예: 은마상가, 도곡로 450)" aria-label="학원 건물 주소 위치 검색" autocomplete="off" />
           <button type="button" class="btn tonal sm" id="locationSearchBtn">검색</button>
         </div>
         <div id="locationSearchStatus" class="picker-search-status" aria-live="polite"></div>
         <ul id="locationSearchResults" class="picker-results-list" hidden></ul>
       </div>

       <div class="picker-coord-bar${prefillChanged ? ' is-updated' : ''}" id="pickerCoordBar">
         <div>
           <span class="picker-coord-label">선택한 위치 좌표 (소수 5자리)</span>
           <strong id="pickedCoordText">${formatCoordPair(pickedCoord.lat, pickedCoord.lng)}</strong>
         </div>
         <span class="badge ${prefillChanged ? 'realtime' : 'public'}" id="pickedCoordBadge">${prefillChanged ? '변경됨 · 저장 대기' : '현재 기준 위치'}</span>
       </div>

       <div class="picker-quick-row" aria-label="대치동 빠른 이동">
         <span class="picker-quick-label">빠른 이동</span>
         <div class="seg-row" style="margin-top:0">${quickChipsHtml}</div>
       </div>

       <div id="academyPickerMap" class="picker-map-host"></div>

       <form id="academyForm" novalidate>
         <label class="field">
           <span>학원 이름 (직접 입력 · 선택)</span>
           <input name="name" maxlength="30" value="${escapeHtml(state.myAcademy.name)}" placeholder="예) 대치 ○○수학학원 (비워도 저장돼요)" />
         </label>
         <div class="field">
           <span>단속 확인·하원 시간 (24시간제 직접 입력 또는 선택)</span>
           <div class="time-picker-row">
             <input type="text" id="pickupTimeInput" name="pickupTime" inputmode="numeric" maxlength="8" value="${escapeHtml(safeInit)}" placeholder="예: 21:50, 23:30" aria-label="하원 예정 시간 24시간제 입력" autocomplete="off" required />
             <select id="pickupHourSelect" aria-label="하원 시 선택">${hourOptionsHtml}</select>
             <select id="pickupMinSelect" aria-label="하원 분 선택">${minOptionsHtml}</select>
           </div>
           <p id="pickupTimeError" class="field-error" hidden></p>
         </div>
         <div class="seg-row" id="quickTimeRow" style="margin:0 0 10px">
           <button type="button" class="pill soft${timeInfo.isNow ? ' on' : ''}" id="resetAcademyTimeNowBtn">지금 기준</button>
           ${quickTimeButtonsHtml}
         </div>
         <p class="disclaimer">
           사용자가 직접 고른 위치 좌표와 직접 입력한 학원 이름만 기기에 저장하며, 위치 권한(GPS)은 요청하지 않아요.
           카카오 장소 검색 결과 원본(이름·주소 묶음)은 저장하지 않아요.
         </p>
       </form>
     </div>

     <div class="sheet-footer">
       <div class="sheet-actions">
         <button type="button" class="btn ghost" data-close-sheet>취소</button>
         <button type="button" class="btn primary" id="saveAcademyBtn">이 위치로 저장</button>
       </div>
     </div>`,
    (form) => {
      const fd = new FormData(form);
      const rawTime = String(fd.get('pickupTime') || '');
      const normalizedTime = normalizePickupTimeInput(rawTime);
      const timeErrEl = form.querySelector('#pickupTimeError');
      if (!normalizedTime) {
        if (timeErrEl) {
          timeErrEl.textContent = '하원 시간은 00:00~23:59 형식으로 입력해 주세요 (예: 21:50, 23:30).';
          timeErrEl.hidden = false;
        }
        form.querySelector('#pickupTimeInput')?.focus();
        return false;
      }
      if (timeErrEl) timeErrEl.hidden = true;
      // 카카오 검색 결과 원본은 절대 전달·저장하지 않고, 사용자가 고른 좌표(소수 5자리)와 직접 적은 이름만 저장한다.
      state = setMyAcademy(state, {
        name: String(fd.get('name') || ''),
        lat: pickedCoord.lat,
        lng: pickedCoord.lng,
        pickupTime: normalizedTime,
      });
      if (academyResetToNow) {
        enforcementTimeMode = 'now';
        customEnforcementTime = '';
      } else if (academyTimeEdited) {
        enforcementTimeMode = 'custom';
        customEnforcementTime = normalizedTime;
      }
      persist();
      mapPickMode = false;
      refreshKakaoPrivateLots();
      return true;
    },
    { sheetClass: 'sheet-picker' },
  );

  const sheetBodyEl = wrap.querySelector('#academySheetBody');
  const coordBarEl = wrap.querySelector('#pickerCoordBar');
  const coordTextEl = wrap.querySelector('#pickedCoordText');
  const coordBadgeEl = wrap.querySelector('#pickedCoordBadge');
  const searchInputEl = wrap.querySelector('#locationSearchInput');
  const searchStatusEl = wrap.querySelector('#locationSearchStatus');
  const searchResultsEl = wrap.querySelector('#locationSearchResults');
  const pickerMapHost = wrap.querySelector('#academyPickerMap');
  const academyFormEl = wrap.querySelector('#academyForm');
  const resetNowPillEl = wrap.querySelector('#resetAcademyTimeNowBtn');

  const timeControls = bindTimePickerControls(wrap, {
    onUserEdit: () => {
      academyTimeEdited = true;
      academyResetToNow = false;
      if (resetNowPillEl) resetNowPillEl.classList.remove('on');
    },
  });

  function updatePickedCoord(nextLat, nextLng, noticeText = '') {
    if (!Number.isFinite(nextLat) || !Number.isFinite(nextLng)) return;
    pickedCoord = { lat: roundCoord5(nextLat), lng: roundCoord5(nextLng) };
    const changed = pickedCoord.lat !== savedLat || pickedCoord.lng !== savedLng;
    if (coordTextEl) {
      coordTextEl.textContent = formatCoordPair(pickedCoord.lat, pickedCoord.lng);
    }
    if (coordBarEl) {
      coordBarEl.classList.toggle('is-updated', changed);
    }
    if (coordBadgeEl) {
      coordBadgeEl.className = `badge ${changed ? 'realtime' : 'public'}`;
      coordBadgeEl.textContent = changed ? '변경됨 · 저장 대기' : '현재 기준 위치';
    }
    if (noticeText && searchStatusEl) {
      searchStatusEl.textContent = noticeText;
      searchStatusEl.className = 'picker-search-status ok';
    }
  }

  const pickerMap = mountInteractiveMap(pickerMapHost, {
    mode: 'picker',
    origin: pickedCoord,
    publicLots: PUBLIC_LOTS,
    cctvs: CCTVS,
    roadsideZones: ROADSIDE_ZONES,
    pickupTime: timeInfo.time,
    layers: { cctv: true, parking: true, roadside: false },
    onCenterChange: (coord) => {
      updatePickedCoord(coord.lat, coord.lng);
    },
    onLongPressCoord: (coord) => {
      pickerMap?.setCenter(coord.lat, coord.lng);
      updatePickedCoord(coord.lat, coord.lng, '길게 누른 지점으로 핀을 옮겼어요. 아래 "이 위치로 저장"을 눌러 적용하세요.');
    },
  });

  function renderLocationResults() {
    if (!searchResultsEl) return;
    if (!locationResults.length) {
      searchResultsEl.hidden = true;
      searchResultsEl.innerHTML = '';
      return;
    }
    searchResultsEl.hidden = false;
    searchResultsEl.innerHTML = locationResults
      .map((item, idx) => {
        const district = extractSeoulDistrict(item);
        const dist =
          Number.isFinite(item.lat) && Number.isFinite(item.lng)
            ? haversineMeters(pickedCoord.lat, pickedCoord.lng, item.lat, item.lng)
            : null;
        return `<li>
          <button type="button" class="picker-result-item" data-pick-result-idx="${idx}">
            <div class="picker-result-top">
              <span class="picker-result-name">${escapeHtml(item.name)}</span>
              <span class="picker-result-meta">
                ${district ? `<span class="badge public">${escapeHtml(district)}</span>` : ''}
                ${dist !== null ? `<span class="picker-result-dist">${formatDistance(dist)}</span>` : ''}
              </span>
            </div>
            <span class="picker-result-addr">${escapeHtml(item.roadAddress || item.address || '강남구 대치동 일대')}</span>
          </button>
        </li>`;
      })
      .join('');
  }

  async function runLocationSearch(rawQuery) {
    const q = String(rawQuery || '').trim();
    if (!q) {
      locationResults = [];
      renderLocationResults();
      if (searchStatusEl) {
        searchStatusEl.textContent = '검색할 학원·건물·주소를 입력해 주세요.';
        searchStatusEl.className = 'picker-search-status';
      }
      return;
    }

    // 모바일 WebView에서 검색 실행 시 소프트 키보드를 내려 결과 목록과 저장 버튼이 가려지지 않게 함
    if (searchInputEl && typeof searchInputEl.blur === 'function') {
      searchInputEl.blur();
    }

    const seq = ++locationSearchSeq;
    if (searchStatusEl) {
      searchStatusEl.textContent = '강남·대치동 일대 위치 검색 중…';
      searchStatusEl.className = 'picker-search-status info';
    }

    const res = await searchLocationsKakao({
      query: q,
      lat: pickedCoord.lat,
      lng: pickedCoord.lng,
    });
    if (seq !== locationSearchSeq || !document.body.contains(wrap)) return;

    if (res.status === 'ok') {
      locationResults = res.items;
      renderLocationResults();
      if (searchStatusEl) {
        searchStatusEl.textContent = `검색 결과 ${res.items.length}곳 (고르면 해당 좌표로 이동해요 · 원본 정보는 저장 안 함)`;
        searchStatusEl.className = 'picker-search-status ok';
      }
    } else if (res.status === 'empty') {
      locationResults = [];
      renderLocationResults();
      if (searchStatusEl) {
        searchStatusEl.textContent = '강남·대치동 범위에서 일치하는 위치를 찾지 못했어요. 지도에서 직접 찍어 보세요.';
        searchStatusEl.className = 'picker-search-status';
      }
    } else {
      locationResults = [];
      renderLocationResults();
      if (searchStatusEl) {
        searchStatusEl.innerHTML = `위치 검색에 실패했어요 <code class="status-code">${escapeHtml(res.reason || 'api-error')}</code> · 지도에서 직접 핀을 옮겨 정할 수 있어요.`;
        searchStatusEl.className = 'picker-search-status error';
      }
    }
  }

  // 결과 목록 터치/포인터 이벤트가 아래 지도나 백드롭으로 전파되지 않도록 격리
  if (searchResultsEl) {
    searchResultsEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    searchResultsEl.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
  }

  // 한글 IME 조합 보호 컨트롤러 (검색창 입력 시 조합 깨짐 방지)
  let composingLocation = false;
  if (searchInputEl) {
    searchInputEl.addEventListener('compositionstart', () => {
      composingLocation = true;
    });
    searchInputEl.addEventListener('compositionend', () => {
      composingLocation = false;
    });
    searchInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !composingLocation && !e.isComposing) {
        e.preventDefault();
        runLocationSearch(searchInputEl.value);
      }
    });
  }

  wrap.addEventListener('click', (e) => {
    const saveBtn = e.target.closest('#saveAcademyBtn');
    if (saveBtn && academyFormEl) {
      if (typeof academyFormEl.requestSubmit === 'function') {
        academyFormEl.requestSubmit();
      } else {
        academyFormEl.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
      }
      return;
    }

    const searchBtn = e.target.closest('#locationSearchBtn');
    if (searchBtn) {
      runLocationSearch(searchInputEl?.value || '');
      return;
    }

    const pickIdxBtn = e.target.closest('[data-pick-result-idx]');
    if (pickIdxBtn) {
      e.stopPropagation();
      const idx = Number(pickIdxBtn.dataset.pickResultIdx);
      const item = locationResults[idx];
      if (item && Number.isFinite(item.lat) && Number.isFinite(item.lng)) {
        if (searchInputEl && typeof searchInputEl.blur === 'function') {
          searchInputEl.blur();
        }
        pickerMap?.suppressNextTap(350);
        pickerMap?.setCenter(item.lat, item.lng, { kakaoLevel: 4, svgZoom: 1.8 });
        const outsideFallbackSvg =
          pickerMap?.getEngine() !== 'kakao' && !isInsideDaechiSvgBounds(item.lat, item.lng);
        const coordText = formatCoordPair(roundCoord5(item.lat), roundCoord5(item.lng));
        updatePickedCoord(
          item.lat,
          item.lng,
          outsideFallbackSvg
            ? `선택한 좌표(${coordText})로 지정했어요 (예비 지도 표시 범위 밖 · 좌표는 그대로 저장돼요). 아래 "이 위치로 저장"을 눌러 주세요.`
            : `선택한 좌표(${coordText})로 지도를 옮겼어요. 아래 "이 위치로 저장"을 누르면 바로 적용돼요.`,
        );
        // 선택 즉시 임시 검색 목록 정리
        locationResults = [];
        renderLocationResults();
        if (sheetBodyEl) sheetBodyEl.scrollTop = 0;
      }
      return;
    }

    const jumpBtn = e.target.closest('[data-jump-lat]');
    if (jumpBtn) {
      const lat = Number(jumpBtn.dataset.jumpLat);
      const lng = Number(jumpBtn.dataset.jumpLng);
      pickerMap?.suppressNextTap(300);
      pickerMap?.setCenter(lat, lng, { kakaoLevel: 4, svgZoom: 1.65 });
      updatePickedCoord(
        lat,
        lng,
        `${jumpBtn.textContent.trim()} 주변으로 지도를 옮겼어요. 아래 "이 위치로 저장"을 누르면 바로 적용돼요.`,
      );
      return;
    }

    const resetNowBtn = e.target.closest('#resetAcademyTimeNowBtn');
    if (resetNowBtn) {
      academyResetToNow = true;
      academyTimeEdited = false;
      timeControls.setTime(getCurrentKstHHMM(), { fromUser: false });
      resetNowBtn.classList.add('on');
      return;
    }

    const qbtn = e.target.closest('[data-quick-time]');
    if (qbtn) {
      timeControls.setTime(qbtn.dataset.quickTime, { fromUser: true });
    }
  });

  activeSheetCleanup = () => {
    pickerMap?.destroy();
    locationResults = [];
  };
}

function renderParkingMethodBadge(methodInfo) {
  const m = methodInfo || getParkingMethodInfo(null);
  if (!m.verified) return '';
  const cls = m.code === 'mechanical' ? 'badge method-mech' : 'badge method-self';
  return `<span class="${cls}" data-parking-method="${escapeHtml(m.code)}">${escapeHtml(m.label)}</span>`;
}

function getKakaoPlaceUrl(lot) {
  if (!lot) return '';
  const raw = String(lot.placeUrl || '').trim();
  if (/^https?:\/\//i.test(raw)) return raw;
  if (lot.placeId) return `https://place.map.kakao.com/${encodeURIComponent(lot.placeId)}`;
  return '';
}

function openLotDetailSheet(lot) {
  if (!lot) return;
  const origin = getOrigin();
  const isKakao = lot.kind === 'kakao';
  const methodInfo = lot.parkingMethodInfo || getParkingMethodInfo(lot);
  const displayCategory = isKakao ? '민영 주차장' : lot.displayCategory || formatPublicLotCategory(lot.category);
  const freeBadge = lot.freeMinutesBadge ?? getFreeMinutesBadgeText(lot);
  const feeOneLine = lot.feeOneLine || formatLotFeeOneLine(lot);
  const kakaoUrl = isKakao ? getKakaoPlaceUrl(lot) : '';
  const directionsUrl = !isKakao ? getKakaoDirectionsUrl(lot) : '';
  const timeFee = !isKakao ? getLotTimeFeeStatus(lot, origin.pickupTime) : { kind: null };
  const timeFeeNote =
    timeFee.detailNote ||
    (timeFee.kind === 'free-offhours'
      ? `${origin.pickupTime}은 이 노상 주차장의 평일 유료 운영시간(${lot.operatingHours}) 밖이에요. 강남구 조례상 운영시간 밖에는 요금을 받지 않을 수 있어 0원으로 봤어요. 현장 표지판을 먼저 확인해 주세요.`
      : timeFee.kind === 'night-discount'
        ? `강남구 구영 공영노외 주차장(1~3급지)은 20:00~다음 날 08:00 요금을 50% 자동 감면해요(2026.7.16 시행, 강남구 공지). 월 정기권은 제외예요.`
        : timeFee.kind === 'weekend-check'
          ? '데이터의 유료 운영시간은 평일 기준이에요. 주말·공휴일 요금은 현장 표지판을 확인해 주세요.'
          : '');
  logEvent('parking_detail_view', { kind: isKakao ? 'private' : 'public' });

  const detailFees = !isKakao ? renderShortFeeChips(lot, timeFee) : { adjusted: false, chips: '' };
  const feeCells = detailFees.chips;
  const detailFeeLine = !isKakao ? renderLotFeeLine(lot, timeFee, origin, { extraClass: 'detail-fee-line' }) : null;
  const detailFeeCaption = detailFees.adjusted && !timeFeeNote ? timeFeeCaption(timeFee, origin.pickupTime) : '';

  const availabilityBlock = isKakao
    ? `<div class="detail-cell"><span class="k">구분</span><span class="v">민영 주차장</span></div>
       <div class="detail-cell"><span class="k">기준 위치 거리</span><span class="v">${formatDistance(lot.distance)} (도보 ${lot.walkMin}분)</span></div>${
         methodInfo.verified
           ? `<div class="detail-cell"><span class="k">주차 방식</span><span class="v">${escapeHtml(methodInfo.label)}</span></div>
              <div class="detail-cell"><span class="k">요금 안내</span><span class="v">카카오맵에서 확인</span></div>`
           : ''
       }`
    : `<div class="detail-cell">
         <span class="k">${lot.realtimeAvailable !== null ? '서울시 실시간 잔여' : '총 주차 면수'}</span>
         <span class="v">${lot.realtimeAvailable !== null ? `${lot.realtimeAvailable}면 / 총 ${lot.totalSpaces}면` : `총 ${lot.totalSpaces}면`}</span>
       </div>
       <div class="detail-cell">
         <span class="k">기준 위치 거리</span>
         <span class="v">${formatDistance(lot.distance)} (도보 ${lot.walkMin}분)</span>
       </div>${
         methodInfo.verified
           ? `<div class="detail-cell">
                <span class="k">주차 방식</span>
                <span class="v">${escapeHtml(methodInfo.label)}</span>
              </div>
              <div class="detail-cell">
                <span class="k">무료 시간</span>
                <span class="v">${freeBadge ? escapeHtml(freeBadge) : '별도 무료 없음 (0분)'}</span>
              </div>`
           : ''
       }`;

  const unverifiedMethodNoteHtml = !methodInfo.verified
    ? `<p class="detail-method-note" data-detail-method="unknown">주차 방식: ${isKakao ? '제공 정보에 없음' : '공공데이터에 없음'}</p>`
    : '';

  const publicNoteText =
    lot.hasRealtime && lot.realtimeAvailable === null
      ? `서울시 공영주차장(OA-21709 수록 · 현재 앱에서는 총 ${lot.totalSpaces}면과 요금 기준만 안내해요).`
      : lot.note || '';
  const detailMeta = !isKakao ? formatLotDetailMeta(lot, publicNoteText) : null;

  const wrap = openSheet(
    `<div class="sheet-title-row">
       <h2>${escapeHtml(lot.name)}</h2>
       <button type="button" class="sheet-close-btn" data-close-sheet aria-label="닫기">✕</button>
     </div>
     <div class="badges" style="margin-bottom:8px">
       ${
         isKakao
           ? `<span class="badge kakao">민영 · 카카오맵</span>${renderParkingMethodBadge(methodInfo)}`
           : `<span class="badge public">${escapeHtml(displayCategory)}</span>${renderParkingMethodBadge(methodInfo)}${freeBadge ? `<span class="badge free-highlight">${escapeHtml(freeBadge)}</span>` : ''}`
       }
     </div>
     <p class="lot-addr" style="margin:0 0 8px">${escapeHtml(lot.address)}</p>

     <div class="detail-grid">${availabilityBlock}</div>
     ${unverifiedMethodNoteHtml}

     ${
       !isKakao
         ? `
       ${detailFeeLine ? detailFeeLine.html : ''}
       ${timeFeeNote ? `<p class="time-fee-note" data-time-fee="${timeFee.kind}">${renderTimeFeeBadge(lot, origin.pickupTime, { compact: true })} ${escapeHtml(timeFeeNote)}</p>` : ''}
       <h3 style="margin:12px 0 6px;font-size:14.5px">짧은 주차 예상 요금 (하원 대기 기준)</h3>
       ${detailFeeCaption ? `<p class="short-fees-cap" data-fee-adjusted="${timeFee.kind}">${escapeHtml(detailFeeCaption)}</p>` : ''}
       <div class="short-fees">${feeCells}</div>
       <div class="disclaimer detail-note-box">
         <p class="detail-note-body"><strong>요금 기준:</strong> ${escapeHtml(detailMeta.feeSummary)} · <strong>운영시간:</strong> ${escapeHtml(detailMeta.operatingHours)}</p>
         <p class="detail-note-body"><strong>출처:</strong> ${escapeHtml(lot.sourceCode)} (확인일 ${escapeHtml(lot.checkedDate)})</p>
         <p class="detail-note-body">${detailMeta.note ? `${escapeHtml(detailMeta.note)} · ` : ''}현장 요금표와 할인 조건에 따라 달라질 수 있어요.</p>
       </div>
     `
         : `
       <div class="disclaimer detail-note-box">
         <p class="detail-note-title"><strong>장소 검색: 카카오맵 오픈 API</strong></p>
         <p class="detail-note-body">민영 주차장의 상세 요금·운영시간은 카카오맵 상세 페이지에서 확인해 주세요. 카카오 정책상 이름·주소·좌표는 기기에 저장하지 않으며, 즐겨찾기 시 장소 ID와 링크만 보관해요.</p>
       </div>
     `
     }

     <p class="disclaimer" style="background:#fff1f2;color:#9f1239">
       합법 주차 구역 이용을 권장해요. 인근 도로 5분 이상 정차 시 운전자 탑승 상태에서도 단속될 수 있으며, 횡단보도·버스정류장·소화전·교차로 모퉁이·어린이보호구역은 잠깐도 정차할 수 없어요.
     </p>

     ${
       directionsUrl
         ? `<a class="btn primary full" style="margin-bottom:8px" href="${escapeHtml(directionsUrl)}" target="_blank" rel="noopener noreferrer" data-navigate="public">길찾기 (카카오맵)</a>`
         : ''
     }
     ${!isKakao ? '<button type="button" class="btn ghost full" style="margin-bottom:8px" id="sheetShareBtn">이 주차장 공유하기</button>' : ''}
     <div class="sheet-actions">
       <button type="button" class="btn ${lot.isFavorite ? 'danger' : 'tonal'}" id="sheetFavBtn">
         ${lot.isFavorite ? '즐겨찾기 해제' : '★ 즐겨찾기'}
       </button>
       ${
         isKakao && kakaoUrl
           ? `<a class="btn primary" href="${escapeHtml(kakaoUrl)}" target="_blank" rel="noopener noreferrer" data-navigate="private">요금은 카카오맵에서</a>`
           : `<button type="button" class="btn tonal" data-close-sheet>확인 (${escapeHtml(origin.timeBadgeLabel)})</button>`
       }
     </div>
     ${
       isKakao
         ? '<button type="button" class="btn ghost full" data-close-sheet style="margin-top:8px">닫기</button>'
         : ''
     }`,
  );

  wrap.querySelectorAll('[data-navigate]').forEach((a) => {
    a.addEventListener('click', () => onNavigate(a.dataset.navigate));
  });
  const shareBtn = wrap.querySelector('#sheetShareBtn');
  if (shareBtn) {
    shareBtn.addEventListener('click', () => {
      const feeText = isKakao ? '요금은 카카오맵에서 확인' : feeOneLine || lot.feeSummary || '';
      shareScreen({ detail: lot.id }, `대치동 ${lot.name} · ${feeText}`.trim());
      logEvent('parking_share', { kind: isKakao ? 'private' : 'public' });
    });
  }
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
  const allowedRoadsideCount = ROADSIDE_ZONES.filter((z) => evaluateRoadsideZone(z, origin.pickupTime).allowedNow).length;
  const timeText = origin.isNowTime
    ? `지금 ${escapeHtml(origin.pickupTime)} 기준 (KST)`
    : `${escapeHtml(origin.pickupTime)} 기준 (시각 변경, KST)`;
  return `
    <div class="origin-bar">
      <div class="origin-info">
        <div class="origin-title">
          ${state.myAcademy.configured ? `📍 ${escapeHtml(origin.label)}` : `📍 기준 위치: ${escapeHtml(origin.label)}`}
        </div>
        <div class="origin-sub" id="originTimeSummary">
          <span class="origin-sub-item">🕐 <strong>${timeText}</strong></span>
          <span class="origin-sub-sep" aria-hidden="true">·</span>
          <span class="origin-sub-item">유효 단속 CCTV ${activeCctvCount}대</span>
          <span class="origin-sub-sep" aria-hidden="true">·</span>
          <span class="origin-sub-item">길가 허용 ${allowedRoadsideCount}곳</span>
        </div>
      </div>
      <div class="origin-actions">
        <button type="button" class="btn tonal sm" id="openAcademyBtn">${state.myAcademy.configured ? '위치 변경' : '위치 정하기'}</button>
        <button type="button" class="btn ghost sm" id="openTimeSheetBtn">시간 바꾸기</button>
        ${!origin.isNowTime ? '<button type="button" class="btn ghost sm" id="resetTimeNowBtn">지금 기준</button>' : ''}
      </div>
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

function getSavedOnlyKakaoFavorites() {
  if (filter !== 'favorite') return [];
  const liveKakaoIds = new Set(kakaoLivePlaces.map((k) => String(k.placeId)));
  return state.favoriteKakaoPlaces.filter((f) => !liveKakaoIds.has(f.placeId));
}

function renderParkingResultsInner(lots) {
  const origin = getOrigin();
  const pickupTime = origin.pickupTime;
  const rows = lots
    .map((lot) => {
      const isKakao = lot.kind === 'kakao';
      const methodInfo = lot.parkingMethodInfo || getParkingMethodInfo(lot);
      const freeBadge = lot.freeMinutesBadge ?? getFreeMinutesBadgeText(lot);
      const kakaoUrl = isKakao ? getKakaoPlaceUrl(lot) : '';

      const timeSt = !isKakao ? getLotTimeFeeStatus(lot, pickupTime) : { kind: null };
      const listFees = !isKakao ? renderShortFeeChips(lot, timeSt) : { adjusted: false, chips: '' };
      const publicFeeLine = !isKakao ? renderLotFeeLine(lot, timeSt, origin) : null;
      const feeLineHtml = !isKakao
        ? publicFeeLine.html
        : `<div class="lot-fee-line is-kakao" data-lot-fee-line="kakao">
             <span class="lot-fee-kakao-text">이 앱에는 민영 요금 정보가 없어요</span>
             ${
               kakaoUrl
                 ? `<a class="btn tonal sm kakao-fee-btn" href="${escapeHtml(kakaoUrl)}" target="_blank" rel="noopener noreferrer" data-navigate="private">요금은 카카오맵에서</a>`
                 : ''
             }
           </div>`;

      const signNoteHtml =
        !isKakao && publicFeeLine?.display.signNote
          ? `<p class="lot-sign-note" data-time-fee-caution="free-offhours">${escapeHtml(publicFeeLine.display.signNote)}</p>`
          : '';
      const feesHtml = !isKakao
        ? `${signNoteHtml}<div class="short-fees">
            ${listFees.chips}
          </div>`
        : '';

      const capacityBadge = isKakao
        ? `<span class="badge kakao">민영 · 카카오맵</span>`
        : lot.realtimeAvailable !== null
          ? `<span class="badge realtime">잔여 ${lot.realtimeAvailable}면 / 총 ${lot.totalSpaces}면</span>`
          : `<span class="badge public">총 ${lot.totalSpaces}면</span>`;

      const categoryBadge = isKakao
        ? ''
        : `<span class="badge">${escapeHtml(lot.displayCategory || formatPublicLotCategory(lot.category))}</span>`;
      const methodBadge = renderParkingMethodBadge(methodInfo);
      const freeBadgeHtml = !isKakao && freeBadge ? `<span class="badge free-highlight">${escapeHtml(freeBadge)}</span>` : '';
      const timeFeeBadgeHtml = !isKakao ? renderTimeFeeBadge(lot, pickupTime, { compact: true }) : '';

      return `<li class="lot-item" data-lot-kind="${isKakao ? 'kakao' : 'public'}">
        <div class="lot-top">
          <p class="lot-name">${escapeHtml(lot.name)}</p>
          <span class="lot-dist">${formatDistance(lot.distance)} · 도보 ${lot.walkMin}분</span>
        </div>
        <div class="badges">
          ${capacityBadge}
          ${categoryBadge}
          ${methodBadge}
          ${freeBadgeHtml}
          ${timeFeeBadgeHtml}
          ${lot.isFavorite ? '<span class="badge amber">★ 즐겨찾기</span>' : ''}
        </div>
        <p class="lot-addr">${escapeHtml(lot.address)}</p>
        ${feeLineHtml}
        ${feesHtml}
        <div class="lot-actions">
          <button type="button" class="btn tonal sm" data-lot-detail="${escapeHtml(lot.id)}">${isKakao ? '상세 보기' : '상세·요금 보기'}</button>
          <button type="button" class="btn ghost sm" data-toggle-fav="${escapeHtml(lot.id)}">${lot.isFavorite ? '★ 해제' : '☆ 즐겨찾기'}</button>
        </div>
      </li>`;
    })
    .join('');

  // 즐겨찾기에 저장된 카카오 placeId 중 현재 세션 검색에 없는 항목은 ID + place_url 링크만 안전하게 표시
  const savedOnlyKakao = getSavedOnlyKakaoFavorites();

  const savedOnlyKakaoHtml = savedOnlyKakao.length
    ? `<div class="disclaimer" style="margin-top:${lots.length ? '10px' : '0'}">
        <strong>저장된 민영 주차장 링크 (카카오 정책상 ID·URL만 보관)</strong>
        ${lots.length === 0 ? '<p style="margin:4px 0 0">현재 기준 위치 반경 500m 밖의 저장 민영 주차장은 링크로 표시돼요.</p>' : ''}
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
        ${lots.length === 0 ? '<button type="button" class="btn tonal sm" data-filter="all" style="margin-top:6px">전체 주차장 보기</button>' : ''}
      </div>`
    : '';

  let emptyHtml = '';
  if (!lots.length && !savedOnlyKakao.length) {
    if (filter === 'favorite') {
      const totalFavs = state.favoritePublicIds.length + state.favoriteKakaoPlaces.length;
      const favMsg =
        totalFavs === 0
          ? '즐겨찾기 필터가 선택되어 있고 저장된 주차장이 없어 0곳으로 보여요. 전체 필터로 바꾸면 현재 기준 위치 주변 주차장을 볼 수 있어요.'
          : '즐겨찾기 필터와 현재 검색어 조건에 맞는 주차장이 없어요.';
      emptyHtml = `<div class="empty-box">
        <p class="empty"><strong>즐겨찾기 필터가 켜져 있어요</strong><br/>${favMsg}</p>
        <button type="button" class="btn tonal sm" data-filter="all">전체 주차장 보기</button>
      </div>`;
    } else if (filter !== 'all') {
      emptyHtml = `<div class="empty-box">
        <p class="empty">선택한 필터 조건에 맞는 주차장이 없어요.</p>
        <button type="button" class="btn tonal sm" data-filter="all">전체 주차장 보기</button>
      </div>`;
    } else {
      emptyHtml = '<p class="empty">조건에 맞는 주차장이 없어요.</p>';
    }
  }

  return `
    ${lots.length ? `<ul class="list">${rows}</ul>` : emptyHtml}
    ${savedOnlyKakaoHtml}
  `;
}

function updateParkingMapSummaryBadge(visibleCount, totalCount) {
  const mapBadgeEl = document.getElementById('parkingMapSummaryBadge');
  if (mapBadgeEl) {
    mapBadgeEl.textContent = formatParkingMapBadge(visibleCount, totalCount);
  }
}

function updateParkingDynamicSections() {
  const lots = getMergedLots();
  const savedOnlyKakaoCount = getSavedOnlyKakaoFavorites().length;
  const publicShownLots = lots.filter((x) => x.kind === 'public');
  const kakaoShownLots = lots.filter((x) => x.kind === 'kakao');
  const kakaoShownCount = kakaoShownLots.length;
  const totalMapLots = publicShownLots.length + kakaoShownCount;

  const badgeEl = document.getElementById('parkingCountBadge');
  if (badgeEl) badgeEl.textContent = `${lots.length + savedOnlyKakaoCount}곳`;

  if (!(tab === 'parking' && activeMapController)) {
    updateParkingMapSummaryBadge(null, totalMapLots);
  }

  const statusEl = document.getElementById('kakaoStatusBox');
  if (statusEl) statusEl.innerHTML = renderKakaoStatusBanner(kakaoShownCount);

  const helpBtn = document.getElementById('toggleSearchHelpBtn');
  if (helpBtn) helpBtn.classList.toggle('has-alert', kakaoStatus === 'error');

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

  if (tab === 'parking' && activeMapController) {
    activeMapController.update({
      origin: getOrigin(),
      publicLots: publicShownLots,
      privateLots: kakaoShownLots,
    });
  }
}

function renderRoadsideZoneRow(z, origin, evalRes) {
  return `<li class="lot-item">
    <div class="lot-top">
      <p class="lot-name">${escapeHtml(z.name)}</p>
      <span class="lot-dist">${formatDistance(z.distance)}</span>
    </div>
    <div class="badges">
      <span class="badge ${evalRes.allowedNow ? 'realtime' : 'amber'}">${
        evalRes.allowedNow ? `${escapeHtml(origin.pickupTime)} 허용 · ${escapeHtml(evalRes.matchedLabel)}` : `${escapeHtml(origin.pickupTime)} 허용 외 시간`
      }</span>
      <span class="badge">확인일 ${escapeHtml(z.checkedDate)}</span>
    </div>
    <p class="lot-addr">${escapeHtml(z.allowText)}</p>
    <p class="lot-addr" style="color:#9f1239">${escapeHtml(z.caution)}</p>
  </li>`;
}

// 첫 화면 맨 위: 기준 위치에서 가장 가까운 공영주차장 한 줄 요약(검색어·필터와 상관없이 고정)
function renderNearestPublicSummary(origin) {
  const nearest = mergeParkingResults(PUBLIC_LOTS, [], origin, {})[0];
  if (!nearest) return '';
  const st = getLotTimeFeeStatus(nearest, origin.pickupTime);
  const hourFee = nearest.shortFees.find((f) => f.minutes === 60)?.fee;
  const feeText =
    st.kind === 'free-offhours' || st.kind === 'night-discount'
      ? st.label
      : hourFee !== null && hourFee !== undefined
        ? `1시간 ${formatWon(hourFee)}`
        : nearest.feeOneLine;
  return `<section class="card nearest-card" id="nearestPublicCard" aria-label="가장 가까운 공영주차장">
    <div class="nearest-row">
      <div>
        <p class="nearest-k">가장 가까운 공영주차장 (${escapeHtml(origin.timeBadgeLabel)})</p>
        <p class="nearest-name">${escapeHtml(nearest.name)}</p>
        <p class="nearest-sub">${formatDistance(nearest.distance)} · 도보 ${nearest.walkMin}분 · ${escapeHtml(feeText || '현장 요금표 확인')}</p>
      </div>
      <button type="button" class="btn tonal sm" data-lot-detail="${escapeHtml(nearest.id)}">상세</button>
    </div>
  </section>`;
}

function renderParkingTab() {
  const origin = getOrigin();
  const lots = getMergedLots();
  const savedOnlyKakaoCount = getSavedOnlyKakaoFavorites().length;
  const publicShownCount = lots.filter((x) => x.kind === 'public').length;
  const kakaoShownCount = lots.filter((x) => x.kind === 'kakao').length;

  const evaluatedRoadside = ROADSIDE_ZONES.map((z) => ({
    ...z,
    distance: haversineMeters(origin.lat, origin.lng, z.lat, z.lng),
    evalRes: evaluateRoadsideZone(z, origin.pickupTime),
  })).sort((a, b) => a.distance - b.distance);

  const allowedRoadside = evaluatedRoadside.filter((z) => z.evalRes.allowedNow);
  const inactiveRoadside = evaluatedRoadside.filter((z) => !z.evalRes.allowedNow);

  const nextOpening = allowedRoadside.length ? null : getNextRoadsideOpening(evaluatedRoadside, origin.pickupTime);
  const nextOpeningHtml = nextOpening
    ? `<p class="next-opening" id="roadsideNextOpening"><strong>${escapeHtml(nextOpening.start)}부터 ${nextOpening.count}곳</strong> 열려요${
        Number.isFinite(nextOpening.nearest) ? ` (가장 가까운 곳 ${formatDistance(nextOpening.nearest)})` : ''
      }</p>`
    : '';

  const allowedRoadsideHtml = allowedRoadside.length
    ? `<ul class="list">${allowedRoadside.map((z) => renderRoadsideZoneRow(z, origin, z.evalRes)).join('')}</ul>`
    : `<div class="empty-box" id="roadsideEmptyBox">
         ${nextOpeningHtml}
         <p class="empty"><strong>${origin.isNowTime ? `지금 ${escapeHtml(origin.pickupTime)}` : escapeHtml(origin.pickupTime)} 기준 허용 중인 길가 구역이 없어요.</strong><br/>대치동 길가 허용 구역은 점심(11:30~14:00)·야간(22:00~익일 06:00) 등 지정 시간대에만 운영돼요.</p>
         <button type="button" class="btn tonal sm" data-open-time-sheet="1">다른 시각 확인 (시간 바꾸기)</button>
       </div>`;

  const inactiveRoadsideHtml = inactiveRoadside.length
    ? `<details class="inactive-zones-details">
         <summary>허용 외 시간대 구역 ${inactiveRoadside.length}곳 보기</summary>
         <ul class="list">${inactiveRoadside.map((z) => renderRoadsideZoneRow(z, origin, z.evalRes)).join('')}</ul>
       </details>`
    : '';

  return `
    ${renderOriginBanner()}

    ${renderNearestPublicSummary(origin)}

    <section class="card" id="parkingSearchCard">
      <div class="card-head">
        <div class="card-head-title-group">
          <h2>학원가 합법 주차장 검색</h2>
          <button
            type="button"
            class="help-toggle-btn${searchHelpOpen ? ' on' : ''}${kakaoStatus === 'error' ? ' has-alert' : ''}"
            id="toggleSearchHelpBtn"
            aria-expanded="${searchHelpOpen ? 'true' : 'false'}"
            aria-controls="searchHelpPanel"
            aria-label="공공데이터 및 카카오 안내 보기"
            title="데이터 안내"
          >?</button>
        </div>
        <span class="badge" id="parkingCountBadge">${lots.length + savedOnlyKakaoCount}곳</span>
      </div>
      <input id="searchInput" type="search" value="${escapeHtml(searchQuery)}" placeholder="주차장 이름, 도로명, 대치동 지번 검색" aria-label="주차장 검색" autocomplete="off" />
      <div class="seg-row" id="parkingFilterRow" role="group" aria-label="주차장 필터">
        <button class="pill soft ${filter === 'all' ? 'on' : ''}" data-filter="all">전체</button>
        <button class="pill soft ${filter === 'realtime' ? 'on' : ''}" data-filter="realtime">서울시 공영 (2곳)</button>
        <button class="pill soft ${filter === 'public' ? 'on' : ''}" data-filter="public">공영만</button>
        <button class="pill soft ${filter === 'favorite' ? 'on' : ''}" data-filter="favorite">★ 즐겨찾기 (${state.favoritePublicIds.length + state.favoriteKakaoPlaces.length})</button>
      </div>
      <div id="searchHelpPanel" class="search-help-panel" ${searchHelpOpen ? '' : 'hidden'}>
        <p class="disclaimer">
          공영주차장은 서울시·강남구 공공데이터 기준 <strong>총 면수와 짧은 주차 요금</strong>을 표시해요. 실시간 잔여 대수는 현재 앱에서 조회하지 않아요.
        </p>
        <div id="kakaoStatusBox">${renderKakaoStatusBanner(kakaoShownCount)}</div>
      </div>
    </section>

    <section class="card" id="parkingMapCard" aria-label="주변 주차장 지도">
      <div class="card-head">
        <h2>주변 주차장 지도</h2>
        <span class="badge" id="parkingMapSummaryBadge">${escapeHtml(formatParkingMapBadge(null, publicShownCount + kakaoShownCount))}</span>
      </div>
      <div id="parkingMapHost" class="map-frame"></div>
    </section>

    <section class="card" id="parkingResultsCard" aria-label="주차장 검색 결과">
      ${renderParkingResultsInner(lots)}
    </section>

    <section class="card" id="roadsideZonesCard" aria-label="길가 주차 허용 구역">
      <div class="card-head">
        <h2>길가 주차 허용 구역 · 시간</h2>
        <span class="badge ${allowedRoadside.length > 0 ? 'realtime' : 'amber'}" id="roadsideValidBadge">${origin.isNowTime ? `지금 ${escapeHtml(origin.pickupTime)}` : escapeHtml(origin.pickupTime)} 허용 ${allowedRoadside.length}곳</span>
      </div>
      ${allowedRoadsideHtml}
      ${inactiveRoadsideHtml}
      <p class="disclaimer">출처: 공공데이터포털 강남구 주정차 허용 구역(data.go.kr 15037648, 데이터기준일 ${escapeHtml(META.datasetDates?.data15037648 || META.checkedDate)} · 확인일 ${escapeHtml(META.checkedDate)}). 도로 공사·임시 규제가 있을 수 있어 현장 표지판을 우선 확인해 주세요.</p>
    </section>
  `;
}

function mountParkingMap() {
  const host = document.getElementById('parkingMapHost');
  if (!host) return;
  const origin = getOrigin();
  const lots = getMergedLots();
  const publicShownLots = lots.filter((x) => x.kind === 'public');
  const kakaoShownLots = lots.filter((x) => x.kind === 'kakao');
  activeMapController = mountInteractiveMap(host, {
    mode: 'parking',
    origin,
    publicLots: publicShownLots,
    privateLots: kakaoShownLots,
    cctvs: [],
    roadsideZones: [],
    pickupTime: origin.pickupTime,
    layers: { cctv: false, parking: true, roadside: false },
    onSelectPin: ({ kind, id }) => {
      if (kind !== 'parking') return;
      const lot = getMergedLots().find((x) => x.id === id);
      if (lot) openLotDetailSheet(lot);
    },
    onLongPressCoord: (coord) => {
      openAcademySheet({ lat: coord.lat, lng: coord.lng });
    },
    onVisibleCountChange: ({ visible, total }) => {
      updateParkingMapSummaryBadge(visible, total);
    },
  });
}

function renderSelectedPinCard(origin) {
  if (!selectedPin) return '';
  if (selectedPin.kind === 'cctv') {
    const c = CCTVS.find((x) => x.id === selectedPin.id);
    if (!c) return '';
    const st = evaluateCctvStatus(c, origin.pickupTime);
    const dist = haversineMeters(origin.lat, origin.lng, c.lat, c.lng);
    return `<div class="disclaimer" style="background:${c.is24h ? '#fff1f2' : '#fff7e6'};color:#191f28;margin-top:10px">
      <strong>📷 ${escapeHtml(c.location)}</strong> (${formatDistance(dist)} · 도보 ${walkingMinutes(dist)}분)<br/>
      <span style="color:${c.is24h ? '#e11d48' : '#b45309'};font-weight:700">${escapeHtml(st.label)}</span> · ${escapeHtml(c.hoursLabel)}<br/>
      촬영 반경 약 ${c.radiusMeters}m · ${escapeHtml(RULES.driverInsideRule)} (${escapeHtml(c.sourceCode)})
    </div>`;
  }
  if (selectedPin.kind === 'roadside') {
    const z = ROADSIDE_ZONES.find((x) => x.id === selectedPin.id);
    if (!z) return '';
    const dist = haversineMeters(origin.lat, origin.lng, z.lat, z.lng);
    return `<div class="disclaimer" style="background:#e6f7ef;color:#191f28;margin-top:10px">
      <strong>🅿️ ${escapeHtml(z.name)}</strong> (${formatDistance(dist)} · 확인일 ${escapeHtml(z.checkedDate)})<br/>
      ${escapeHtml(z.allowText)}<br/>
      ${escapeHtml(z.caution)}
    </div>`;
  }
  return '';
}

function updateMapSelectedPinBox() {
  const box = document.getElementById('selectedPinBox');
  if (box) {
    box.innerHTML = renderSelectedPinCard(getOrigin());
  }
}

function updateMapPickBar() {
  const bar = document.getElementById('mapPickBar');
  const toggleBtn = document.getElementById('toggleMapPickBtn');
  if (toggleBtn) {
    toggleBtn.classList.toggle('on', mapPickMode);
    toggleBtn.textContent = mapPickMode ? '위치 찍는 중' : '위치 찍기';
  }
  if (!bar) return;
  if (!mapPickMode) {
    bar.hidden = true;
    bar.innerHTML = '';
    return;
  }
  const c = mapCrosshairCoord || activeMapController?.getCenter() || getOrigin();
  bar.hidden = false;
  bar.innerHTML = `
    <div class="map-pick-info">
      <strong>가운데 핀 좌표</strong>
      <span>${formatCoordPair(c.lat, c.lng)}</span>
    </div>
    <div class="map-pick-actions">
      <button type="button" class="btn ghost sm" id="cancelMapPickBtn">취소</button>
      <button type="button" class="btn primary sm" id="applyMapCenterBtn">이 좌표 선택</button>
    </div>
  `;
}

function renderCctvRow(c) {
  return `<li class="lot-item">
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
  </li>`;
}

function renderMapTab() {
  const origin = getOrigin();
  const sortedCctvs = CCTVS.map((c) => ({
    ...c,
    distance: haversineMeters(origin.lat, origin.lng, c.lat, c.lng),
    status: evaluateCctvStatus(c, origin.pickupTime),
  })).sort((a, b) => Number(b.is24h) - Number(a.is24h) || a.distance - b.distance);

  const activeCctvs = sortedCctvs.filter((c) => c.status.active);
  const inactiveCctvs = sortedCctvs.filter((c) => !c.status.active);
  const allowedRoadsideCount = ROADSIDE_ZONES.filter((z) => evaluateRoadsideZone(z, origin.pickupTime).allowedNow).length;

  const activeCctvHtml = activeCctvs.length
    ? `<ul class="list">${activeCctvs.map((c) => renderCctvRow(c)).join('')}</ul>`
    : `<div class="empty-box" id="cctvEmptyBox">
         <p class="empty"><strong>${origin.isNowTime ? `지금 ${escapeHtml(origin.pickupTime)}` : escapeHtml(origin.pickupTime)} 기준 운영 중인 일반 고정형 CCTV가 없어요 (0대).</strong><br/>다만 대치동 학원가 일부 24시간 상시 단속 구간과 5대 즉시단속 구역은 야간에도 단속돼요.</p>
         <button type="button" class="btn tonal sm" data-open-time-sheet="1">다른 시각 확인 (시간 바꾸기)</button>
       </div>`;

  const inactiveCctvHtml = inactiveCctvs.length
    ? `<details class="inactive-zones-details">
         <summary>운영 외 시간대 CCTV ${inactiveCctvs.length}대 보기</summary>
         <ul class="list">${inactiveCctvs.map((c) => renderCctvRow(c)).join('')}</ul>
       </details>`
    : '';

  return `
    ${renderOriginBanner()}

    <section class="card">
      <div class="card-head">
        <h2>단속 CCTV · 합법 주차 지도</h2>
        <span class="badge">${escapeHtml(origin.timeBadgeLabel)}</span>
      </div>
      <div class="seg-row" id="mapLayerRow" style="margin-top:0">
        <button class="pill soft ${mapLayers.cctv ? 'on' : ''}" data-layer="cctv">단속 CCTV (${activeCctvs.length})</button>
        <button class="pill soft ${mapLayers.parking ? 'on' : ''}" data-layer="parking">공영주차장</button>
        <button class="pill soft ${mapLayers.roadside ? 'on' : ''}" data-layer="roadside">길가 허용 (${allowedRoadsideCount})</button>
        <button class="pill soft ${mapPickMode ? 'on' : ''}" id="toggleMapPickBtn">${mapPickMode ? '위치 찍는 중' : '위치 찍기'}</button>
      </div>
      <div id="interactiveMapHost" class="map-frame"></div>
      <div id="mapPickBar" class="map-pick-bar" hidden></div>
      <div id="selectedPinBox">${renderSelectedPinCard(origin)}</div>
      <p class="disclaimer">${escapeHtml(origin.timeBadgeLabel)} 유효한 단속 CCTV(${activeCctvs.length}대)와 길가 허용 구역(${allowedRoadsideCount}곳)만 지도에 표시해요. 마커를 누르면 상세를 볼 수 있고, "시간 바꾸기"로 다른 시각을 확인할 수 있어요.</p>
    </section>

    <section class="card" id="mapCctvListCard">
      <div class="card-head">
        <h2>단속 CCTV 목록</h2>
        <span class="badge ${activeCctvs.length > 0 ? 'red' : 'amber'}" id="mapCctvCountBadge">${escapeHtml(origin.pickupTime)} 유효 ${activeCctvs.length}대 / 전체 ${CCTVS.length}대</span>
      </div>
      ${activeCctvHtml}
      ${inactiveCctvHtml}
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

function mountExploreMap() {
  const host = document.getElementById('interactiveMapHost');
  if (!host) return;
  const origin = getOrigin();
  mapCrosshairCoord = { lat: origin.lat, lng: origin.lng };
  activeMapController = mountInteractiveMap(host, {
    mode: 'explore',
    origin,
    publicLots: PUBLIC_LOTS,
    cctvs: CCTVS,
    roadsideZones: ROADSIDE_ZONES,
    pickupTime: origin.pickupTime,
    filterByActiveTime: true,
    layers: mapLayers,
    selectedPinId: selectedPin?.id || null,
    onSelectPin: ({ kind, id }) => {
      if (kind === 'parking') {
        const lot =
          getMergedLots().find((x) => x.id === id) ||
          mergeParkingResults(PUBLIC_LOTS, [], getOrigin(), {
            favoritePublicIds: state.favoritePublicIds,
          }).find((x) => x.id === id);
        if (lot) openLotDetailSheet(lot);
        return;
      }
      selectedPin = { kind, id };
      activeMapController?.update({ selectedPinId: id });
      updateMapSelectedPinBox();
    },
    onCenterChange: (coord) => {
      mapCrosshairCoord = coord;
      if (mapPickMode) updateMapPickBar();
    },
    onLongPressCoord: (coord) => {
      openAcademySheet({ lat: coord.lat, lng: coord.lng });
    },
  });
  activeMapController?.setCrosshairVisible(mapPickMode);
  updateMapPickBar();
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
function getInstantFineBadge(zone) {
  if (zone.id === 'hydrant') return '과태료 8만원 (2배)';
  if (zone.id === 'schoolzone') return '과태료 12만원 (3배)';
  return '과태료 4만원';
}

function renderWarningTab() {
  const origin = getOrigin();
  const activeCctvs = CCTVS.filter((c) => evaluateCctvStatus(c, origin.pickupTime).active);
  const activeCctvCount = activeCctvs.length;
  const count24h = CCTVS.filter((c) => c.is24h).length;
  const nearbyActiveCctvCount = activeCctvs.filter(
    (c) => haversineMeters(origin.lat, origin.lng, c.lat, c.lng) <= 300,
  ).length;
  const allowedRoadsideCount = ROADSIDE_ZONES.filter((z) => evaluateRoadsideZone(z, origin.pickupTime).allowedNow).length;

  const timeStatusBadge =
    activeCctvCount > 0
      ? `<span class="badge red">단속 CCTV ${activeCctvCount}대 운영 중</span>`
      : `<span class="badge amber">일반 CCTV 운영 외 · 즉시 단속 구역 주의</span>`;

  const timeHeadingPrefix = origin.isNowTime ? `지금 ${escapeHtml(origin.pickupTime)}` : escapeHtml(origin.pickupTime);
  const timeStatusSummary =
    activeCctvCount > 0
      ? `<strong>${timeHeadingPrefix}</strong> 기준 대치동 고정형 CCTV <strong>${activeCctvCount}대</strong>가 운영 중이며, 기준 위치 300m 이내에 <strong>${nearbyActiveCctvCount}대</strong>가 있어요. 5분 이상 정차 시 운전자 탑승 상태에서도 단속돼요.`
      : count24h > 0
        ? `<strong>${timeHeadingPrefix}은</strong> 일반 고정형 CCTV 운영 외 시간대(운영 중 <strong>0대</strong>)예요. 다만 <strong>24시간 상시 단속 CCTV ${count24h}대</strong>와 아래 5대 즉시 단속 구역은 야간에도 단속돼요.`
        : `<strong>${timeHeadingPrefix}은</strong> 일반 고정형 CCTV 운영 외 시간대(운영 중 <strong>0대</strong>)예요. 공개 데이터에는 24시간 상시 단속 CCTV가 없어요. 다만 아래 5대 즉시 단속 구역은 시민신고로 야간에도 단속돼요. 현장 표지판을 먼저 확인해 주세요.`;

  const timeStatusExtra =
    allowedRoadsideCount > 0
      ? `${timeHeadingPrefix} 기준 이용 가능한 길가 주정차 허용 구역 ${allowedRoadsideCount}곳이 있어요.`
      : `${timeHeadingPrefix} 기준 길가 허용 구역이 열려 있지 않아 합법 주차장 이용을 권장해요.`;

  const zoneCards = INSTANT_ZONES.map((z) => {
    const cleanWarn = String(z.warning || '').replace(/^잠깐도 안 됨\s*·\s*/, '');
    return `<div class="zone-card">
      <div class="z-head">
        <span class="z-name">🚫 ${escapeHtml(z.name)}</span>
        <span class="badge red">${escapeHtml(getInstantFineBadge(z))}</span>
      </div>
      <p class="z-rule">${escapeHtml(z.rule)}</p>
      <p class="z-warn">${escapeHtml(cleanWarn)}</p>
    </div>`;
  }).join('');

  return `
    <section class="card ${activeCctvCount > 0 ? 'danger-card' : 'notice-card'}" id="warningTimeStatusCard" aria-label="단속 시간 기준 현황">
      <div class="card-head">
        <h2>${timeHeadingPrefix} 단속 현황</h2>
        ${timeStatusBadge}
      </div>
      <p class="warn-time-origin">📍 ${escapeHtml(origin.label)}</p>
      <p class="warn-time-summary">${timeStatusSummary}</p>
      <p class="disclaimer" style="margin-top:8px">${timeStatusExtra} <strong>대치동 특수:</strong> ${escapeHtml(RULES.daechi24hNote)}</p>
      <div class="origin-actions" style="margin-top:8px">
        <button type="button" class="btn tonal sm" id="openAcademyBtn">위치 변경</button>
        <button type="button" class="btn ghost sm" id="openTimeSheetBtn">시간 바꾸기</button>
        ${!origin.isNowTime ? '<button type="button" class="btn ghost sm" id="resetTimeNowBtn">지금 기준</button>' : ''}
      </div>
    </section>

    <div class="warn-hero" role="alert">
      <h2>잠깐도 안 됨 · 주민신고 즉시 단속 구역</h2>
      <p>아래 5곳은 시간과 무관하게 5분 유예 없이 안전신문고 주민신고로 즉시 과태료가 부과돼요. 하원 대기 중이라도 합법 주차장을 이용해 주세요.</p>
    </div>

    <section class="card danger-card" aria-label="즉시 단속 5대 장소">
      <div class="card-head">
        <h2>즉시 단속 5대 장소</h2>
        <span class="badge red">유예 없음 · 24시간</span>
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
  `;
}

function render() {
  destroyMainMap();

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
      <p>합법 주차장 이용과 단속 구역 예방을 위한 안내 서비스이며, 사용자가 직접 고른 위치 좌표를 기기에만 저장하고 위치 권한(GPS)은 요청하지 않아요.</p>
    </footer>
  `;

  if (tab === 'parking') {
    mountParkingMap();
  } else if (tab === 'map') {
    mountExploreMap();
  }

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
  const btn = e.target.closest('button');
  if (!btn) return;

  if (btn.dataset.tab) return switchTab(btn.dataset.tab, btn.dataset.ad === '1');
  if (btn.id === 'openAcademyBtn') return openAcademySheet();
  if (btn.id === 'openTimeSheetBtn' || btn.dataset.openTimeSheet === '1') return openTimeSheet();
  if (btn.id === 'resetTimeNowBtn') {
    enforcementTimeMode = 'now';
    customEnforcementTime = '';
    return render();
  }
  if (btn.id === 'toggleSearchHelpBtn') {
    searchHelpOpen = !searchHelpOpen;
    const panel = document.getElementById('searchHelpPanel');
    if (panel) panel.hidden = !searchHelpOpen;
    btn.classList.toggle('on', searchHelpOpen);
    btn.setAttribute('aria-expanded', searchHelpOpen ? 'true' : 'false');
    return;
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
    btn.classList.toggle('on', mapLayers[btn.dataset.layer]);
    if (activeMapController) {
      activeMapController.update({ layers: mapLayers });
    } else {
      render();
    }
    return;
  }
  if (btn.id === 'toggleMapPickBtn') {
    mapPickMode = !mapPickMode;
    activeMapController?.setCrosshairVisible(mapPickMode);
    if (mapPickMode) {
      mapCrosshairCoord = activeMapController?.getCenter() || getOrigin();
    }
    updateMapPickBar();
    return;
  }
  if (btn.id === 'cancelMapPickBtn') {
    mapPickMode = false;
    activeMapController?.setCrosshairVisible(false);
    updateMapPickBar();
    return;
  }
  if (btn.id === 'applyMapCenterBtn') {
    const c = activeMapController?.getCenter() || mapCrosshairCoord || getOrigin();
    openAcademySheet({ lat: c.lat, lng: c.lng });
    return;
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

// 목록의 카카오맵 링크(민영 요금·길찾기)는 a 태그라 따로 기록
view.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-navigate]');
  if (a) onNavigate(a.dataset.navigate);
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
