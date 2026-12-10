import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  haversineMeters,
  calculateStayFee,
  estimateShortStayFees,
  isDuplicateWithPublic,
  mergeParkingResults,
  evaluateCctvStatus,
  evaluateRoadsideZone,
} from '../src/parking-logic.js';
import { getKakaoJsKey, hasKakaoKey, searchPrivateParkingKakao } from '../src/kakao-places.js';
import {
  createInitialState,
  normalizeState,
  setMyAcademy,
  toggleFavoritePublic,
  toggleFavoriteKakao,
} from '../src/store.js';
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

test('store persists myAcademy, pickup time, and public favorites locally', () => {
  let st = createInitialState(dataset.hubs[0]);
  st = setMyAcademy(st, { name: '대치수학학원', hub: dataset.hubs[2], pickupTime: '21:40' });
  assert.equal(st.myAcademy.configured, true);
  assert.equal(st.myAcademy.name, '대치수학학원');
  assert.equal(st.myAcademy.pickupTime, '21:40');
  assert.equal(st.myAcademy.hubId, 'hanti-stn');

  st = toggleFavoritePublic(st, 'pub-hangnyeoul');
  assert.deepEqual(st.favoritePublicIds, ['pub-hangnyeoul']);
  const reloaded = normalizeState(JSON.parse(JSON.stringify(st)), dataset.hubs[0]);
  assert.equal(reloaded.myAcademy.name, '대치수학학원');
  assert.equal(reloaded.myAcademy.pickupTime, '21:40');
  assert.deepEqual(reloaded.favoritePublicIds, ['pub-hangnyeoul']);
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
  assert.equal(dataset.publicLots.length, 14);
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
