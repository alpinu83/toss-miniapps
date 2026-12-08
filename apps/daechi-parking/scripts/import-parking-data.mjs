#!/usr/bin/env node
/**
 * 대치동 하원 주차 공공데이터 변환 스크립트 (Aside 실데이터 갱신용)
 *
 * 사용법:
 *   node scripts/import-parking-data.mjs \
 *     --public ./raw/oa-15012-13122.json \
 *     --cctv ./raw/oa-20494.json \
 *     --roadside ./raw/data-15037648.json \
 *     --checked-date 2026-12-08 \
 *     --out ./src/data/parking-data.json
 *
 * - 시영 실시간 잔여 면수(OA-21709 / GetParkingInfo)는 대치동 2곳(학여울역 514-1, 영동6교밑 512-1)만 hasRealtime: true로 표시
 * - 카카오 민영 주차장(PK6)은 정책상 파일/DB에 저장하지 않으며 런타임 SDK로만 조회한다.
 */
import fs from 'node:fs';
import path from 'node:path';

const REALTIME_DAECHI_PATTERNS = [/학여울역/, /영동6교/];

export function isDaechiRealtimeLot(name, address) {
  const hay = `${name || ''} ${address || ''}`;
  return REALTIME_DAECHI_PATTERNS.some((re) => re.test(hay));
}

export function normalizePublicParkingRows(rows, checkedDate = '2026-12-07') {
  const out = [];
  for (let i = 0; i < (rows || []).length; i += 1) {
    const r = rows[i] || {};
    const addr = String(r.ADDR || r.address || r.소재지 || '').trim();
    const name = String(r.PARKING_NAME || r.PKLT_NM || r.name || '').trim();
    if (!name || (!addr.includes('대치') && !name.includes('대치') && !name.includes('학여울') && !name.includes('영동6교'))) {
      continue;
    }
    const lat = Number(r.LAT ?? r.lat);
    const lng = Number(r.LNG ?? r.LOT ?? r.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const hasRealtime = isDaechiRealtimeLot(name, addr);
    const totalSpaces = Number(r.CAPACITY ?? r.TPKCT ?? r.totalSpaces) || 0;
    const baseMinutes = Number(r.TIME_RATE ?? r.BSC_PRK_HR ?? r.baseMinutes) || 5;
    const baseFee = Number(r.RATES ?? r.BSC_PRK_CRG ?? r.baseFee) || 0;
    const unitMinutes = Number(r.ADD_TIME_RATE ?? r.ADD_PRK_HR ?? r.unitMinutes) || baseMinutes;
    const unitFee = Number(r.ADD_RATES ?? r.ADD_PRK_CRG ?? r.unitFee) || baseFee;

    out.push({
      id: `pub-${r.PARKING_CODE || r.PKLT_CD || i}`,
      name,
      category: String(r.PARKING_TYPE_NM || r.category || '공영주차장'),
      address: addr,
      lat,
      lng,
      totalSpaces,
      hasRealtime,
      operatingHours: String(r.WEEKDAY_BEGIN_TIME && r.WEEKDAY_END_TIME ? `${r.WEEKDAY_BEGIN_TIME}~${r.WEEKDAY_END_TIME}` : r.operatingHours || '현장 표지판 확인'),
      freeMinutes: Number(r.freeMinutes) || 0,
      baseMinutes,
      baseFee,
      unitMinutes,
      unitFee,
      feeSummary: `${baseMinutes}분당 ${baseFee.toLocaleString('ko-KR')}원`,
      sourceCode: hasRealtime ? 'OA-21709 · OA-15012' : 'OA-15012 · OA-13122',
      checkedDate,
      note: hasRealtime ? '시영 실시간 대상(GetParkingInfo)' : '실시간 미제공 · 총 면수 및 요금 기준',
    });
  }
  return out;
}

export function normalizeCctvRows(rows) {
  const out = [];
  for (let i = 0; i < (rows || []).length; i += 1) {
    const r = rows[i] || {};
    const loc = String(r.FIX_CCTV_ADDR || r.LOCATION || r.location || r.설치위치 || '').trim();
    if (!loc || !loc.includes('대치')) continue;
    const lat = Number(r.LAT ?? r.WGS84_LAT ?? r.lat);
    const lng = Number(r.LNG ?? r.WGS84_LOT ?? r.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const hoursText = String(r.CNTRL_TIME || r.hoursLabel || r.단속시간 || '');
    const is24h = Boolean(r.is24h) || /24시간|상시/.test(hoursText);
    const roadType = r.roadType === 'side' || /이면|길/.test(loc) ? 'side' : 'arterial';

    out.push({
      id: `cctv-${r.id || i}`,
      location: loc,
      roadType,
      is24h,
      hoursLabel: is24h ? '24시간 단속 (대치동 학원가 중점 구간)' : roadType === 'side' ? '08:00~22:00 (이면도로)' : '07:00~22:00 (간선도로)',
      radiusMeters: 100,
      lat,
      lng,
      sourceCode: 'OA-20494',
    });
  }
  return out;
}

export function normalizeRoadsideRows(rows, checkedDate = '2026-12-07') {
  const out = [];
  for (let i = 0; i < (rows || []).length; i += 1) {
    const r = rows[i] || {};
    const name = String(r.구간명 || r.name || '').trim();
    const seg = String(r.도로명 || r.소재지 || r.segment || '').trim();
    if (!`${name} ${seg}`.includes('대치')) continue;
    out.push({
      id: `rs-${r.id || i}`,
      name: name || seg,
      segment: seg,
      lat: Number(r.lat) || 37.4981,
      lng: Number(r.lng) || 127.0626,
      allowWindows: Array.isArray(r.allowWindows) ? r.allowWindows : [],
      allowText: String(r.허용시간 || r.allowText || '현장 표지판 확인'),
      caution: '횡단보도·소화전·교차로 모퉁이·버스정류장·어린이보호구역은 허용 시간에도 절대 주차 금지',
      sourceCode: 'data.go.kr 15037648',
      checkedDate,
    });
  }
  return out;
}

function readJsonArray(filePath) {
  if (!filePath) return [];
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (Array.isArray(raw)) return raw;
  if (raw?.GetParkInfo?.row) return raw.GetParkInfo.row;
  if (raw?.GetParkingInfo?.row) return raw.GetParkingInfo.row;
  if (Array.isArray(raw?.data)) return raw.data;
  if (Array.isArray(raw?.items)) return raw.items;
  return [];
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('import-parking-data.mjs')) {
  const args = process.argv.slice(2);
  const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : '';
  };
  const pubPath = getArg('--public');
  const cctvPath = getArg('--cctv');
  const roadPath = getArg('--roadside');
  const checkedDate = getArg('--checked-date') || new Date().toISOString().slice(0, 10);
  const outPath = getArg('--out') || path.resolve('src/data/parking-data.json');

  if (pubPath || cctvPath || roadPath) {
    const base = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    if (pubPath) base.publicLots = normalizePublicParkingRows(readJsonArray(pubPath), checkedDate);
    if (cctvPath) base.cctvs = normalizeCctvRows(readJsonArray(cctvPath));
    if (roadPath) base.roadsideZones = normalizeRoadsideRows(readJsonArray(roadPath), checkedDate);
    base.meta.checkedDate = checkedDate;
    base.meta.isSample = false;
    fs.writeFileSync(outPath, JSON.stringify(base, null, 2), 'utf8');
    console.log(`Updated ${outPath} (checkedDate=${checkedDate})`);
  }
}
