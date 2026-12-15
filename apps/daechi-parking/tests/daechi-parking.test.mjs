import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  haversineMeters,
  calculateStayFee,
  estimateShortStayFees,
  formatLotFeeOneLine,
  formatPublicLotCategory,
  getFreeMinutesBadgeText,
  getParkingMethodInfo,
  getCurrentKstHHMM,
  isDuplicateWithPublic,
  deduplicateKakaoPlaces,
  mergeParkingResults,
  evaluateCctvStatus,
  evaluateRoadsideZone,
  normalizePickupTimeInput,
  getLotTimeFeeStatus,
  getNextRoadsideOpening,
  applyTimeFeeToShortFees,
  formatLotFeeDisplay,
  extractOperatingHoursCore,
  formatLotTimeFeeNote,
  formatLotDetailMeta,
} from '../src/parking-logic.js';
import {
  KAKAO_SDK_TIMEOUT_MS,
  KAKAO_PROXY_TIMEOUT_MS,
  getKakaoJsKey,
  hasKakaoKey,
  getKakaoProxyUrl,
  hasKakaoProxy,
  hasKakaoSource,
  fetchPrivateParkingViaProxy,
  searchPrivateParkingKakao,
  searchLocationsViaProxy,
  searchLocationsKakao,
  describeKakaoStatus,
  extractSeoulDistrict,
  isAllowedSearchDistrict,
} from '../src/kakao-places.js';
import { createSearchInputController, bindSearchInputEvents } from '../src/search-input.js';
import {
  createInitialState,
  normalizeState,
  setMyAcademy,
  roundCoord5,
  toggleFavoritePublic,
  toggleFavoriteKakao,
} from '../src/store.js';
import {
  isInsideDaechiSvgBounds,
  projectCoord,
  unprojectSvgPoint,
  createSvgViewport,
  zoomSvgViewport,
  panSvgViewport,
  getSvgViewBox,
  getSvgCenterCoord,
  isPointInSvgViewport,
  countVisiblePointsInSvgViewport,
  formatParkingMapBadge,
  computeInitialMapView,
  describeMapStatus,
  renderDaechiSvgMarkup,
  mountInteractiveMap,
} from '../src/map-view.js';
import {
  normalizePublicParkingRows,
  normalizeCctvRows,
  normalizeRoadsideRows,
  parseCsv,
  isDaechiRealtimeLot,
} from '../scripts/import-parking-data.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const dataset = JSON.parse(fs.readFileSync(path.join(appRoot, 'src/data/parking-data.json'), 'utf8'));

test('realtime parking is strictly limited to Hangnyeoul (180) and Yeongdong6 (39)', () => {
  const realtimeLots = dataset.publicLots.filter((l) => l.hasRealtime);
  assert.equal(realtimeLots.length, 2);
  const hangnyeoul = realtimeLots.find((l) => l.name.includes('학여울역'));
  const yeongdong6 = realtimeLots.find((l) => l.name.includes('영동6교'));
  assert.ok(hangnyeoul, '학여울역 공영주차장 must be realtime');
  assert.equal(hangnyeoul.totalSpaces, 180);
  assert.match(hangnyeoul.address, /514-1/);
  assert.ok(yeongdong6, '영동6교밑 공영주차장 must be realtime');
  assert.equal(yeongdong6.totalSpaces, 39);
  assert.match(yeongdong6.address, /512-1/);

  // Non-realtime public lots must not expose realtimeAvailable
  const merged = mergeParkingResults(dataset.publicLots, [], dataset.hubs[0]);
  for (const lot of merged) {
    if (!lot.hasRealtime) {
      assert.equal(lot.realtimeAvailable, null);
    }
  }
});

test('short stay fees compute 10/15/30/60 minute estimates accurately', () => {
  const hangnyeoul = dataset.publicLots.find((l) => l.name.includes('학여울역'));
  assert.ok(hangnyeoul, '학여울역 공영주차장 must exist in real publicLots');
  assert.equal(hangnyeoul.baseMinutes, 5);
  assert.equal(hangnyeoul.baseFee, 370);
  const fees = estimateShortStayFees(hangnyeoul);
  assert.deepEqual(
    fees.map((f) => [f.minutes, f.fee]),
    [
      [10, 740],
      [15, 1110],
      [30, 2220],
      [60, 4440],
    ],
  );
  assert.equal(calculateStayFee({ freeMinutes: 10, baseMinutes: 30, baseFee: 2000, unitMinutes: 10, unitFee: 1000 }, 10), 0);
  assert.equal(calculateStayFee({ freeMinutes: 10, baseMinutes: 30, baseFee: 2000, unitMinutes: 10, unitFee: 1000 }, 40), 3000);
});

test('public parking deduplicates overlapping Kakao PK6 results and prefers public data', () => {
  const kakaoMock = [
    {
      placeId: '1001',
      name: '학여울역 공영주차장',
      address: '서울 강남구 대치동 514-1',
      lat: 37.49695,
      lng: 127.07135,
      placeUrl: 'https://place.map.kakao.com/1001',
    },
    {
      placeId: '1002',
      name: '대치타워 민영주차장',
      address: '서울 강남구 대치동 989-1',
      lat: 37.4985,
      lng: 127.0621,
      placeUrl: 'https://place.map.kakao.com/1002',
    },
  ];
  assert.equal(isDuplicateWithPublic(kakaoMock[0], dataset.publicLots), true);
  assert.equal(isDuplicateWithPublic(kakaoMock[1], dataset.publicLots), false);

  const merged = mergeParkingResults(dataset.publicLots, kakaoMock, dataset.hubs[0]);
  assert.equal(merged.filter((x) => x.kind === 'kakao').length, 1);
  assert.equal(merged.find((x) => x.kind === 'kakao').placeId, '1002');
  assert.ok(merged.find((x) => x.name.includes('학여울역') && x.kind === 'public'));
});

test('Kakao PK6 gracefully returns no-key and empty list when KAKAO_JS_KEY is unset', async () => {
  assert.equal(hasKakaoKey(''), false);
  assert.equal(hasKakaoKey('   '), false);
  assert.equal(getKakaoJsKey('   '), '');
  assert.equal(hasKakaoKey('test-key-value'), true);
  assert.equal(getKakaoJsKey('  test-key-value  '), 'test-key-value');
  const res = await searchPrivateParkingKakao({ lat: 37.4981, lng: 127.0626, apiKey: '' });
  assert.equal(res.status, 'no-key');
  assert.deepEqual(res.items, []);
});

test('Kakao PK6 returns error cleanly in non-DOM environments even when key is present', async () => {
  const res = await searchPrivateParkingKakao({ lat: 37.4981, lng: 127.0626, apiKey: 'test-key-value' });
  assert.equal(res.status, 'error');
  assert.deepEqual(res.items, []);
});

test('Kakao favorites strictly store ONLY placeId and placeUrl (no name, address, or coords)', () => {
  let st = createInitialState(dataset.hubs[0]);
  st = toggleFavoriteKakao(st, {
    placeId: '987654',
    placeUrl: 'https://place.map.kakao.com/987654',
    name: '민영주차장 이름 저장 금지',
    address: '서울 강남구 대치동 123',
    lat: 37.498,
    lng: 127.062,
  });
  assert.equal(st.favoriteKakaoPlaces.length, 1);
  const saved = st.favoriteKakaoPlaces[0];
  assert.deepEqual(Object.keys(saved).sort(), ['placeId', 'placeUrl', 'savedAt']);
  assert.equal(saved.placeId, '987654');
  assert.equal(saved.placeUrl, 'https://place.map.kakao.com/987654');
  assert.equal('name' in saved, false);
  assert.equal('address' in saved, false);
  assert.equal('lat' in saved, false);
  assert.equal('lng' in saved, false);

  // Also ensure normalizeState strips polluted fields if any existed
  const reloaded = normalizeState({
    favoriteKakaoPlaces: [{ placeId: '111', placeUrl: 'https://place.map.kakao.com/111', name: 'BAD', lat: 37.5 }],
  });
  assert.deepEqual(Object.keys(reloaded.favoriteKakaoPlaces[0]).sort(), ['placeId', 'placeUrl', 'savedAt']);
});

test('store persists ONLY 5-decimal coords and user academy name (never stores Kakao place raw bundles)', () => {
  let st = createInitialState(dataset.hubs[0]);
  st = setMyAcademy(st, {
    name: '대치수학학원',
    lat: 37.49621987,
    lng: 127.05294123,
    pickupTime: '21:40',
    // 카카오 검색 결과 원본 필드가 섞여 들어와도 절대 저장되지 않아야 함
    placeId: '123456',
    placeName: '카카오 원본 학원명',
    address: '서울 강남구 대치동 989',
    roadAddress: '서울 강남구 도곡로 450',
    placeUrl: 'https://place.map.kakao.com/123456',
    category: '학원',
  });
  assert.equal(st.myAcademy.configured, true);
  assert.equal(st.myAcademy.name, '대치수학학원');
  assert.equal(st.myAcademy.pickupTime, '21:40');
  assert.equal(st.myAcademy.lat, 37.49622);
  assert.equal(st.myAcademy.lng, 127.05294);
  assert.deepEqual(Object.keys(st.myAcademy).sort(), ['configured', 'lat', 'lng', 'name', 'pickupTime']);

  // Out-of-bounds coords rejected cleanly
  const rejected = setMyAcademy(st, { name: '부산학원', lat: 35.1796, lng: 129.0756, pickupTime: '21:00' });
  assert.equal(rejected.myAcademy.lat, 37.49622);

  st = toggleFavoritePublic(st, 'pub-hangnyeoul');
  assert.deepEqual(st.favoritePublicIds, ['pub-hangnyeoul']);
  const reloaded = normalizeState(
    {
      ...JSON.parse(JSON.stringify(st)),
      myAcademy: {
        ...st.myAcademy,
        lat: 37.49621999,
        lng: 127.05294001,
        address: 'POLLUTED_ADDR',
        roadAddress: 'POLLUTED_ROAD',
        placeName: 'POLLUTED_NAME',
        placeId: 'POLLUTED_ID',
      },
    },
    dataset.hubs[0],
  );
  assert.deepEqual(Object.keys(reloaded.myAcademy).sort(), ['configured', 'lat', 'lng', 'name', 'pickupTime']);
  assert.equal(reloaded.myAcademy.lat, roundCoord5(37.49621999));
  assert.equal(reloaded.myAcademy.lng, roundCoord5(127.05294001));
  assert.equal(reloaded.myAcademy.name, '대치수학학원');
  assert.equal(reloaded.myAcademy.pickupTime, '21:40');
  assert.deepEqual(reloaded.favoritePublicIds, ['pub-hangnyeoul']);
});

test('location search client calls /api/search, enforces Gangnam bounds + max 10 items, and does not persist results', async () => {
  let requestedUrl = '';
  const docs = Array.from({ length: 12 }, (_, i) => ({
    placeId: String(5000 + i),
    name: `은마 인근 학원 ${i + 1}`,
    address: `서울 강남구 대치동 9${i}0`,
    roadAddress: `서울 강남구 도곡로 4${i}0`,
    lat: 37.4981 + i * 0.0001,
    lng: 127.0626 + i * 0.0001,
  }));
  docs.unshift({
    placeId: '999',
    name: '범위밖 장소',
    address: '경기도 성남시',
    lat: 37.35,
    lng: 127.11,
  });

  const res = await searchLocationsViaProxy({
    query: '은마상가',
    lat: 37.4981,
    lng: 127.0626,
    proxyUrl: 'https://daechi-parking-kakao-proxy.workers.dev/api/pk6',
    fetchImpl: async (url) => {
      requestedUrl = url;
      return {
        ok: true,
        status: 200,
        async json() {
          return { status: 'ok', items: docs };
        },
      };
    },
  });

  assert.match(requestedUrl, /^https:\/\/daechi-parking-kakao-proxy\.workers\.dev\/api\/search\?/);
  assert.match(requestedUrl, /q=%EC%9D%80%EB%A7%88%EC%83%81%EA%B0%80/);
  assert.equal(res.status, 'ok');
  assert.equal(res.items.length, 10);
  assert.equal(res.items.some((x) => x.placeId === '999'), false);

  // Empty query rejected without network call
  const emptyQ = await searchLocationsKakao({ query: '   ', proxyUrl: 'https://example.workers.dev' });
  assert.equal(emptyQ.status, 'invalid-query');

  // Privacy & no-storage verification in main.js and privacy.md
  const mainText = fs.readFileSync(path.join(appRoot, 'src/main.js'), 'utf8');
  const privacyText = fs.readFileSync(path.resolve(appRoot, '../../store/daechi-parking/privacy.md'), 'utf8');
  assert.match(mainText, /위치 권한\(GPS\)은 요청하지 않아요/);
  assert.match(mainText, /원본\(이름·주소 묶음\)은 저장하지 않아요/);
  assert.match(privacyText, /위치 권한\(GPS\)을 요청하지 않으며/);
  assert.match(privacyText, /위치 좌표를 기기에만 저장/);
  assert.doesNotMatch(mainText, /<select\s+name="hubId"/);
});

test('fallback SVG map supports zoom (1x..4x), pan clamping, coordinate unprojection, and clear fallback reason codes', () => {
  const origin = { lat: 37.4981, lng: 127.0626 };
  const p = projectCoord(origin.lat, origin.lng);
  const back = unprojectSvgPoint(p.x, p.y);
  assert.ok(Math.abs(back.lat - origin.lat) < 0.0005);
  assert.ok(Math.abs(back.lng - origin.lng) < 0.0005);

  const vp1 = createSvgViewport({ centerLat: origin.lat, centerLng: origin.lng, zoom: 1 });
  assert.equal(vp1.zoom, 1);
  const vp2 = zoomSvgViewport(vp1, 2);
  assert.equal(vp2.zoom, 2);
  assert.notEqual(getSvgViewBox(vp1), getSvgViewBox(vp2));

  // Zoom capped at 4x and floored at 1x
  assert.equal(zoomSvgViewport(vp2, 10).zoom, 4);
  assert.equal(zoomSvgViewport(vp1, 0.1).zoom, 1);

  // Panning shifts center coordinate inside Gangnam bounds
  const panned = panSvgViewport(vp2, 0.2, 0.15);
  const c1 = getSvgCenterCoord(vp2);
  const c2 = getSvgCenterCoord(panned);
  assert.notDeepEqual(c1, c2);

  // Reason codes for fallback map status
  const noKey = describeMapStatus('svg', 'no-key');
  assert.equal(noKey.code, 'no-key');
  assert.equal(noKey.showRetry, false);

  const loadFailed = describeMapStatus('svg', 'sdk-load-failed');
  assert.equal(loadFailed.code, 'sdk-load-failed');
  assert.equal(loadFailed.showRetry, true);

  const kakaoOk = describeMapStatus('kakao');
  assert.equal(kakaoOk.tone, 'ok');
  assert.equal(kakaoOk.code, '');
});

test('CCTV and roadside allowance evaluate pickup times properly', () => {
  const c24 = { id: 'c24', is24h: true, roadType: 'arterial' };
  const cSide = { id: 'cside', is24h: false, roadType: 'side' };
  const realCctv = dataset.cctvs[0];
  assert.ok(realCctv, 'real OA-20494 CCTV entry must exist');
  assert.equal(evaluateCctvStatus(c24, '23:30').active, true);
  assert.equal(evaluateCctvStatus(c24, '23:30').severity, 'critical');
  assert.equal(evaluateCctvStatus(cSide, '21:50').active, true);
  assert.equal(evaluateCctvStatus(cSide, '22:30').active, false);
  assert.equal(evaluateCctvStatus(realCctv, '21:50').active, true);
  assert.equal(evaluateCctvStatus(realCctv, '22:30').active, false);

  const rs = dataset.roadsideZones[0];
  assert.equal(evaluateRoadsideZone(rs, '21:50').allowedNow, false);
  assert.equal(evaluateRoadsideZone(rs, '22:15').allowedNow, true);
  assert.ok(haversineMeters(37.4981, 127.0626, 37.4969, 127.0713) > 500);
});

test('real public dataset is injected (isSample=false) with valid coords, dates, and statutory fine sources', () => {
  assert.equal(dataset.meta.isSample, false);
  assert.match(dataset.meta.checkedDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(dataset.publicLots.length, 16);
  assert.equal(dataset.meta.counts.publicLots, 16);
  assert.equal(dataset.cctvs.length, 57);
  assert.equal(dataset.roadsideZones.length, 9);

  for (const lot of dataset.publicLots) {
    assert.ok(Number.isFinite(lot.lat) && lot.lat > 37.48 && lot.lat < 37.52, `invalid lot lat: ${lot.name}`);
    assert.ok(Number.isFinite(lot.lng) && lot.lng > 127.04 && lot.lng < 127.09, `invalid lot lng: ${lot.name}`);
    assert.ok(lot.totalSpaces > 0, `totalSpaces must be > 0: ${lot.name}`);
  }
  for (const cctv of dataset.cctvs) {
    assert.ok(Number.isFinite(cctv.lat) && Number.isFinite(cctv.lng), `invalid cctv coords: ${cctv.id}`);
    assert.equal(cctv.sourceCode, 'OA-20494');
  }
  for (const rs of dataset.roadsideZones) {
    assert.equal(rs.sourceCode, 'data.go.kr 15037648');
    assert.match(rs.checkedDate, /^\d{4}-\d{2}-\d{2}$/);
  }

  // Statutory fine sources must be recorded for verified fine amounts
  const hydrant = dataset.instantFineZones.find((z) => z.id === 'hydrant');
  const school = dataset.instantFineZones.find((z) => z.id === 'schoolzone');
  assert.match(hydrant.fineSource, /도로교통법 시행령.*별표 6/);
  assert.match(school.fineSource, /도로교통법 시행령.*별표 7/);

  // Importer CSV & CCTV normalizer checks
  const csvRows = parseCsv('도로명,시점,종점,평일주정차허용시간,데이터기준일자\n삼성로,"포스코빌딩 동측 대기차로 시점(테헤란로 440)","(대기차로 종점)",22:00~익일06:00,2022-07-11\n');
  const normalizedRoadside = normalizeRoadsideRows(csvRows, '2026-12-08');
  assert.equal(normalizedRoadside.length, 1);
  assert.equal(normalizedRoadside[0].allowWindows[0].start, '22:00');
  const normalizedCctvs = normalizeCctvRows([
    { crdn_brnch_nm: '[대치1-101] 대치상가 주변', fix_cctv_addr: '대치동 604', lat: '37.49381', lot: '127.06123' },
    { crdn_brnch_nm: '[역삼1-101] 역삼역 주변', fix_cctv_addr: '역삼동 1', lat: '37.500', lot: '127.036' },
  ]);
  assert.equal(normalizedCctvs.length, 1);
});

test('import script marks only Hangnyeoul and Yeongdong6 as realtime', () => {
  assert.equal(isDaechiRealtimeLot('학여울역 공영주차장', '대치동 514-1'), true);
  assert.equal(isDaechiRealtimeLot('영동6교밑 공영주차장', '대치동 512-1'), true);
  assert.equal(isDaechiRealtimeLot('대치2동 공영주차장', '대치동 982'), false);
  const rows = normalizePublicParkingRows([
    { PARKING_NAME: '학여울역 공영주차장', ADDR: '서울 강남구 대치동 514-1', LAT: 37.4969, LNG: 127.0713, CAPACITY: 180, TIME_RATE: 5, RATES: 150 },
    { PARKING_NAME: '서초타지역 공영주차장', ADDR: '서울 서초구 서초동 1', LAT: 37.49, LNG: 127.01, CAPACITY: 100 },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].hasRealtime, true);
});

test('policy & compliance checks: required disclosures, no forbidden features, no cross-app links', () => {
  const dataText = fs.readFileSync(path.join(appRoot, 'src/data/parking-data.json'), 'utf8');
  const mainText = fs.readFileSync(path.join(appRoot, 'src/main.js'), 'utf8');
  const htmlText = fs.readFileSync(path.join(appRoot, 'index.html'), 'utf8');
  const combined = `${dataText}\n${mainText}\n${htmlText}`;

  // Required public data & Gangnam official rule notices
  for (const required of [
    'OA-15012',
    'OA-13122',
    'OA-21709',
    'OA-20494',
    '15037648',
    '488',
    '100',
    '5분',
    '탑승',
    '24시간',
    '횡단보도',
    '버스정류장',
    '소화전',
    '교차로 모퉁이',
    '어린이보호구역',
    '잠깐도 안 됨',
    '별별강남',
    '서울시 관리 CCTV',
    '시민신고',
    '카카오맵 오픈 API',
  ]) {
    assert.ok(combined.includes(required), `Missing required disclosure: ${required}`);
  }

  // Forbidden features / cross-app links / external ad SDKs
  assert.doesNotMatch(combined, /daechi-tuition|onemin-habit|oneline-spend|tower-stack|block-fill|intoss:\/\//i);
  assert.doesNotMatch(combined, /사각지대|단속차\s*실시간\s*제보|추천\s*픽업\s*지점|제휴\s*주차/);
  assert.doesNotMatch(combined, /googlesyndication|adsbygoogle|adfit/i);

  // Official Gangnam parking SMS alert URL must be the verified endpoint
  assert.equal(dataset.alertService.url, 'https://www.gangnam.go.kr/parkingsms/re_new/');
});

test('Hangul IME composition holds off updates until compositionend and preserves search input DOM', () => {
  const updates = [];
  const listeners = new Map();
  const fakeContainer = {
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    removeEventListener(type) {
      listeners.delete(type);
    },
    dispatch(type, event) {
      const fn = listeners.get(type);
      if (fn) fn(event);
    },
  };

  let scheduled = [];
  let nextTimerId = 1;
  const controller = createSearchInputController({
    debounceMs: 150,
    onQueryChange: (q) => updates.push(q),
    setTimer: (fn, ms) => {
      const id = nextTimerId++;
      scheduled.push({ id, fn, ms, cancelled: false });
      return id;
    },
    clearTimer: (id) => {
      const found = scheduled.find((t) => t.id === id);
      if (found) found.cancelled = true;
    },
  });

  const detach = bindSearchInputEvents(fakeContainer, 'searchInput', controller);
  const inputNode = { id: 'searchInput', value: '' };

  // "카카오" 한글 조합 이벤트 시뮬레이션
  fakeContainer.dispatch('compositionstart', { target: inputNode });
  assert.equal(controller.isComposing(), true);

  for (const partial of ['ㅋ', '카', '칵', '카카', '카카ㅇ', '카카오']) {
    inputNode.value = partial;
    fakeContainer.dispatch('input', { target: inputNode, isComposing: true });
  }
  // 조합 중에는 결과 목록 갱신이 전혀 실행되지 않아야 함
  assert.deepEqual(updates, []);
  assert.equal(scheduled.filter((t) => !t.cancelled).length, 0);

  // 조합 완료 시 최종 문자열("카카오")로 1회만 갱신
  inputNode.value = '카카오';
  fakeContainer.dispatch('compositionend', { target: inputNode });
  assert.equal(controller.isComposing(), false);
  assert.deepEqual(updates, ['카카오']);

  // 일부 모바일 WebView가 compositionend 직후 동일 값으로 중복 input을 발생시켜도 중복 갱신 없음
  fakeContainer.dispatch('input', { target: inputNode, isComposing: false });
  for (const t of scheduled.filter((x) => !x.cancelled)) t.fn();
  assert.deepEqual(updates, ['카카오']);

  // 일반 비조합 입력은 150ms 디바운스 후 마지막 값으로 1회 갱신
  scheduled = [];
  inputNode.value = '대';
  fakeContainer.dispatch('input', { target: inputNode, isComposing: false });
  inputNode.value = '대치';
  fakeContainer.dispatch('input', { target: inputNode, isComposing: false });
  const activeTimers = scheduled.filter((t) => !t.cancelled);
  assert.equal(activeTimers.length, 1);
  assert.equal(activeTimers[0].ms, 150);
  activeTimers[0].fn();
  assert.deepEqual(updates, ['카카오', '대치']);

  detach();

  // main.js 구조 검증: 검색 입력 시 view.innerHTML을 다시 그리지 않고 부분 갱신 함수 사용
  const mainText = fs.readFileSync(path.join(appRoot, 'src/main.js'), 'utf8');
  assert.match(mainText, /bindSearchInputEvents\(view,\s*'searchInput',\s*searchController\)/);
  assert.match(mainText, /updateParkingDynamicSections/);
  assert.doesNotMatch(mainText, /view\.addEventListener\('input'/);
});

test('Kakao status descriptions distinguish loading, error with reason code + retry, empty, and ok', () => {
  assert.equal(KAKAO_SDK_TIMEOUT_MS, 15000);
  assert.equal(KAKAO_PROXY_TIMEOUT_MS, 15000);

  const loading = describeKakaoStatus({ status: 'loading' });
  assert.match(loading.text, /불러오는 중/);
  assert.equal(loading.showRetry, false);

  for (const code of ['sdk-timeout', 'sdk-load-failed', 'services-unavailable', 'api-error', 'proxy-timeout']) {
    const failed = describeKakaoStatus({ status: 'error', reason: code });
    assert.equal(failed.tone, 'error');
    assert.match(failed.text, /실패/);
    assert.doesNotMatch(failed.text, /0곳 표시/);
    assert.equal(failed.code, code);
    assert.equal(failed.showRetry, true);
  }

  const noKey = describeKakaoStatus({ status: 'no-key', reason: 'no-key' });
  assert.equal(noKey.code, 'no-key');
  assert.equal(noKey.showRetry, false);

  const empty = describeKakaoStatus({ status: 'empty' });
  assert.match(empty.text, /없어요/);
  assert.equal(empty.showRetry, false);

  const ok = describeKakaoStatus({ status: 'ok', totalFetched: 14, shownCount: 12 });
  assert.match(ok.text, /12곳 표시/);
  assert.equal(ok.showRetry, false);
});

test('Kakao proxy client fetches Worker endpoint, maps PK6 items, and reports clear reason codes', async () => {
  assert.equal(hasKakaoProxy('https://daechi-parking-kakao-proxy.workers.dev'), true);
  assert.equal(hasKakaoProxy('javascript:alert(1)'), false);
  assert.equal(getKakaoProxyUrl('  https://example.workers.dev  '), 'https://example.workers.dev');
  assert.equal(hasKakaoSource({ apiKey: '', proxyUrl: 'https://example.workers.dev' }), true);

  let requestedUrl = '';
  const okRes = await fetchPrivateParkingViaProxy({
    lat: 37.4981,
    lng: 127.0626,
    radius: 500,
    proxyUrl: 'https://daechi-parking-kakao-proxy.workers.dev',
    fetchImpl: async (url) => {
      requestedUrl = url;
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            status: 'ok',
            items: [
              {
                placeId: '777',
                name: '대치 민영주차장',
                address: '서울 강남구 대치동 999',
                roadAddress: '서울 강남구 도곡로 500',
                placeUrl: 'https://place.map.kakao.com/777',
                lat: 37.4982,
                lng: 127.0628,
                distance: 120,
              },
            ],
          };
        },
      };
    },
  });
  assert.match(requestedUrl, /^https:\/\/daechi-parking-kakao-proxy\.workers\.dev\/api\/pk6\?/);
  assert.match(requestedUrl, /lat=37\.4981/);
  assert.match(requestedUrl, /lng=127\.0626/);
  assert.match(requestedUrl, /radius=500/);
  assert.equal(okRes.status, 'ok');
  assert.equal(okRes.source, 'proxy');
  assert.equal(okRes.items.length, 1);
  assert.equal(okRes.items[0].placeId, '777');

  // HTTP 502 error propagates reason code
  const errRes = await fetchPrivateParkingViaProxy({
    lat: 37.4981,
    lng: 127.0626,
    proxyUrl: 'https://daechi-parking-kakao-proxy.workers.dev',
    fetchImpl: async () => ({
      ok: false,
      status: 502,
      async json() {
        return { status: 'error', reason: 'api-error', items: [] };
      },
    }),
  });
  assert.equal(errRes.status, 'error');
  assert.equal(errRes.reason, 'api-error');

  // Abort timeout reports proxy-timeout
  const timeoutRes = await fetchPrivateParkingViaProxy({
    lat: 37.4981,
    lng: 127.0626,
    proxyUrl: 'https://daechi-parking-kakao-proxy.workers.dev',
    timeoutMs: 15,
    fetchImpl: (_url, opts) =>
      new Promise((_resolve, reject) => {
        opts.signal.addEventListener('abort', () => {
          const e = new Error('aborted');
          e.name = 'AbortError';
          reject(e);
        });
      }),
  });
  assert.equal(timeoutRes.status, 'error');
  assert.equal(timeoutRes.reason, 'proxy-timeout');

  // searchPrivateParkingKakao prefers proxy over SDK when proxyUrl is configured
  const viaMain = await searchPrivateParkingKakao({
    lat: 37.4981,
    lng: 127.0626,
    proxyUrl: 'https://daechi-parking-kakao-proxy.workers.dev',
    apiKey: '',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return { status: 'empty', items: [] };
      },
    }),
  });
  assert.equal(viaMain.status, 'empty');
  assert.equal(viaMain.source, 'proxy');
});

test('Kakao SDK path reports exact reason codes (sdk-load-failed, services-unavailable, api-error, sdk-timeout)', async () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;

  const setupMockDom = (onAppend) => {
    globalThis.window = {};
    globalThis.document = {
      createElement: () => ({
        async: false,
        src: '',
        onload: null,
        onerror: null,
        removed: false,
        remove() {
          this.removed = true;
        },
      }),
      head: {
        appendChild(script) {
          onAppend(script);
        },
      },
    };
  };

  try {
    // 1) sdk-load-failed
    setupMockDom((script) => setTimeout(() => script.onerror(), 1));
    const loadFail = await searchPrivateParkingKakao({ lat: 37.4981, lng: 127.0626, apiKey: 'k1', timeoutMs: 200 });
    assert.equal(loadFail.status, 'error');
    assert.equal(loadFail.reason, 'sdk-load-failed');

    // 2) services-unavailable
    setupMockDom((script) => {
      setTimeout(() => {
        globalThis.window.kakao = { maps: { load: (cb) => cb() } };
        script.onload();
      }, 1);
    });
    const svcFail = await searchPrivateParkingKakao({ lat: 37.4981, lng: 127.0626, apiKey: 'k1', timeoutMs: 200 });
    assert.equal(svcFail.status, 'error');
    assert.equal(svcFail.reason, 'services-unavailable');

    // 3) sdk-timeout
    setupMockDom(() => {});
    const timeoutFail = await searchPrivateParkingKakao({ lat: 37.4981, lng: 127.0626, apiKey: 'k1', timeoutMs: 20 });
    assert.equal(timeoutFail.status, 'error');
    assert.equal(timeoutFail.reason, 'sdk-timeout');

    // 4) api-error when categorySearch returns ERROR
    setupMockDom((script) => {
      setTimeout(() => {
        globalThis.window.kakao = {
          maps: {
            load: (cb) => cb(),
            services: {
              Status: { OK: 'OK', ZERO_RESULT: 'ZERO_RESULT', ERROR: 'ERROR' },
              SortBy: { DISTANCE: 'DISTANCE' },
              Places: class {
                categorySearch(_cat, cb) {
                  cb([], 'ERROR');
                }
              },
            },
          },
        };
        script.onload();
      }, 1);
    });
    const apiErr = await searchPrivateParkingKakao({ lat: 37.4981, lng: 127.0626, apiKey: 'k1', timeoutMs: 200 });
    assert.equal(apiErr.status, 'error');
    assert.equal(apiErr.reason, 'api-error');
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});

function createMiniElement(tag = 'div') {
  const listeners = new Map();
  const children = new Map();
  const el = {
    tagName: tag.toUpperCase(),
    className: '',
    hidden: false,
    textContent: '',
    _innerHTML: '',
    dataset: {},
    set innerHTML(val) {
      this._innerHTML = String(val);
    },
    get innerHTML() {
      return this._innerHTML;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, event = {}) {
      const evt = {
        target: el,
        preventDefault() {},
        stopPropagation() {},
        ...event,
      };
      for (const fn of listeners.get(type) || []) fn(evt);
    },
    setAttribute() {},
    setPointerCapture() {},
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 340, height: 196 };
    },
    closest() {
      return null;
    },
    querySelector(sel) {
      if (!children.has(sel)) children.set(sel, createMiniElement());
      return children.get(sel);
    },
  };
  return el;
}

test('map-view setCenter calls setLevel before non-animated setCenter and ignores stale Kakao center_changed/idle during programmatic move', async () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;

  const calls = [];
  const mapEvents = new Map();
  let kakaoCenter = { lat: 37.4981, lng: 127.0626 };
  let kakaoLevel = 4;

  const makeLatLng = (lat, lng) => ({
    getLat: () => lat,
    getLng: () => lng,
  });

  globalThis.window = {
    kakao: {
      maps: {
        LatLng: function LatLng(lat, lng) {
          return makeLatLng(lat, lng);
        },
        Map: function KakaoMap(_host, opts) {
          kakaoCenter = { lat: opts.center.getLat(), lng: opts.center.getLng() };
          kakaoLevel = opts.level;
          return {
            setDraggable() {},
            setZoomable() {},
            getLevel: () => kakaoLevel,
            getCenter: () => makeLatLng(kakaoCenter.lat, kakaoCenter.lng),
            setLevel(lv) {
              calls.push(`setLevel:${lv}`);
              kakaoLevel = lv;
              // 일부 WebView에서 setLevel 직후 옛 중심으로 center_changed가 동기/비동기 발생해도 무시되어야 함
              for (const fn of mapEvents.get('center_changed') || []) fn();
            },
            setCenter(pos) {
              calls.push(`setCenter:${pos.getLat()},${pos.getLng()}`);
              kakaoCenter = { lat: pos.getLat(), lng: pos.getLng() };
              for (const fn of mapEvents.get('center_changed') || []) fn();
              for (const fn of mapEvents.get('idle') || []) fn();
            },
            panTo() {
              calls.push('panTo');
            },
            relayout() {
              calls.push('relayout');
            },
          };
        },
        CustomOverlay: function CustomOverlay() {
          return { setMap() {} };
        },
        Circle: function Circle() {
          return { setMap() {} };
        },
        event: {
          addListener(_map, name, fn) {
            if (!mapEvents.has(name)) mapEvents.set(name, []);
            mapEvents.get(name).push(fn);
          },
        },
      },
    },
  };
  globalThis.document = {
    createElement: (tag) => createMiniElement(tag),
  };

  try {
    const container = createMiniElement('div');
    const emitted = [];
    const ctrl = mountInteractiveMap(container, {
      mode: 'picker',
      origin: { lat: 37.4981, lng: 127.0626 },
      apiKey: 'mock-key',
      onCenterChange: (coord) => emitted.push(coord),
    });

    // Kakao SDK 로드 Promise 해결 대기
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(ctrl.getEngine(), 'kakao');

    calls.length = 0;
    emitted.length = 0;

    // 검색 결과 선택 시뮬레이션: 대치역(37.49461, 127.06362)으로 이동
    ctrl.setCenter(37.49461, 127.06362, { kakaoLevel: 3, svgZoom: 2.6 });

    assert.equal(calls.includes('panTo'), false, 'setCenter must NOT call animated panTo');
    assert.equal(calls[0], 'setLevel:3', 'setLevel must be called before setCenter');
    assert.equal(calls[1], 'setCenter:37.49461,127.06362');
    assert.deepEqual(emitted, [], 'onCenterChange must be ignored during programmatic move');
    assert.deepEqual(ctrl.getCenter(), { lat: 37.49461, lng: 127.06362 });

    // 60ms 후 relayout 타이머가 실행되어도 초기 좌표(37.4981)로 되돌아가면 안 됨
    await new Promise((r) => setTimeout(r, 85));
    assert.deepEqual(ctrl.getCenter(), { lat: 37.49461, lng: 127.06362 });
    assert.deepEqual(emitted, [], 'relayout must not overwrite pickedCoord via onCenterChange');

    // 사용자가 직접 드래그 시작(dragstart)하면 이후 center_changed는 정상 반영
    for (const fn of mapEvents.get('dragstart') || []) fn();
    kakaoCenter = { lat: 37.50123, lng: 127.05888 };
    for (const fn of mapEvents.get('idle') || []) fn();
    assert.deepEqual(emitted, [{ lat: 37.50123, lng: 127.05888 }]);

    ctrl.destroy();
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});

test('Toss WebView fallback SVG mode: search -> pick -> suppress ghost tap -> save updates origin & explore map', async () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;

  // 토스 WebView에서 카카오 SDK 스크립트 로드 실패(sdk-load-failed) 상황 재현
  globalThis.window = {};
  globalThis.document = {
    createElement: () => ({
      async: false,
      src: '',
      onload: null,
      onerror: null,
      remove() {},
    }),
    head: {
      appendChild(script) {
        setTimeout(() => script.onerror?.(), 1);
      },
    },
  };

  try {
    // 1) CCTV 100m 반경 원이 pointer-events="none"을 가져 지도 드래그·탭을 가로채지 않음
    const svgMarkup = renderDaechiSvgMarkup({
      origin: { lat: 37.4981, lng: 127.0626 },
      cctvs: dataset.cctvs.slice(0, 3),
      publicLots: dataset.publicLots.slice(0, 2),
      roadsideZones: dataset.roadsideZones.slice(0, 1),
    });
    assert.match(svgMarkup, /pointer-events="none"/);
    assert.equal(isInsideDaechiSvgBounds(37.4981, 127.0626), true);
    assert.equal(isInsideDaechiSvgBounds(37.512, 127.06), false);

    // 2) 중계 /api/search로 위치 검색
    const searchRes = await searchLocationsKakao({
      query: '한티역',
      lat: 37.4981,
      lng: 127.0626,
      proxyUrl: 'https://daechi-parking-kakao-proxy.workers.dev',
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        async json() {
          return {
            status: 'ok',
            items: [
              {
                placeId: '3001',
                name: '한티역 수인분당선',
                address: '서울 강남구 대치동 1007',
                roadAddress: '서울 강남구 선릉로 228',
                lat: 37.49621,
                lng: 127.05291,
              },
            ],
          };
        },
      }),
    });
    assert.equal(searchRes.status, 'ok');
    const chosen = searchRes.items[0];

    // 3) picker 지도 마운트 → SDK 실패 → SVG 예비 지도 전환
    const pickerContainer = createMiniElement('div');
    const pickerUpdates = [];
    const picker = mountInteractiveMap(pickerContainer, {
      mode: 'picker',
      origin: { lat: 37.4981, lng: 127.0626 },
      apiKey: 'blocked-in-webview',
      onCenterChange: (c) => pickerUpdates.push(c),
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(picker.getEngine(), 'svg');
    assert.equal(picker.getFallbackReason(), 'sdk-load-failed');

    // 4) 결과 선택: setCenter + suppressNextTap → 대치동 가장자리 좌표도 클램핑으로 덮어쓰지 않고 정확히 유지
    picker.suppressNextTap(350);
    picker.setCenter(chosen.lat, chosen.lng, { kakaoLevel: 3, svgZoom: 2.6 });
    assert.deepEqual(picker.getCenter(), { lat: 37.49621, lng: 127.05291 });
    assert.deepEqual(pickerUpdates, [], 'programmatic setCenter must not trigger stale onCenterChange');

    // 직후 지도 위로 유령 탭(pointerdown -> pointerup)이 들어와도 suppressNextTap으로 무시됨
    const svgHost = pickerContainer.querySelector('[data-svg-host]');
    svgHost.dispatch('pointerdown', { pointerId: 1, button: 0, clientX: 50, clientY: 50, target: svgHost });
    svgHost.dispatch('pointerup', { pointerId: 1, button: 0, clientX: 50, clientY: 50, target: svgHost });
    assert.deepEqual(picker.getCenter(), { lat: 37.49621, lng: 127.05291 });

    // ② 예비 SVG 모드에서도 결과 선택 직후 드래그 없이 "+" 클릭 시 좌표 유지
    const fakeSvgZoomBtn = { dataset: { mapZoom: 'in' } };
    pickerContainer.dispatch('click', {
      target: { closest: (sel) => (sel === '[data-map-zoom]' ? fakeSvgZoomBtn : null) },
    });
    assert.deepEqual(picker.getCenter(), { lat: 37.49621, lng: 127.05291 });
    assert.deepEqual(pickerUpdates, [], 'immediate "+" in fallback SVG mode must not emit stale onCenterChange');
    picker.destroy();

    // 5) ⑬ 24시간 직접 입력("23:30") 정규화 + 저장 → 첫 화면 거리 재계산 + 단속 지도 기준 위치 변경 확인
    const normalizedDirectTime = normalizePickupTimeInput('23:30');
    assert.equal(normalizedDirectTime, '23:30');
    const beforeState = createInitialState(dataset.hubs[0]);
    const beforeLots = mergeParkingResults(dataset.publicLots, [], beforeState.myAcademy);
    const savedState = setMyAcademy(beforeState, {
      name: '',
      lat: chosen.lat,
      lng: chosen.lng,
      pickupTime: normalizedDirectTime,
    });
    assert.equal(savedState.myAcademy.configured, true);
    assert.equal(savedState.myAcademy.lat, 37.49621);
    assert.equal(savedState.myAcademy.lng, 127.05291);
    assert.equal(savedState.myAcademy.pickupTime, '23:30');

    const afterLots = mergeParkingResults(dataset.publicLots, [], savedState.myAcademy);
    assert.notEqual(
      beforeLots[0].distance,
      afterLots[0].distance,
      'first screen parking distances must recalculate after saving picked location',
    );

    // 단속 지도 탭도 저장된 새 좌표 기준으로 마운트됨
    const exploreContainer = createMiniElement('div');
    const explore = mountInteractiveMap(exploreContainer, {
      mode: 'explore',
      origin: savedState.myAcademy,
      apiKey: 'blocked-in-webview',
    });
    assert.deepEqual(explore.getCenter(), { lat: 37.49621, lng: 127.05291 });
    explore.destroy();

    // 6) 시트 구조 검증: 고정 하단 저장 버튼(#saveAcademyBtn) 및 시트 위쪽 좌표 표시 바(#pickerCoordBar) 존재
    const mainText = fs.readFileSync(path.join(appRoot, 'src/main.js'), 'utf8');
    const cssText = fs.readFileSync(path.join(appRoot, 'src/style.css'), 'utf8');
    assert.match(mainText, /id="pickerCoordBar"/);
    assert.match(mainText, /id="saveAcademyBtn"/);
    assert.match(mainText, /class="sheet-footer"/);
    assert.match(cssText, /\.sheet\.sheet-picker/);
    assert.match(cssText, /\.sheet-footer/);
    assert.ok(
      mainText.indexOf('id="pickerCoordBar"') < mainText.indexOf('id="academyPickerMap"'),
      'pickerCoordBar must appear above the picker map near the top of the sheet',
    );
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});

test('①② Kakao zoom Lv.4->Lv.3 keeps overlays attached and immediate "+" after picking result preserves exact coordinate', async () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;

  const mapEvents = new Map();
  const createdOverlays = [];
  let kakaoCenter = { lat: 37.4981, lng: 127.0626 };
  let kakaoLevel = 4;

  const makeLatLng = (lat, lng) => ({
    getLat: () => lat,
    getLng: () => lng,
  });

  globalThis.window = {
    kakao: {
      maps: {
        LatLng: function LatLng(lat, lng) {
          return makeLatLng(lat, lng);
        },
        Map: function KakaoMap(_host, opts) {
          kakaoCenter = { lat: opts.center.getLat(), lng: opts.center.getLng() };
          kakaoLevel = opts.level;
          const mapInst = {
            setDraggable() {},
            setZoomable() {},
            getLevel: () => kakaoLevel,
            getCenter: () => makeLatLng(kakaoCenter.lat, kakaoCenter.lng),
            getBounds: () => ({
              getSouthWest: () => makeLatLng(kakaoCenter.lat - 0.002, kakaoCenter.lng - 0.002),
              getNorthEast: () => makeLatLng(kakaoCenter.lat + 0.002, kakaoCenter.lng + 0.002),
            }),
            setLevel(lv) {
              kakaoLevel = lv;
              // 확대 시 일시적으로 직전 좌표 center_changed 및 zoom_changed가 들어와도 좌표가 되돌아가면 안 됨
              for (const fn of mapEvents.get('zoom_changed') || []) fn();
              for (const fn of mapEvents.get('center_changed') || []) fn();
              for (const fn of mapEvents.get('idle') || []) fn();
            },
            setCenter(pos) {
              kakaoCenter = { lat: pos.getLat(), lng: pos.getLng() };
              for (const fn of mapEvents.get('center_changed') || []) fn();
            },
            relayout() {},
          };
          return mapInst;
        },
        CustomOverlay: function CustomOverlay() {
          let boundMap = null;
          const ov = {
            setMap(m) {
              boundMap = m;
            },
            getMap() {
              return boundMap;
            },
          };
          createdOverlays.push(ov);
          return ov;
        },
        Circle: function Circle() {
          let boundMap = null;
          return {
            setMap(m) {
              boundMap = m;
            },
            getMap() {
              return boundMap;
            },
          };
        },
        event: {
          addListener(_map, name, fn) {
            if (!mapEvents.has(name)) mapEvents.set(name, []);
            mapEvents.get(name).push(fn);
          },
        },
      },
    },
  };
  globalThis.document = {
    createElement: (tag) => createMiniElement(tag),
  };

  try {
    const container = createMiniElement('div');
    const emitted = [];
    const ctrl = mountInteractiveMap(container, {
      mode: 'picker',
      origin: { lat: 37.4981, lng: 127.0626 },
      publicLots: dataset.publicLots.slice(0, 3),
      cctvs: dataset.cctvs.slice(0, 5),
      roadsideZones: dataset.roadsideZones.slice(0, 2),
      initialKakaoLevel: 4,
      apiKey: 'mock-key',
      onCenterChange: (coord) => emitted.push(coord),
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(ctrl.getEngine(), 'kakao');
    assert.ok(createdOverlays.length >= 10, 'CCTV, public lots, and roadside overlays must be created');

    // 피클 재현 순서: 은마상가 → 아이엘이 → 도곡로 450 선택 직후 지도 드래그 없이 바로 "+" 클릭
    ctrl.setCenter(37.4953, 127.06363, { kakaoLevel: 4, svgZoom: 2.0 });
    ctrl.setCenter(37.49864, 127.06144, { kakaoLevel: 4, svgZoom: 2.0 });
    ctrl.setCenter(37.49817, 127.05975, { kakaoLevel: 4, svgZoom: 2.0 });
    emitted.length = 0;

    // "+" 버튼 클릭 시뮬레이션 (Lv.4 -> Lv.3)
    const fakeZoomBtn = { dataset: { mapZoom: 'in' } };
    container.dispatch('click', {
      target: {
        closest: (sel) => (sel === '[data-map-zoom]' ? fakeZoomBtn : null),
      },
    });

    assert.equal(kakaoLevel, 3, 'zoom in button must move Lv.4 -> Lv.3');
    assert.deepEqual(
      ctrl.getCenter(),
      { lat: 37.49817, lng: 127.05975 },
      'clicking + right after picking search result must NOT revert to previous coordinate',
    );
    assert.deepEqual(emitted, [], 'clicking + without dragging must not emit stale onCenterChange');
    assert.ok(
      createdOverlays.every((ov) => ov.getMap() !== null),
      'all Kakao overlays must remain attached after zooming Lv.4 -> Lv.3',
    );

    ctrl.destroy();
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});

test('⑩ location search filters out Songpa-gu and keeps only Gangnam-gu / Seocho-gu (Gangnam first)', async () => {
  assert.equal(extractSeoulDistrict({ roadAddress: '서울 강남구 도곡로 450' }), '강남구');
  assert.equal(extractSeoulDistrict({ roadAddress: '서울 송파구 도곡로 450' }), '송파구');
  assert.equal(isAllowedSearchDistrict({ roadAddress: '서울 강남구 도곡로 450' }), true);
  assert.equal(isAllowedSearchDistrict({ roadAddress: '서울 서초구 강남대로 200' }), true);
  assert.equal(isAllowedSearchDistrict({ roadAddress: '서울 송파구 도곡로 450' }), false);

  const res = await searchLocationsViaProxy({
    query: '도곡로 450',
    lat: 37.4981,
    lng: 127.0626,
    proxyUrl: 'https://daechi-parking-kakao-proxy.workers.dev',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          status: 'ok',
          items: [
            { placeId: 's1', name: '잠실애플트리', roadAddress: '서울 송파구 도곡로 450', lat: 37.501, lng: 127.081 },
            { placeId: 'sc1', name: '서초지점', roadAddress: '서울 서초구 도곡로 10', lat: 37.488, lng: 127.031 },
            { placeId: 'g1', name: '씨엔에이논술 대치본원', roadAddress: '서울 강남구 도곡로 450', lat: 37.49817, lng: 127.05975 },
          ],
        };
      },
    }),
  });

  assert.equal(res.status, 'ok');
  assert.deepEqual(
    res.items.map((x) => x.placeId),
    ['g1', 'sc1'],
    'Songpa-gu must be excluded and Gangnam-gu ordered before Seocho-gu',
  );
});

test('⑪ deduplicates private Kakao PK6 parking lots sharing the same address (GN바디닥터빌딩, SETEC)', () => {
  const origin = { lat: 37.4981, lng: 127.0626 };
  const rawKakao = [
    {
      placeId: 'gn1',
      name: 'GN바디닥터빌딩 주차장',
      roadAddress: '서울 강남구 영동대로 217',
      address: '서울 강남구 대치동 995',
      lat: 37.4979,
      lng: 127.065,
      placeUrl: 'https://place.map.kakao.com/gn1',
    },
    {
      placeId: 'gn2',
      name: '아마노 GN바디닥터빌딩 주차장',
      roadAddress: '서울 강남구 영동대로 217',
      address: '서울 강남구 대치동 995',
      lat: 37.49795,
      lng: 127.06505,
      placeUrl: 'https://place.map.kakao.com/gn2',
    },
    {
      placeId: 'setec1',
      name: '세텍전시장 전용주차장',
      roadAddress: '서울 강남구 남부순환로 지하 3104',
      address: '서울 강남구 대치동 514',
      lat: 37.4959,
      lng: 127.0722,
      placeUrl: 'https://place.map.kakao.com/setec1',
    },
    {
      placeId: 'setec2',
      name: 'SETEC 주차장',
      roadAddress: '서울 강남구 남부순환로 3104',
      address: '서울 강남구 대치동 514',
      lat: 37.49595,
      lng: 127.07225,
      placeUrl: 'https://place.map.kakao.com/setec2',
    },
    {
      placeId: 'other1',
      name: '대치타워 주차장',
      roadAddress: '서울 강남구 삼성로 230',
      address: '서울 강남구 대치동 989-1',
      lat: 37.4985,
      lng: 127.0621,
      placeUrl: 'https://place.map.kakao.com/other1',
    },
  ];

  const deduped = deduplicateKakaoPlaces(rawKakao, origin, []);
  assert.equal(deduped.length, 3, 'same-address private duplicates must collapse to 1 each while distinct lot stays');

  // 즐겨찾기된 항목이 있으면 중복 중 즐겨찾기 항목을 우선 보존
  const dedupedFav = deduplicateKakaoPlaces(rawKakao, origin, ['gn2']);
  assert.equal(dedupedFav.some((x) => x.placeId === 'gn2'), true);
  assert.equal(dedupedFav.some((x) => x.placeId === 'gn1'), false);
});

test('⑬ 24-hour pickup time normalizer handles direct typing (23:30, 2330, 9:05) and rejects invalid input', () => {
  assert.equal(normalizePickupTimeInput('23:30'), '23:30');
  assert.equal(normalizePickupTimeInput('2330'), '23:30');
  assert.equal(normalizePickupTimeInput('9:05'), '09:05');
  assert.equal(normalizePickupTimeInput('00:00'), '00:00');
  assert.equal(normalizePickupTimeInput('18:45'), '18:45');
  assert.equal(normalizePickupTimeInput('24:00'), null);
  assert.equal(normalizePickupTimeInput('23:60'), null);
  assert.equal(normalizePickupTimeInput('abc'), null);
  assert.equal(normalizePickupTimeInput(''), null);
});

test('③④⑤⑥⑦⑧⑨⑫⑭ UI compliance: 기준 위치, keep-all, zoom badge top-left, pick cancel, detail close, warning reactivity, raw data intact', () => {
  const mainText = fs.readFileSync(path.join(appRoot, 'src/main.js'), 'utf8');
  const mapText = fs.readFileSync(path.join(appRoot, 'src/map-view.js'), 'utf8');
  const cssText = fs.readFileSync(path.join(appRoot, 'src/style.css'), 'utf8');

  // ④ "내 위치" 완전 제거 및 "기준 위치" 통일
  assert.doesNotMatch(mainText, /내 위치/);
  assert.doesNotMatch(mapText, /내 위치/);
  assert.match(mapText, /기준 위치로 이동/);
  assert.match(mainText, /기준 위치 거리/);

  // ⑤ 기준 위치 카드 keep-all & 버튼 줄 분리
  assert.match(cssText, /\.origin-bar\s*\{[^}]*flex-direction:\s*column/s);
  assert.match(cssText, /\.origin-title\s*\{[^}]*word-break:\s*keep-all/s);

  // ⑦ 위치 찍기 취소 버튼 & "여기로 정하기" 중복 제거
  assert.match(mainText, /id="cancelMapPickBtn"/);
  assert.doesNotMatch(mainText, /여기로 정하기/);
  assert.match(mainText, /이 위치로 저장/);

  // ⑧ 확대 배지 좌상단 이동 (하단 카카오 로고·축척 보호)
  assert.match(cssText, /\.map-zoom-badge\s*\{[^}]*top:\s*10px;[^}]*left:\s*10px;/s);
  assert.doesNotMatch(cssText, /\.map-zoom-badge\s*\{[^}]*bottom:\s*10px;/s);

  // ⑨ 민영 상세 닫기 버튼 & 라벨/본문 블록 분리
  assert.match(mainText, /class="detail-note-title"/);
  assert.match(mainText, /class="sheet-title-row"/);

  // ③⑥ "시영 실시간 (2곳)" 및 "민영 (카카오맵 실시간)" 제거
  assert.doesNotMatch(mainText, /시영 실시간 \(2곳\)/);
  assert.doesNotMatch(mainText, /민영 \(카카오맵 실시간\)/);

  // ⑫ 즐겨찾기 필터 0곳 안내 & 전체 보기 버튼
  assert.match(mainText, /즐겨찾기 필터가 켜져 있어요/);

  // 단속 경고 탭 하원 시간 연동 현황 카드
  assert.match(mainText, /id="warningTimeStatusCard"/);

  // ⑭ 공공데이터 원자료 그대로 유지 (수정 금지)
  assert.ok(dataset.cctvs.some((c) => c.location.includes('은마아프트 북문앞')));
  assert.ok(dataset.cctvs.some((c) => c.location.includes('대치레미안하이스턴')));
});

test('①② list fee one-line, free-minutes badge (>0 only), private Kakao CTA, and non-guessed parking method', () => {
  const hangnyeoul = dataset.publicLots.find((l) => l.name.includes('학여울역'));
  const tancheon = dataset.publicLots.find((l) => l.name.includes('탄천'));
  assert.equal(formatLotFeeOneLine(hangnyeoul), '기본 5분 370원 · 1시간 4,440원');
  assert.equal(formatLotFeeOneLine(tancheon), '기본 5분 100원 · 1시간 1,200원');

  // 현재 공영 14곳은 모두 freeMinutes === 0 이므로 무료 배지가 뜨지 않아야 함
  for (const lot of dataset.publicLots) {
    assert.equal(lot.freeMinutes, 0);
    assert.equal(getFreeMinutesBadgeText(lot), '');
    // 공공데이터 원자료에 기계식/자주식 필드가 없으므로 임의 추정 금지 -> 미확인
    const method = getParkingMethodInfo(lot);
    assert.equal(method.verified, false);
    assert.equal(method.label, '주차 방식 미확인');
  }

  // freeMinutes > 0 및 출처 확인 주차 방식(자주식/기계식)이 주입되면 정확히 표기
  assert.equal(getFreeMinutesBadgeText({ freeMinutes: 10 }), '10분 무료');
  assert.equal(getFreeMinutesBadgeText({ freeMinutes: 0 }), '');
  assert.deepEqual(getParkingMethodInfo({ parkingMethod: 'self' }), { code: 'self', label: '자주식', verified: true });
  assert.deepEqual(getParkingMethodInfo({ parkingMethod: 'mechanical' }), { code: 'mechanical', label: '기계식', verified: true });
  assert.deepEqual(getParkingMethodInfo({ category: '구영 노상', name: '테스트 노상주차장' }), {
    code: 'unknown',
    label: '주차 방식 미확인',
    verified: false,
  });

  const merged = mergeParkingResults(
    dataset.publicLots,
    [
      {
        placeId: '9911',
        name: '대치 민영테스트 주차장',
        address: '서울 강남구 대치동 989-1',
        lat: 37.4985,
        lng: 127.0621,
        placeUrl: 'https://place.map.kakao.com/9911',
      },
    ],
    dataset.hubs[0],
  );
  const pubItem = merged.find((x) => x.kind === 'public' && x.name.includes('학여울역'));
  const privItem = merged.find((x) => x.kind === 'kakao');
  assert.equal(pubItem.feeOneLine, '기본 5분 370원 · 1시간 4,440원');
  assert.equal(pubItem.freeMinutesBadge, '');
  assert.equal(pubItem.parkingMethodInfo.label, '주차 방식 미확인');
  assert.equal(privItem.feeOneLine, '');
  assert.equal(privItem.parkingMethodInfo.label, '주차 방식 미확인');

  const mainText = fs.readFileSync(path.join(appRoot, 'src/main.js'), 'utf8');
  assert.match(mainText, /요금은 카카오맵에서/);
  assert.match(mainText, /badge free-highlight/);
});

test('③④ search help hidden by default with ? toggle, and parking tab map between search and list supports public+private pins', () => {
  const mainText = fs.readFileSync(path.join(appRoot, 'src/main.js'), 'utf8');
  assert.match(mainText, /let searchHelpOpen = false;/);
  assert.match(mainText, /id="toggleSearchHelpBtn"/);
  assert.match(mainText, /id="searchHelpPanel"/);

  // 검색 카드 -> 지도 카드 -> 리스트 카드 순서 배치 검증
  const idxSearch = mainText.indexOf('id="parkingSearchCard"');
  const idxMap = mainText.indexOf('id="parkingMapCard"');
  const idxList = mainText.indexOf('id="parkingResultsCard"');
  assert.ok(idxSearch > 0 && idxMap > idxSearch && idxList > idxMap, 'order must be search -> map -> list');

  // 주차 찾기 지도 SVG 마크업에 공영(P) + 민영(민) + 기준 위치가 모두 렌더링되며 콜론 포함 kakao ID 핀 클릭이 보존됨
  const privateLots = [
    {
      id: 'kakao:777',
      placeId: '777',
      name: '대치타워 민영주차장',
      lat: 37.4985,
      lng: 127.0621,
      kind: 'kakao',
    },
  ];
  const svg = renderDaechiSvgMarkup({
    origin: dataset.hubs[0],
    publicLots: dataset.publicLots.slice(0, 2),
    privateLots,
    layers: { cctv: false, parking: true, roadside: false },
  });
  assert.match(svg, /data-map-pin="parking:kakao:777"/);
  assert.match(svg, /data-map-pin="parking:pub-/);

  const container = createMiniElement('div');
  const selected = [];
  const ctrl = mountInteractiveMap(container, {
    mode: 'parking',
    origin: dataset.hubs[0],
    publicLots: dataset.publicLots.slice(0, 2),
    privateLots,
    layers: { cctv: false, parking: true, roadside: false },
    apiKey: '',
    onSelectPin: (pin) => selected.push(pin),
  });
  const svgHost = container.querySelector('[data-svg-host]');
  svgHost.dispatch('click', {
    target: {
      closest: (sel) => (sel === '[data-map-pin]' ? { dataset: { mapPin: 'parking:kakao:777' } } : null),
    },
  });
  assert.deepEqual(selected, [{ kind: 'parking', id: 'kakao:777' }]);
  ctrl.destroy();
});

test('⑤ enforcement time defaults to current KST, filters active CCTV & roadside zones, and reuses #pickupTimeInput with reset-to-now', () => {
  // KST(UTC+9) 시각 변환 검증 (UTC 날짜 경계 포함)
  assert.equal(getCurrentKstHHMM(new Date('2026-12-10T13:30:00Z')), '22:30');
  assert.equal(getCurrentKstHHMM(new Date('2026-12-10T22:05:00Z')), '07:05');
  assert.equal(getCurrentKstHHMM(new Date('2026-12-11T05:00:00Z')), '14:00');

  // filterByActiveTime=true 시 해당 시각에 유효한 단속 CCTV·길가 허용 구역만 표시
  const svgDay = renderDaechiSvgMarkup({
    origin: dataset.hubs[0],
    cctvs: dataset.cctvs.slice(0, 3),
    roadsideZones: dataset.roadsideZones.slice(0, 3),
    pickupTime: '14:00',
    filterByActiveTime: true,
  });
  assert.match(svgDay, /data-map-pin="cctv:/, '14:00 must show active CCTVs');
  assert.doesNotMatch(svgDay, /data-map-pin="roadside:/, '14:00 must exclude night-only roadside zones');

  const svgNight = renderDaechiSvgMarkup({
    origin: dataset.hubs[0],
    cctvs: dataset.cctvs.slice(0, 3),
    roadsideZones: dataset.roadsideZones.slice(0, 3),
    pickupTime: '22:30',
    filterByActiveTime: true,
  });
  assert.doesNotMatch(svgNight, /data-map-pin="cctv:/, '22:30 must exclude off-hours general CCTVs');
  assert.match(svgNight, /data-map-pin="roadside:/, '22:30 must show allowed roadside zones');

  const mainText = fs.readFileSync(path.join(appRoot, 'src/main.js'), 'utf8');
  assert.match(mainText, /let enforcementTimeMode = 'now';/);
  assert.match(mainText, /id="openTimeSheetBtn"/);
  assert.match(mainText, /id="resetTimeNowBtn"/);
  assert.match(mainText, /function openTimeSheet\(\)/);
  assert.match(mainText, /filterByActiveTime:\s*true/);
});

test('QA 12/11 ①②③④⑥: hide unverified method badge, softer private fee copy, unified CCTV count, KST+spacing, and full public category labels', () => {
  // ⑥ 구영/시영 축약 → 필터 표기와 맞춘 전체 명칭
  assert.equal(formatPublicLotCategory('구영 노상'), '구청 공영 노상');
  assert.equal(formatPublicLotCategory('구영 노외'), '구청 공영 노외');
  assert.equal(formatPublicLotCategory('시영 노상'), '서울시 공영 노상');
  assert.equal(formatPublicLotCategory('시영 노외'), '서울시 공영 노외');

  // 원자료(parking-data.json)는 수정하지 않고, 병합 결과의 displayCategory와 검색만 확장
  assert.ok(dataset.publicLots.some((l) => l.category === '구영 노상'));
  assert.ok(dataset.publicLots.some((l) => l.category === '시영 노외'));
  const searchedByFullLabel = mergeParkingResults(dataset.publicLots, [], dataset.hubs[0], { query: '구청 공영' });
  assert.equal(searchedByFullLabel.length, 14);
  assert.ok(searchedByFullLabel.every((l) => l.displayCategory.startsWith('구청 공영')));

  const mainText = fs.readFileSync(path.join(appRoot, 'src/main.js'), 'utf8');
  const cssText = fs.readFileSync(path.join(appRoot, 'src/style.css'), 'utf8');

  // ① 출처 미확인 주차 방식 배지는 카드·상세 모두 숨김, 상세에 한 줄 안내만
  assert.match(mainText, /function renderParkingMethodBadge\(methodInfo\)\s*\{[\s\S]*?if\s*\(!m\.verified\)\s*return\s*'';/);
  assert.match(mainText, /주차 방식:\s*\$\{isKakao\s*\?\s*'제공 정보에 없음'\s*:\s*'공공데이터에 없음'\}/);
  assert.match(cssText, /\.detail-method-note\s*\{/);

  // ② 민영 노란 박스 문구 개선 및 축소
  assert.doesNotMatch(mainText, /민영 요금 미제공/);
  assert.match(mainText, /이 앱에는 민영 요금 정보가 없어요/);
  assert.match(mainText, /요금은 카카오맵에서/);

  // ③ 단속 지도 목록 상단 "전체 57대 · 일부 24시간" 제거 → "○○:○○ 유효 N대 / 전체 57대"
  assert.doesNotMatch(mainText, /전체 \$\{CCTVS\.length\}대 · 일부 24시간/);
  assert.match(mainText, /id="mapCctvCountBadge">\$\{escapeHtml\(origin\.pickupTime\)\} 유효 \$\{activeCctvs\.length\}대 \/ 전체 \$\{CCTVS\.length\}대/);

  // ④ 시각 변경 상태 표기 KST 유지 + "23:30은" 조사 붙여쓰기
  assert.match(mainText, /기준 \(시각 변경, KST\)/);
  assert.match(mainText, /<strong>\$\{timeHeadingPrefix\}은<\/strong>/);
  assert.doesNotMatch(mainText, /<\/strong>은\s/);

  // ⑥ 필터 라벨도 서울시 공영으로 통일
  assert.match(mainText, />서울시 공영 \(2곳\)</);
  assert.doesNotMatch(mainText, />시영 공영 \(2곳\)</);
});

test('QA 12/11 ⑤: parking initial map auto-fits nearest public lot and picker opens at marker-visible zoom', async () => {
  // 1) 기본 기준 위치(HUBS[0])와 피클 QA 좌표(37.49704, 127.06649) 모두에서 가장 가까운 공영 1곳 이상이 첫 화면에 포함
  for (const origin of [dataset.hubs[0], { lat: 37.49704, lng: 127.06649 }]) {
    const view = computeInitialMapView({
      origin,
      targets: dataset.publicLots,
      mode: 'parking',
      containerWidth: 320,
      containerHeight: 240,
    });
    assert.ok(view.nearestTarget, 'must pick nearest public lot');
    assert.ok(view.kakaoLevel >= 5, `320x240 parking map at ${origin.lat},${origin.lng} must widen to Lv.5+ (got Lv.${view.kakaoLevel})`);
    const vp = createSvgViewport({ centerLat: origin.lat, centerLng: origin.lng, zoom: view.svgZoom });
    assert.equal(
      isPointInSvgViewport(vp, view.nearestTarget.lat, view.nearestTarget.lng, 0.08),
      true,
      `nearest public lot (${view.nearestTarget.name}) must be visible inside initial SVG viewport`,
    );
  }

  // 2) 위치 변경(picker) 창도 Lv.3 빈 화면이 아닌 마커가 보이는 Lv.4 이상으로 시작
  const pickerView = computeInitialMapView({
    origin: { lat: 37.49704, lng: 127.06649 },
    targets: [...dataset.publicLots, ...dataset.cctvs],
    mode: 'picker',
    containerWidth: 320,
    containerHeight: 196,
  });
  assert.ok(pickerView.kakaoLevel >= 4, `picker must open at Lv.4+ (got Lv.${pickerView.kakaoLevel})`);
  const pickerVp = createSvgViewport({ centerLat: 37.49704, centerLng: 127.06649, zoom: pickerView.svgZoom });
  assert.equal(
    isPointInSvgViewport(pickerVp, pickerView.nearestTarget.lat, pickerView.nearestTarget.lng, 0.08),
    true,
    'picker initial SVG viewport must include at least one marker',
  );

  // 3) Kakao Map getBounds()에 가장 가까운 공영이 안 들어가면 자동으로 레벨을 한 단계씩 넓혀 포함
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  let kakaoLevel = 4;
  const makeLatLng = (lat, lng) => ({ getLat: () => lat, getLng: () => lng });

  globalThis.window = {
    kakao: {
      maps: {
        LatLng: function LatLng(lat, lng) {
          return makeLatLng(lat, lng);
        },
        Map: function KakaoMap(_host, opts) {
          kakaoLevel = opts.level;
          return {
            setDraggable() {},
            setZoomable() {},
            getLevel: () => kakaoLevel,
            getCenter: () => opts.center,
            getBounds: () => {
              // 실제 카카오맵 축척 근사: Lv.4는 반경 ~0.0018도, Lv.5는 ~0.0036도, Lv.6은 ~0.0072도
              const span = 0.0018 * Math.pow(2, kakaoLevel - 4);
              const cLat = opts.center.getLat();
              const cLng = opts.center.getLng();
              return {
                getSouthWest: () => makeLatLng(cLat - span, cLng - span),
                getNorthEast: () => makeLatLng(cLat + span, cLng + span),
              };
            },
            setLevel(lv) {
              kakaoLevel = lv;
            },
            setCenter() {},
            relayout() {},
          };
        },
        CustomOverlay: function CustomOverlay() {
          return { setMap() {}, getMap: () => ({}) };
        },
        Circle: function Circle() {
          return { setMap() {}, getMap: () => ({}) };
        },
        event: { addListener() {} },
      },
    },
  };
  globalThis.document = {
    createElement: (tag) => createMiniElement(tag),
  };

  try {
    const host = createMiniElement('div');
    const ctrl = mountInteractiveMap(host, {
      mode: 'parking',
      origin: { lat: 37.49704, lng: 127.06649 },
      publicLots: dataset.publicLots,
      privateLots: [],
      layers: { cctv: false, parking: true, roadside: false },
      apiKey: 'mock-key',
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(ctrl.getEngine(), 'kakao');
    assert.ok(ctrl.getKakaoLevel() >= 5, `parking map Kakao level must be >= 5 so nearest public lot fits (got ${ctrl.getKakaoLevel()})`);
    ctrl.destroy();
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});

test('12/12: pickup-time fee status (on-street off-hours 0원, Gangnam-run off-street night 50%, weekend check)', () => {
  const onStreet = dataset.publicLots.find((l) => l.category === '구영 노상');
  const guOffStreet = dataset.publicLots.find((l) => l.category === '구영 노외' && l.unitFee >= 200);
  const grade4 = dataset.publicLots.find((l) => l.category === '구영 노외' && l.unitFee === 100 && l.unitMinutes === 5);
  const siOffStreet = dataset.publicLots.find((l) => l.category === '시영 노외');
  const WED = 3;
  const SAT = 6;
  assert.equal(getLotTimeFeeStatus(onStreet, '21:50', WED).kind, 'free-offhours');
  assert.equal(getLotTimeFeeStatus(onStreet, '21:50', WED).hourFee, 0);
  assert.equal(getLotTimeFeeStatus(onStreet, '08:59', WED).kind, 'free-offhours');
  assert.equal(getLotTimeFeeStatus(onStreet, '14:00', WED).kind, null);
  assert.equal(getLotTimeFeeStatus(onStreet, '14:00', SAT).kind, 'weekend-check');
  const night = getLotTimeFeeStatus(guOffStreet, '21:00', WED);
  assert.equal(night.kind, 'night-discount');
  assert.equal(night.hourFee, Math.round(calculateStayFee(guOffStreet, 60) / 2));
  assert.equal(getLotTimeFeeStatus(guOffStreet, '07:59', WED).kind, 'night-discount');
  assert.equal(getLotTimeFeeStatus(guOffStreet, '08:00', WED).kind, null);
  assert.equal(getLotTimeFeeStatus(guOffStreet, '19:59', WED).kind, null);
  assert.equal(getLotTimeFeeStatus(siOffStreet, '21:00', WED).kind, null);
  assert.ok(grade4, '4급지(탄천) 데이터');
  assert.equal(getLotTimeFeeStatus(grade4, '21:00', WED).kind, null, '4급지는 야간 감면 제외');
  assert.equal(getLotTimeFeeStatus({ kind: 'kakao' }, '21:00', WED).kind, null);
});

test('12/12: next roadside opening when no zone is allowed now', () => {
  const zones = dataset.roadsideZones.map((z, i) => ({ ...z, distance: 100 * (i + 1) }));
  const next = getNextRoadsideOpening(zones, '19:00');
  assert.ok(next);
  assert.match(next.start, /^\d{2}:\d{2}$/);
  assert.ok(next.count >= 1);
  assert.ok(Number.isFinite(next.nearest));
  for (const z of zones) {
    if (z.allowWindows.some((w) => w.start === next.start)) assert.ok(evaluateRoadsideZone(z, next.start).allowedNow);
  }
  assert.equal(getNextRoadsideOpening(zones, 'bad'), null);
});

test('12/12 policy: interstitial once per run, own-app share link only, analytics events, 24h wording follows data', () => {
  const platformSrc = fs.readFileSync(path.join(appRoot, 'src/platform.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(appRoot, 'src/main.js'), 'utf8');
  assert.match(platformSrc, /MAX_INTERSTITIALS_PER_RUN = 1/);
  const links = platformSrc.match(/intoss:\/\/[a-z-]+/g) || [];
  assert.ok(links.length > 0);
  for (const l of links) assert.equal(l, 'intoss://daechi-parking');
  assert.match(mainSrc, /logEvent\('parking_navigate'/);
  assert.match(mainSrc, /logEvent\('parking_detail_view'/);
  assert.match(mainSrc, /24시간 상시 단속 CCTV가 없어요/);
  assert.equal(dataset.cctvs.filter((c) => c.is24h).length, 0);
});

test('12/13: short fee chips follow pickup-time fee status (night 50%, off-hours 0원, otherwise unchanged)', () => {
  const guOffStreet = dataset.publicLots.find((l) => l.category === '구영 노외' && l.unitFee >= 200);
  const onStreet = dataset.publicLots.find((l) => l.category === '구영 노상');
  const WED = 3;
  const base = estimateShortStayFees(guOffStreet);
  const night = getLotTimeFeeStatus(guOffStreet, '21:00', WED);
  const n = applyTimeFeeToShortFees(base, night);
  assert.equal(n.adjusted, true);
  const hour = n.fees.find((f) => f.minutes === 60);
  assert.equal(hour.fee, night.hourFee, '1시간 칩 = 배지 할인가');
  assert.equal(hour.baseFee, base.find((f) => f.minutes === 60).fee);
  n.fees.forEach((f, i) => assert.equal(f.fee, Math.round(base[i].fee * 0.5)));
  const off = applyTimeFeeToShortFees(estimateShortStayFees(onStreet), getLotTimeFeeStatus(onStreet, '21:50', WED));
  assert.equal(off.adjusted, true);
  assert.ok(off.fees.every((f) => f.fee === 0));
  const day = applyTimeFeeToShortFees(base, getLotTimeFeeStatus(guOffStreet, '14:00', WED));
  assert.equal(day.adjusted, false);
  assert.deepEqual(day.fees.map((f) => f.fee), base.map((f) => f.fee));
  assert.equal(applyTimeFeeToShortFees(undefined, night).fees.length, 0);
});

test('12/14: home-screen shortcut guide UI and state are removed, and legacy saved data loads cleanly', () => {
  const reloaded = normalizeState(
    {
      myAcademy: { configured: true, name: '대치수학', lat: 37.4981, lng: 127.0626, pickupTime: '21:50' },
      favoritePublicIds: ['pub-hangnyeoul'],
      favoriteKakaoPlaces: [{ placeId: '100', placeUrl: 'https://place.map.kakao.com/100' }],
      shortcutDismissed: true,
    },
    dataset.hubs[0],
  );
  assert.equal(reloaded.myAcademy.configured, true);
  assert.equal(reloaded.myAcademy.name, '대치수학');
  assert.deepEqual(reloaded.favoritePublicIds, ['pub-hangnyeoul']);
  assert.equal(reloaded.favoriteKakaoPlaces.length, 1);
  assert.equal('shortcutDismissed' in reloaded, false);
  assert.equal('shortcutDismissed' in createInitialState(dataset.hubs[0]), false);

  const mainSrc = fs.readFileSync(path.join(appRoot, 'src/main.js'), 'utf8');
  const storeSrc = fs.readFileSync(path.join(appRoot, 'src/store.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(appRoot, 'src/style.css'), 'utf8');
  const htmlSrc = fs.readFileSync(path.join(appRoot, 'index.html'), 'utf8');
  const combined = `${mainSrc}\n${storeSrc}\n${cssSrc}\n${htmlSrc}`;

  assert.doesNotMatch(combined, /홈 화면/);
  assert.doesNotMatch(combined, /openShortcutGuide|dismissShortcut|shortcutDismissed/);
});

test('12/14: official gncity fee corrections (night fees, free schedules, Eunma disclaimer, Hanti 2 lots, Tancheon grade-4)', () => {
  const WED = 3;
  const SAT = 6;
  const SUN = 0;

  // ① 도곡로421: 야간(20~08시) 5분 200원 (1시간 2,400원)
  const dogok421 = dataset.publicLots.find((l) => l.id === 'pub-173447');
  assert.ok(dogok421);
  assert.equal(dogok421.nightFee, 200);
  assert.equal(dogok421.nightStart, '20:00');
  assert.equal(dogok421.nightEnd, '08:00');
  assert.match(dogok421.feeSummary, /20~08시 5분 200원/);
  const d421Night = getLotTimeFeeStatus(dogok421, '21:00', WED);
  assert.equal(d421Night.kind, 'night-discount');
  assert.equal(d421Night.hourFee, 2400);
  assert.equal(applyTimeFeeToShortFees(estimateShortStayFees(dogok421), d421Night).fees[0].fee, 400); // 10분 400원

  // ② 대치2동문화센터: 23개소 확인 야간 5분 150원 + 일요일 12~24시 무료(일요일 야간에도 무료 우선)
  const daechi2 = dataset.publicLots.find((l) => l.id === 'pub-173359');
  assert.ok(daechi2);
  assert.equal(daechi2.nightFee, 150);
  assert.equal(daechi2.nightStart, '20:00');
  assert.equal(daechi2.nightEnd, '08:00');
  assert.match(daechi2.feeSummary, /20~08시 5분 150원/);
  assert.match(daechi2.feeSummary, /일요일 12~24시 무료/);
  assert.equal(getLotTimeFeeStatus(daechi2, '21:00', WED).hourFee, 1800);
  assert.equal(getLotTimeFeeStatus(daechi2, '14:00', SUN).kind, 'free-offhours');
  assert.equal(getLotTimeFeeStatus(daechi2, '14:00', SUN).hourFee, 0);
  assert.equal(getLotTimeFeeStatus(daechi2, '21:00', SUN).kind, 'free-offhours');
  assert.equal(getLotTimeFeeStatus(daechi2, '21:00', SUN).hourFee, 0);
  assert.equal(getLotTimeFeeStatus(daechi2, '11:30', SUN).kind, null);

  // 도곡초교: 23개소 확인 야간 5분 150원
  const dogokElem = dataset.publicLots.find((l) => l.id === 'pub-1441342');
  assert.ok(dogokElem);
  assert.equal(dogokElem.nightFee, 150);
  assert.match(dogokElem.feeSummary, /20~08시 5분 150원/);
  assert.equal(getLotTimeFeeStatus(dogokElem, '21:00', WED).hourFee, 1800);

  // ③ 은마아파트: 2시간 초과 요금 미반영 + 현장 확인 문구만
  const eunma = dataset.publicLots.find((l) => l.id === 'pub-1568804');
  assert.ok(eunma);
  assert.equal(eunma.baseFee, 300);
  assert.equal(eunma.unitFee, 300);
  assert.match(eunma.feeSummary, /2시간 넘으면 요금 달라질 수 있음\(현장 확인\)/);
  assert.doesNotMatch(eunma.feeSummary, /(?<![0-9,])600원/);

  // ④ 대치유수지체육공원: 토·공휴일 무료 표시 및 주말 0원
  const yusuji = dataset.publicLots.find((l) => l.id === 'pub-1565220');
  assert.ok(yusuji);
  assert.equal(yusuji.weekendFree, true);
  assert.match(yusuji.feeSummary, /토·공휴일 무료/);
  assert.equal(getLotTimeFeeStatus(yusuji, '14:00', SAT).kind, 'free-offhours');
  assert.equal(getLotTimeFeeStatus(yusuji, '14:00', SAT).hourFee, 0);
  assert.equal(getLotTimeFeeStatus(yusuji, '14:00', SUN).kind, 'free-offhours');
  assert.equal(getLotTimeFeeStatus(yusuji, '14:00', WED).kind, null);

  // ⑤ 한티역 공영 2곳 (도곡로 327 노외, 한티역 도곡시장 노상)
  const dogok327 = dataset.publicLots.find((l) => l.id === 'pub-gncity-dogok327');
  const hantiMarket = dataset.publicLots.find((l) => l.id === 'pub-gncity-hanti-dogokmarket');
  assert.ok(dogok327, '도곡로 327 공영주차장 must exist');
  assert.equal(dogok327.category, '구영 노외');
  assert.match(dogok327.address, /역삼동 765-22/);
  assert.equal(dogok327.baseFee, 400);
  assert.equal(dogok327.nightFee, 200);
  assert.equal(dogok327.sourceCode, 'park.gncity.or.kr');
  assert.equal(dogok327.checkedDate, '2026-12-14');
  assert.equal(getLotTimeFeeStatus(dogok327, '21:00', WED).hourFee, 2400);

  assert.ok(hantiMarket, '한티역 도곡시장 공영주차장 must exist');
  assert.equal(hantiMarket.category, '구영 노상');
  assert.match(hantiMarket.address, /역삼동 756/);
  assert.equal(hantiMarket.baseFee, 400);
  assert.equal(hantiMarket.weekendFree, true);
  assert.match(hantiMarket.feeSummary, /주말·공휴일 무료/);
  assert.equal(hantiMarket.sourceCode, 'park.gncity.or.kr');
  assert.equal(hantiMarket.checkedDate, '2026-12-14');
  assert.equal(getLotTimeFeeStatus(hantiMarket, '14:00', SAT).kind, 'free-offhours');
  assert.equal(getLotTimeFeeStatus(hantiMarket, '14:00', SAT).hourFee, 0);

  // 역삼동 추가 공영주차장도 카카오 PK6 중복 제거 대상에 포함
  assert.equal(
    isDuplicateWithPublic(
      { name: '도곡로 327 노외주차장', address: '서울 강남구 역삼동 765-22', lat: 37.4962, lng: 127.0518 },
      dataset.publicLots,
    ),
    true,
  );

  // ⑥ 탄천: 4급지 야간 감면 제외 유지
  const tancheon = dataset.publicLots.find((l) => l.id === 'pub-173437');
  assert.ok(tancheon);
  assert.equal(tancheon.nightFee, undefined);
  assert.equal(getLotTimeFeeStatus(tancheon, '21:00', WED).kind, null);
});

test('12/15 copy polish ①②③④⑤: night applied fee first, deduped card/detail copy, header nowrap items, map visible/total badge, off-hours sign cue', async () => {
  const WED = 3;
  const dogok421 = dataset.publicLots.find((l) => l.id === 'pub-173447');
  const daechi2 = dataset.publicLots.find((l) => l.id === 'pub-173359');
  const eunma = dataset.publicLots.find((l) => l.id === 'pub-1568804');
  const yusuji = dataset.publicLots.find((l) => l.id === 'pub-1565220');
  const hantiMarket = dataset.publicLots.find((l) => l.id === 'pub-gncity-hanti-dogokmarket');
  const dogok327 = dataset.publicLots.find((l) => l.id === 'pub-gncity-dogok327');

  // ① 야간 시간대: 지금 적용 단가를 주 표기로, 기본가는 보조 표기로 분리
  const d421Night = getLotTimeFeeStatus(dogok421, '06:35', WED);
  assert.equal(d421Night.cardBadgeLabel, '야간 20~08시');
  const nightDisplayNow = formatLotFeeDisplay(dogok421, d421Night, { isNowTime: true, pickupTime: '06:35' });
  assert.equal(nightDisplayNow.mode, 'night');
  assert.equal(nightDisplayNow.primary, '지금 야간 5분 200원');
  assert.equal(nightDisplayNow.secondary, '기본가 5분 400원');
  const nightDisplayCustom = formatLotFeeDisplay(dogok421, d421Night, { isNowTime: false, pickupTime: '21:00' });
  assert.equal(nightDisplayCustom.primary, '21:00 야간 5분 200원');
  assert.equal(nightDisplayCustom.secondary, '기본가 5분 400원');

  // 평시(주간)는 기존 한 줄 요금 유지
  const d421Day = getLotTimeFeeStatus(dogok421, '14:00', WED);
  const dayDisplay = formatLotFeeDisplay(dogok421, d421Day, { isNowTime: true, pickupTime: '14:00' });
  assert.equal(dayDisplay.mode, 'default');
  assert.equal(dayDisplay.primary, '기본 5분 400원 · 1시간 4,800원');
  assert.equal(dayDisplay.secondary, '');

  // ② 상세 시트 중복 문구 정리 (원본 데이터 값 불변)
  const countMatches = (str, re) => (str.match(re) || []).length;

  const daechi2Meta = formatLotDetailMeta(daechi2, daechi2.note);
  const daechi2Combined = `${daechi2Meta.feeSummary} | ${daechi2Meta.operatingHours} | ${daechi2Meta.note}`;
  assert.equal(countMatches(daechi2Combined, /일요일\s*12(?::00)?~24(?::00|시)\s*무료/g), 1, '대치2동 일요일 무료 1회만');

  const hantiMeta = formatLotDetailMeta(hantiMarket, hantiMarket.note);
  const hantiCombined = `${hantiMeta.feeSummary} | ${hantiMeta.operatingHours} | ${hantiMeta.note}`;
  assert.equal(countMatches(hantiCombined, /주말·공휴일 무료/g), 1, '한티역 주말·공휴일 무료 1회만');

  const eunmaMeta = formatLotDetailMeta(eunma, eunma.note);
  const eunmaCombined = `${eunmaMeta.feeSummary} | ${eunmaMeta.operatingHours} | ${eunmaMeta.note}`;
  assert.equal(countMatches(eunmaCombined, /2시간 넘으면/g), 1, '은마 2시간 넘으면 안내 1회만');

  const yusujiMeta = formatLotDetailMeta(yusuji, yusuji.note);
  const yusujiCombined = `${yusujiMeta.feeSummary} | ${yusujiMeta.operatingHours} | ${yusujiMeta.note}`;
  assert.equal(countMatches(yusujiCombined, /토·공휴일 무료/g), 1, '대치유수지 토·공휴일 무료 1회만');

  const dogok327Meta = formatLotDetailMeta(dogok327, dogok327.note);
  const dogok327Combined = `${dogok327Meta.feeSummary} | ${dogok327Meta.operatingHours} | ${dogok327Meta.note}`;
  assert.equal(countMatches(dogok327Combined, /20~08시 5분 200원/g), 1, '도곡로 327 야간 단가 1회만');

  // ⑤ 운영시간 밖 · 0원 카드 짧은 단서 "현장 표지판 확인" 한 줄
  const eunmaOff = getLotTimeFeeStatus(eunma, '06:35', WED);
  assert.equal(eunmaOff.kind, 'free-offhours');
  const offDisplay = formatLotFeeDisplay(eunma, eunmaOff, { isNowTime: true, pickupTime: '06:35' });
  assert.equal(offDisplay.mode, 'free');
  assert.equal(offDisplay.primary, '지금 0원');
  assert.equal(offDisplay.secondary, '기본가 5분 300원');
  assert.match(offDisplay.signNote, /현장 표지판 확인/);

  // ④ 지도 배지 "지도에 n곳 표시 / 전체 m곳" 및 뷰포트 연동
  assert.equal(formatParkingMapBadge(6, 27), '지도에 6곳 표시 / 전체 27곳');
  assert.equal(formatParkingMapBadge(null, 16), '전체 16곳');
  assert.equal(formatParkingMapBadge(99, 16), '지도에 16곳 표시 / 전체 16곳');

  const vp = createSvgViewport({ centerLat: dataset.hubs[0].lat, centerLng: dataset.hubs[0].lng, zoom: 1.4 });
  const visibleCount = countVisiblePointsInSvgViewport(vp, dataset.publicLots, {
    containerWidth: 320,
    containerHeight: 240,
  });
  assert.ok(visibleCount >= 1 && visibleCount <= dataset.publicLots.length);

  const visibleEvents = [];
  const host = createMiniElement('div');
  const ctrl = mountInteractiveMap(host, {
    mode: 'parking',
    origin: dataset.hubs[0],
    publicLots: dataset.publicLots,
    privateLots: [],
    layers: { cctv: false, parking: true, roadside: false },
    apiKey: '',
    onVisibleCountChange: (info) => visibleEvents.push(info),
  });
  assert.ok(visibleEvents.length >= 1, 'parking map must emit initial visible/total count');
  const latest = visibleEvents[visibleEvents.length - 1];
  assert.equal(latest.total, dataset.publicLots.length);
  assert.ok(latest.visible >= 1 && latest.visible <= latest.total);
  ctrl.destroy();

  // 마크업·스타일 구조 검증 (①②③④⑤)
  const mainSrc = fs.readFileSync(path.join(appRoot, 'src/main.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(appRoot, 'src/style.css'), 'utf8');

  // ① 적용 단가 크게, 기본가 작게 보조
  assert.match(mainSrc, /class="lot-fee-applied"/);
  assert.match(mainSrc, /class="lot-fee-base"/);
  assert.match(cssSrc, /\.lot-fee-line\.is-applied \.lot-fee-applied\s*\{[^}]*font-size:\s*15\.5px/s);
  assert.match(cssSrc, /\.lot-fee-line\.is-applied \.lot-fee-base\s*\{[^}]*font-size:\s*11\.5px/s);

  // ② 카드에서 중복 "○○:○○ 기준 …반영" 캡션 제거
  const listFnStart = mainSrc.indexOf('function renderParkingResultsInner(');
  const listFnEnd = mainSrc.indexOf('function updateParkingMapSummaryBadge(');
  const listFnBody = mainSrc.slice(listFnStart, listFnEnd);
  assert.doesNotMatch(listFnBody, /short-fees-cap/);
  assert.match(listFnBody, /renderTimeFeeBadge\(lot,\s*pickupTime,\s*\{\s*compact:\s*true\s*\}\)/);

  // ③ 헤더 요약 줄 항목 단위 nowrap
  assert.match(mainSrc, /class="origin-sub-item">길가 허용/);
  assert.match(cssSrc, /\.origin-sub-item\s*\{[^}]*white-space:\s*nowrap/s);

  // ④ 지도 배지 "공영 N · 민영 M" 제거 및 formatParkingMapBadge 연동
  assert.doesNotMatch(mainSrc, /공영 \$\{publicShown/);
  assert.match(mainSrc, /formatParkingMapBadge/);

  // ⑤ 운영시간 밖 · 0원 카드 "현장 표지판 확인" 한 줄
  assert.match(mainSrc, /class="lot-sign-note"/);
  assert.match(cssSrc, /\.lot-sign-note\s*\{/);
});

test('12/15 PR #18 QA fix ①: off-hours detail explanation strips parenthetical suffix so free-day note appears once with no nested parens', () => {
  const TUE = 2;
  const SAT = 6;
  const countMatches = (str, re) => (str.match(re) || []).length;

  assert.equal(extractOperatingHoursCore('09:00~19:00 (평일 · 주말·공휴일 무료)'), '09:00~19:00');
  assert.equal(extractOperatingHoursCore('09:00~19:00 (평일 · 토·공휴일 무료)'), '09:00~19:00');
  assert.equal(extractOperatingHoursCore('09:00~19:00 (평일 기준 · 현장 표지판 확인)'), '09:00~19:00');
  assert.equal(extractOperatingHoursCore('05:00~01:00'), '05:00~01:00');

  const hantiMarket = dataset.publicLots.find((l) => l.id === 'pub-gncity-hanti-dogokmarket');
  const yusuji = dataset.publicLots.find((l) => l.id === 'pub-1565220');
  assert.ok(hantiMarket && yusuji);

  // 1) 한티역 도곡시장 공영주차장(구): 평일 운영시간 밖(08:55) 상세 시트 전체 문구에서 "주말·공휴일 무료" 1회만, 괄호 겹침 없음
  const hantiStatus = getLotTimeFeeStatus(hantiMarket, '08:55', TUE);
  assert.equal(hantiStatus.kind, 'free-offhours');
  const hantiNote = formatLotTimeFeeNote(hantiMarket, hantiStatus, '08:55');
  const hantiMeta = formatLotDetailMeta(hantiMarket, hantiMarket.note);
  assert.match(hantiNote, /평일 유료 운영시간 09:00~19:00 밖이에요\./);
  assert.doesNotMatch(hantiNote, /\([^)]*\(/, 'nested parentheses must not appear in off-hours note');
  assert.doesNotMatch(hantiNote, /주말·공휴일 무료/);
  const hantiSheetCombined = `${hantiNote} | ${hantiMeta.feeSummary} | ${hantiMeta.operatingHours} | ${hantiMeta.note}`;
  assert.equal(countMatches(hantiSheetCombined, /주말·공휴일 무료/g), 1, '한티역 상세 시트 전체에서 주말·공휴일 무료는 1회만');

  // 2) 대치유수지체육공원(구): 평일 운영시간 밖(08:55) 상세 시트 전체 문구에서 "토·공휴일 무료" 1회만, 괄호 겹침 없음
  const yusujiStatus = getLotTimeFeeStatus(yusuji, '08:55', TUE);
  assert.equal(yusujiStatus.kind, 'free-offhours');
  const yusujiNote = formatLotTimeFeeNote(yusuji, yusujiStatus, '08:55');
  const yusujiMeta = formatLotDetailMeta(yusuji, yusuji.note);
  assert.match(yusujiNote, /평일 유료 운영시간 09:00~19:00 밖이에요\./);
  assert.doesNotMatch(yusujiNote, /\([^)]*\(/, 'nested parentheses must not appear in off-hours note');
  assert.doesNotMatch(yusujiNote, /토·공휴일 무료/);
  const yusujiSheetCombined = `${yusujiNote} | ${yusujiMeta.feeSummary} | ${yusujiMeta.operatingHours} | ${yusujiMeta.note}`;
  assert.equal(countMatches(yusujiSheetCombined, /토·공휴일 무료/g), 1, '대치유수지 상세 시트 전체에서 토·공휴일 무료는 1회만');

  // 3) 모든 노상 공영주차장(10곳)의 평일 운영시간 밖 설명문에 괄호 겹침이 없어야 함
  const onStreetLots = dataset.publicLots.filter((l) => String(l.category || '').includes('노상'));
  assert.ok(onStreetLots.length >= 10);
  for (const lot of onStreetLots) {
    const st = getLotTimeFeeStatus(lot, '21:50', TUE);
    assert.equal(st.kind, 'free-offhours', `${lot.name} must be free-offhours at 21:50`);
    const note = formatLotTimeFeeNote(lot, st, '21:50');
    assert.match(note, /평일 유료 운영시간 09:00~19:00 밖이에요\./);
    assert.doesNotMatch(note, /\([^)]*\(/, `${lot.name} must have no nested parens`);
  }

  // 주말 무료 detailNote·야간 감면·주말 표지판 확인 문구 유지
  const hantiSat = getLotTimeFeeStatus(hantiMarket, '14:00', SAT);
  assert.match(formatLotTimeFeeNote(hantiMarket, hantiSat, '14:00'), /주말·공휴일 무료 주차장/);
  const dogok421 = dataset.publicLots.find((l) => l.id === 'pub-173447');
  assert.match(formatLotTimeFeeNote(dogok421, getLotTimeFeeStatus(dogok421, '21:00', TUE), '21:00'), /50% 자동 감면/);
  const eunma = dataset.publicLots.find((l) => l.id === 'pub-1568804');
  assert.match(formatLotTimeFeeNote(eunma, getLotTimeFeeStatus(eunma, '14:00', SAT), '14:00'), /주말·공휴일 요금은 현장 표지판/);

  // main.js가 formatLotTimeFeeNote를 사용하고 기존 괄호 중첩 인용을 제거했는지 검증
  const mainSrc = fs.readFileSync(path.join(appRoot, 'src/main.js'), 'utf8');
  assert.match(mainSrc, /formatLotTimeFeeNote\(lot,\s*timeFee,\s*origin\.pickupTime\)/);
  assert.doesNotMatch(mainSrc, /평일 유료 운영시간\(\$\{lot\.operatingHours\}\)/);
});

test('12/15 PR #18 QA fix ②: dragging starting on a map marker does not open detail sheet (only taps do) on Kakao and SVG maps', async () => {
  // 1) Kakao 지도 엔진: 마커 위 드래그(포인터 이동 / 터치 이동 / 카카오 dragstart~dragend) 후 trailing click 무시, 탭은 정상 열림
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const mapEvents = new Map();
  const overlayContents = [];
  let kakaoCenter = { lat: 37.4981, lng: 127.0626 };
  let kakaoLevel = 5;
  const makeLatLng = (lat, lng) => ({ getLat: () => lat, getLng: () => lng });

  globalThis.window = {
    kakao: {
      maps: {
        LatLng: function LatLng(lat, lng) {
          return makeLatLng(lat, lng);
        },
        Map: function KakaoMap(_host, opts) {
          kakaoCenter = { lat: opts.center.getLat(), lng: opts.center.getLng() };
          kakaoLevel = opts.level;
          return {
            setDraggable() {},
            setZoomable() {},
            getLevel: () => kakaoLevel,
            getCenter: () => makeLatLng(kakaoCenter.lat, kakaoCenter.lng),
            getBounds: () => ({
              getSouthWest: () => makeLatLng(kakaoCenter.lat - 0.01, kakaoCenter.lng - 0.01),
              getNorthEast: () => makeLatLng(kakaoCenter.lat + 0.01, kakaoCenter.lng + 0.01),
            }),
            setLevel(lv) {
              kakaoLevel = lv;
            },
            setCenter(pos) {
              kakaoCenter = { lat: pos.getLat(), lng: pos.getLng() };
            },
            relayout() {},
          };
        },
        CustomOverlay: function CustomOverlay(opts) {
          if (opts?.content) overlayContents.push(opts.content);
          let bound = null;
          return {
            setMap(m) {
              bound = m;
            },
            getMap: () => bound,
          };
        },
        Circle: function Circle() {
          return { setMap() {}, getMap: () => ({}) };
        },
        event: {
          addListener(_map, name, fn) {
            if (!mapEvents.has(name)) mapEvents.set(name, []);
            mapEvents.get(name).push(fn);
          },
        },
      },
    },
  };
  globalThis.document = {
    createElement: (tag) => createMiniElement(tag),
  };

  try {
    const container = createMiniElement('div');
    const selected = [];
    const lotA = dataset.publicLots[0];
    const ctrl = mountInteractiveMap(container, {
      mode: 'parking',
      origin: dataset.hubs[0],
      publicLots: [lotA],
      privateLots: [],
      layers: { cctv: false, parking: true, roadside: false },
      apiKey: 'mock-key',
      onSelectPin: (pin) => selected.push(pin),
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(ctrl.getEngine(), 'kakao');

    const pinDom = overlayContents.find((el) => String(el.className || '').includes('kmap-pin'));
    assert.ok(pinDom, 'Kakao parking marker DOM must be created');
    const kakaoHost = container.querySelector('[data-kakao-host]');

    // (a) 일반 탭 (<= 6px): 시트 열림
    kakaoHost.dispatch('pointerdown', { pointerId: 1, button: 0, clientX: 100, clientY: 100, target: pinDom });
    pinDom.dispatch('pointerdown', { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
    kakaoHost.dispatch('pointerup', { pointerId: 1, button: 0, clientX: 102, clientY: 101, target: pinDom });
    pinDom.dispatch('pointerup', { pointerId: 1, button: 0, clientX: 102, clientY: 101 });
    pinDom.dispatch('click', { detail: 1, clientX: 102, clientY: 101 });
    assert.deepEqual(selected, [{ kind: 'parking', id: lotA.id }], 'clean tap on marker must open detail');

    // (b) 마커 위 포인터 끌기 (> 6px) 뒤 trailing click: 시트 안 열림
    selected.length = 0;
    kakaoHost.dispatch('pointerdown', { pointerId: 2, button: 0, clientX: 100, clientY: 100, target: pinDom });
    pinDom.dispatch('pointerdown', { pointerId: 2, button: 0, clientX: 100, clientY: 100 });
    kakaoHost.dispatch('pointermove', { pointerId: 2, clientX: 145, clientY: 112, target: pinDom });
    pinDom.dispatch('pointermove', { pointerId: 2, clientX: 145, clientY: 112 });
    kakaoHost.dispatch('pointerup', { pointerId: 2, button: 0, clientX: 145, clientY: 112, target: pinDom });
    pinDom.dispatch('pointerup', { pointerId: 2, button: 0, clientX: 145, clientY: 112 });
    pinDom.dispatch('click', { detail: 1, clientX: 145, clientY: 112 });
    assert.deepEqual(selected, [], 'pointer drag starting on Kakao marker must NOT open detail sheet');

    // (c) 카카오 Map dragstart -> dragend 직후 trailing click: 시트 안 열림
    for (const fn of mapEvents.get('dragstart') || []) fn();
    for (const fn of mapEvents.get('dragend') || []) fn();
    pinDom.dispatch('click', { detail: 1, clientX: 120, clientY: 120 });
    assert.deepEqual(selected, [], 'trailing click after Kakao map dragend must NOT open detail sheet');

    // (d) 터치 끌기(> 6px) 직후 trailing click: 시트 안 열림
    kakaoHost.dispatch('touchstart', { touches: [{ clientX: 80, clientY: 80 }] });
    pinDom.dispatch('touchstart', { touches: [{ clientX: 80, clientY: 80 }] });
    kakaoHost.dispatch('touchmove', { touches: [{ clientX: 130, clientY: 85 }] });
    pinDom.dispatch('touchmove', { touches: [{ clientX: 130, clientY: 85 }] });
    kakaoHost.dispatch('touchend', { touches: [], changedTouches: [{ clientX: 130, clientY: 85 }] });
    pinDom.dispatch('touchend', { touches: [], changedTouches: [{ clientX: 130, clientY: 85 }] });
    pinDom.dispatch('click', { detail: 1, clientX: 130, clientY: 85 });
    assert.deepEqual(selected, [], 'touch drag starting on Kakao marker must NOT open detail sheet');

    // (e) 드래그 끝난 직후 새 의도적 탭(pointerdown -> pointerup <= 6px -> click): 즉시 시트 열림
    kakaoHost.dispatch('pointerdown', { pointerId: 3, button: 0, clientX: 150, clientY: 150, target: pinDom });
    pinDom.dispatch('pointerdown', { pointerId: 3, button: 0, clientX: 150, clientY: 150 });
    kakaoHost.dispatch('pointerup', { pointerId: 3, button: 0, clientX: 151, clientY: 150, target: pinDom });
    pinDom.dispatch('pointerup', { pointerId: 3, button: 0, clientX: 151, clientY: 150 });
    pinDom.dispatch('click', { detail: 1, clientX: 151, clientY: 150 });
    assert.deepEqual(selected, [{ kind: 'parking', id: lotA.id }], 'fresh tap after drag must still open detail');

    ctrl.destroy();
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }

  // 2) SVG 예비 지도 엔진: 핀 위에서 끌기 시 지도 이동되고 시트 안 열림, 탭일 때만 열림
  const svgContainer = createMiniElement('div');
  const svgSelected = [];
  const lotB = dataset.publicLots[0];
  const svgCtrl = mountInteractiveMap(svgContainer, {
    mode: 'parking',
    origin: dataset.hubs[0],
    publicLots: [lotB],
    privateLots: [],
    layers: { cctv: false, parking: true, roadside: false },
    apiKey: '',
    onSelectPin: (pin) => svgSelected.push(pin),
  });
  const svgHost = svgContainer.querySelector('[data-svg-host]');
  const fakePinTarget = {
    closest: (sel) => (sel === '[data-map-pin]' ? { dataset: { mapPin: `parking:${lotB.id}` } } : null),
  };

  // (a) SVG 핀 위에서 끌기: 뷰포트 이동 + trailing click 무시
  const beforeCenter = svgCtrl.getCenter();
  svgHost.dispatch('pointerdown', { pointerId: 10, button: 0, clientX: 120, clientY: 120, target: fakePinTarget });
  svgHost.dispatch('pointermove', { pointerId: 10, clientX: 185, clientY: 150, target: fakePinTarget });
  svgHost.dispatch('pointerup', { pointerId: 10, button: 0, clientX: 185, clientY: 150, target: fakePinTarget });
  svgHost.dispatch('click', { target: fakePinTarget });
  assert.notDeepEqual(svgCtrl.getCenter(), beforeCenter, 'dragging starting on SVG pin must still pan the map');
  assert.deepEqual(svgSelected, [], 'dragging starting on SVG pin must NOT open detail sheet');

  // (b) SVG 핀 위에서 새 탭: 시트 정상 열림
  svgHost.dispatch('pointerdown', { pointerId: 11, button: 0, clientX: 120, clientY: 120, target: fakePinTarget });
  svgHost.dispatch('pointerup', { pointerId: 11, button: 0, clientX: 122, clientY: 121, target: fakePinTarget });
  svgHost.dispatch('click', { target: fakePinTarget });
  assert.deepEqual(svgSelected, [{ kind: 'parking', id: lotB.id }], 'clean tap on SVG pin must open detail');

  svgCtrl.destroy();
});
