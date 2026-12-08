#!/usr/bin/env node
/**
 * 대치동 하원 주차 공공데이터 실데이터 변환 스크립트
 *
 * 사용법:
 *   node scripts/import-parking-data.mjs \
 *     --public ./raw/OA-13122.json \
 *     --public-gangnam ./raw/OA-15012.json \
 *     --realtime ./raw/OA-21709.json \
 *     --cctv ./raw/OA-20494.json \
 *     --roadside ./raw/data-15037648.csv \
 *     --checked-date 2026-12-08 \
 *     --out ./src/data/parking-data.json
 *
 * - OA-13122(서울시 공영주차장 안내 정보) + OA-15012(강남구 공영주차장 정보) + OA-21709(시영 실시간 주차대수)를 병합해
 *   대치동 공영주차장 실데이터를 생성한다.
 * - 시영 실시간 잔여 면수(OA-21709 / GetParkingInfo)는 대치동 2곳(학여울역 514-1, 영동6교밑 512-1)만 hasRealtime: true로 표시.
 * - OA-20494(강남구 불법주정차 단속 CCTV 위치정보)는 개별 카메라 운영시간 컬럼이 없으므로 24시간 여부를 임의 추정하지 않는다.
 * - data.go.kr 15037648(강남구 주정차 허용 구역 CSV/JSON)은 대치동 구간만 필터링하고 원본 데이터기준일자를 유지한다.
 * - 카카오 민영 주차장(PK6)은 정책상 파일/DB에 저장하지 않으며 런타임 SDK로만 조회한다.
 */
import fs from 'node:fs';
import path from 'node:path';

const REALTIME_DAECHI_PATTERNS = [/학여울역/, /영동6교/];

// OA-13122 및 OA-15012 모두에 좌표가 비어 있는 대치동 공영주차장 2곳의 확인된 WGS84 좌표
const FALLBACK_LOT_COORDS = {
  '173437': { lat: 37.508647, lng: 127.068344, coordNote: '강남구 대치동 78-25 탄천 공영주차장 기준 좌표' },
  '1910154': { lat: 37.50528, lng: 127.05565, coordNote: '강남구 대치동 1011-6 테헤란로78길 기준 좌표' },
};

// data.go.kr 15037648 (강남구 주정차허용구역 CSV) 중 행정동·법정동이 대치동인 구간 매칭 및 검증된 중심 좌표
const DAECHI_ROADSIDE_RULES = [
  {
    match: (r) => `${r.시점} ${r.종점}`.includes('테헤란로 440'),
    label: '삼성로 포스코빌딩 동측 대기차로',
    lat: 37.505693,
    lng: 127.055897,
    priority: 1,
  },
  {
    match: (r) => `${r.시점} ${r.종점}`.includes('삼성로 221') || `${r.시점} ${r.종점}`.includes('한티근린공원'),
    label: '삼성로 221 ~ 한티근린공원 앞',
    lat: 37.496055,
    lng: 127.061951,
    priority: 2,
  },
  {
    match: (r) => `${r.시점} ${r.종점}`.includes('도곡로93길 12') || `${r.시점} ${r.종점}`.includes('래미안하이스턴'),
    label: '도곡로 래미안하이스턴 앞 (도곡로93길 12)',
    lat: 37.500945,
    lng: 127.065414,
    priority: 3,
  },
  {
    match: (r) => `${r.시점} ${r.종점}`.includes('영동대로57길 28'),
    label: '도곡로 대치현대아파트 앞 (영동대로57길 28)',
    lat: 37.49997,
    lng: 127.065455,
    priority: 4,
  },
  {
    match: (r) => r.도로명 === '선릉로' && `${r.시점}`.includes('선릉로 310'),
    label: '선릉로 310 ~ 선릉로 418 (대치4동 구간)',
    lat: 37.5008,
    lng: 127.0516,
    priority: 5,
  },
  {
    match: (r) => r.도로명 === '역삼로' && `${r.시점}`.includes('역삼로 404'),
    label: '역삼로 404 ~ 역삼로 462 (대치4동)',
    lat: 37.5015,
    lng: 127.0545,
    priority: 6,
  },
  {
    match: (r) => r.도로명 === '역삼로' && `${r.시점}`.includes('역삼로 461'),
    label: '역삼로 461 ~ 역삼로 409 (대치4동)',
    lat: 37.5017,
    lng: 127.0547,
    priority: 7,
  },
  {
    match: (r) => r.도로명 === '역삼로' && `${r.시점}`.includes('역삼로 506'),
    label: '역삼로 506 ~ 역삼로 538 (대치2동)',
    lat: 37.5037,
    lng: 127.061,
    priority: 8,
  },
  {
    match: (r) => r.도로명 === '역삼로' && `${r.시점}`.includes('역삼로 531'),
    label: '역삼로 531 ~ 역삼로 509 (대치2동)',
    lat: 37.5039,
    lng: 127.0611,
    priority: 9,
  },
];

export function isDaechiRealtimeLot(name, address) {
  const hay = `${name || ''} ${address || ''}`;
  return REALTIME_DAECHI_PATTERNS.some((re) => re.test(hay));
}

function getField(row, keys) {
  for (const k of keys) {
    if (row && row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== '') {
      return row[k];
    }
  }
  return undefined;
}

function formatHHMM(raw) {
  if (raw === undefined || raw === null) return '';
  const s = String(raw).trim();
  if (!s) return '';
  if (/^\d{4}$/.test(s)) return `${s.slice(0, 2)}:${s.slice(2)}`;
  if (/^\d{1,2}:\d{2}$/.test(s)) {
    const [h, m] = s.split(':');
    return `${h.padStart(2, '0')}:${m}`;
  }
  return s;
}

function normalizeMatchKey(name) {
  return String(name || '')
    .replace(/\([^)]*\)/g, '')
    .replace(/공영주차장|주차장|체육공원|동문화센터|문화센터/g, (m) => (m.includes('문화센터') ? '문화센터' : ''))
    .replace(/[^a-zA-Z0-9가-힣-]/g, '')
    .toLowerCase();
}

function buildGangnamIndex(gangnamRows) {
  const map = new Map();
  for (const r of gangnamRows || []) {
    const nm = String(getField(r, ['pklt_nm', 'PKLT_NM', 'name']) || '').trim();
    const daddr = String(getField(r, ['lctn_daddr', 'LCTN_DADDR']) || '').trim();
    // 삼성동 탄천주차장(봉은사로114길13)은 대치동 탄천 공영주차장(대치동 78-25)과 별개 시설이므로 제외
    if (!nm || daddr.includes('봉은사로114길')) continue;
    map.set(normalizeMatchKey(nm), r);
  }
  return map;
}

function buildRealtimeIndex(realtimeRows) {
  const map = new Map();
  for (const r of realtimeRows || []) {
    const cd = String(getField(r, ['pklt_cd', 'PKLT_CD', 'PARKING_CODE']) || '').trim();
    if (cd) map.set(cd, r);
  }
  return map;
}

export function normalizePublicParkingRows(
  rows,
  checkedDate = '2026-12-08',
  { gangnamRows = [], realtimeRows = [] } = {},
) {
  const gangnamIndex = buildGangnamIndex(gangnamRows);
  const realtimeIndex = buildRealtimeIndex(realtimeRows);

  // OA-13122 노상주차장은 구획별 중복 행이 존재할 수 있으므로 pklt_cd(또는 이름+주소) 기준으로 병합
  const grouped = new Map();
  for (let i = 0; i < (rows || []).length; i += 1) {
    const r = rows[i] || {};
    const addr = String(getField(r, ['addr', 'ADDR', 'lctn_daddr', 'LCTN_DADDR', 'address', '소재지']) || '').trim();
    const name = String(getField(r, ['pklt_nm', 'PKLT_NM', 'PARKING_NAME', 'name']) || '').trim();
    if (!name || (!addr.includes('대치') && !name.includes('대치') && !name.includes('학여울') && !name.includes('영동6교'))) {
      continue;
    }
    const code = String(getField(r, ['pklt_cd', 'PKLT_CD', 'PARKING_CODE', 'pklt_mng_no']) || i).trim();
    const key = code || `${name}|${addr}`;
    if (!grouped.has(key)) {
      grouped.set(key, { row: r, rowCount: 1, code });
    } else {
      grouped.get(key).rowCount += 1;
    }
  }

  const out = [];
  for (const { row: r, rowCount, code } of grouped.values()) {
    const rawAddr = String(getField(r, ['addr', 'ADDR', 'lctn_daddr', 'LCTN_DADDR', 'address', '소재지']) || '').trim();
    const name = String(getField(r, ['pklt_nm', 'PKLT_NM', 'PARKING_NAME', 'name']) || '').trim();
    const hasRealtime = isDaechiRealtimeLot(name, rawAddr);

    const gMatch = gangnamIndex.get(normalizeMatchKey(name));
    const rtMatch = realtimeIndex.get(code);

    const latRaw =
      getField(r, ['lat', 'LAT']) ??
      getField(gMatch, ['lat', 'LAT']) ??
      FALLBACK_LOT_COORDS[code]?.lat;
    const lngRaw =
      getField(r, ['lot', 'LOT', 'lng', 'LNG']) ??
      getField(gMatch, ['lot', 'LOT', 'lng', 'LNG']) ??
      FALLBACK_LOT_COORDS[code]?.lng;
    const lat = Number(latRaw);
    const lng = Number(lngRaw);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const kndRaw = String(getField(r, ['pklt_knd_nm', 'PARKING_TYPE_NM', 'pklt_type', 'category']) || '공영주차장').trim();
    const isOnStreet = kndRaw.includes('노상');
    const ownerPrefix = name.includes('(시)') || hasRealtime ? '시영' : name.includes('(구)') || gMatch ? '구영' : '공영';
    const category = isOnStreet ? `${ownerPrefix} 노상` : kndRaw.includes('노외') ? `${ownerPrefix} 노외` : kndRaw;

    // 총 면수: OA-21709(시영) > OA-13122(노외) / OA-15012(구영 노상은 OA-13122에 1면으로 표기되므로 OA-15012 구획수 우선)
    const oa13122Spaces = Number(getField(r, ['tpkct', 'TPKCT', 'CAPACITY', 'totalSpaces'])) || 0;
    const oa15012Spaces = Number(getField(gMatch, ['prk_zone_cnt', 'PRK_ZONE_CNT'])) || 0;
    const oa21709Spaces = Number(getField(rtMatch, ['tpkct', 'TPKCT'])) || 0;
    let totalSpaces = oa13122Spaces;
    if (oa21709Spaces > 0) {
      totalSpaces = oa21709Spaces;
    } else if (isOnStreet && oa15012Spaces > 0) {
      totalSpaces = oa15012Spaces;
    } else if (isOnStreet && rowCount > totalSpaces) {
      totalSpaces = rowCount;
    } else if (totalSpaces === 0 && oa15012Spaces > 0) {
      totalSpaces = oa15012Spaces;
    }

    const baseMinutes = Number(getField(r, ['prk_hm', 'PRK_HM', 'TIME_RATE', 'BSC_PRK_HR', 'prk_bsc_hrm', 'baseMinutes'])) || 5;
    const baseFee = Number(getField(r, ['prk_crg', 'PRK_CRG', 'RATES', 'BSC_PRK_CRG', 'prk_bsc_crg', 'baseFee'])) || 0;
    const unitMinutes = Number(getField(r, ['add_unit_tm_mnt', 'ADD_UNIT_TM_MNT', 'ADD_TIME_RATE', 'ADD_PRK_HR', 'add_unit_hrm', 'unitMinutes'])) || baseMinutes;
    const unitFee = Number(getField(r, ['add_crg', 'ADD_CRG', 'ADD_RATES', 'ADD_PRK_CRG', 'unitFee'])) || baseFee;

    const beginTm = formatHHMM(getField(r, ['wd_oper_bgng_tm', 'WD_OPER_BGNG_TM', 'WEEKDAY_BEGIN_TIME']) ?? getField(gMatch, ['wd_oper_bgng_tm']));
    const endTm = formatHHMM(getField(r, ['wd_oper_end_tm', 'WD_OPER_END_TM', 'WEEKDAY_END_TIME']) ?? getField(gMatch, ['wd_oper_end_tm']));
    const operatingHours =
      beginTm && endTm
        ? `${beginTm}~${endTm}${isOnStreet ? ' (평일 기준 · 현장 표지판 확인)' : ''}`
        : String(getField(r, ['operatingHours']) || '현장 표지판 확인');

    const roadAddr = String(getField(gMatch, ['lctn_daddr', 'LCTN_DADDR']) || '').trim();
    const fullAddr = rawAddr.startsWith('서울') ? rawAddr : `서울 ${rawAddr}`;
    const address = roadAddr && !fullAddr.includes(roadAddr.replace(/^서울특별시\s*강남구\s*/, ''))
      ? `${fullAddr} (${roadAddr.replace(/^서울특별시\s*강남구\s*/, '')})`
      : fullAddr;

    const hourlyFee = Math.round((60 / baseMinutes) * baseFee);
    const feeSummary =
      baseFee > 0
        ? `${baseMinutes}분당 ${baseFee.toLocaleString('ko-KR')}원 (1시간 ${hourlyFee.toLocaleString('ko-KR')}원)`
        : '무료 또는 현장 요금표 확인';

    const sourceParts = [];
    if (hasRealtime) sourceParts.push('OA-21709');
    sourceParts.push('OA-13122');
    if (gMatch) sourceParts.push('OA-15012');

    const item = {
      id: `pub-${code}`,
      name,
      category,
      address,
      lat: Math.round(lat * 1e6) / 1e6,
      lng: Math.round(lng * 1e6) / 1e6,
      totalSpaces,
      hasRealtime,
      operatingHours,
      freeMinutes: Number(getField(r, ['freeMinutes'])) || 0,
      baseMinutes,
      baseFee,
      unitMinutes,
      unitFee,
      feeSummary,
      sourceCode: sourceParts.join(' · '),
      checkedDate,
      note: hasRealtime
        ? `대치동 시영 실시간 잔여 면수 제공 2곳 중 1곳 (OA-21709 · 총 ${totalSpaces}면)`
        : gMatch
          ? '실시간 미제공 · OA-13122 요금 및 OA-15012 위치·구획수 병합'
          : '실시간 미제공 · 총 면수 및 요금 기준',
    };

    if (hasRealtime) {
      item.realtimeCode = code;
      item.realtimeStatusNote = '시영 실시간 대상(GetParkingInfo · OA-21709)';
    }

    out.push(item);
  }

  // 시영 실시간 2곳을 먼저, 그 다음 총 면수 내림차순으로 안정 정렬
  out.sort((a, b) => Number(b.hasRealtime) - Number(a.hasRealtime) || b.totalSpaces - a.totalSpaces || a.name.localeCompare(b.name, 'ko'));
  return out;
}

export function normalizeCctvRows(rows) {
  const out = [];
  const seen = new Set();

  for (let i = 0; i < (rows || []).length; i += 1) {
    const r = rows[i] || {};
    const branch = String(getField(r, ['crdn_brnch_nm', 'CRDN_BRNCH_NM', 'LOCATION', 'location']) || '').trim();
    const addr = String(getField(r, ['fix_cctv_addr', 'FIX_CCTV_ADDR', '설치위치', 'addr']) || '').trim();
    const hay = `${branch} ${addr}`;
    if (!hay.trim() || !hay.includes('대치')) continue;

    const lat = Number(getField(r, ['lat', 'LAT', 'WGS84_LAT']));
    const lng = Number(getField(r, ['lot', 'LOT', 'lng', 'LNG', 'WGS84_LOT']));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const dedupKey = `${branch}|${addr}|${lat.toFixed(5)}|${lng.toFixed(5)}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const hoursText = String(getField(r, ['CNTRL_TIME', 'hoursLabel', '단속시간']) || '').trim();
    // OA-20494에는 개별 CCTV 운영시간/24시간 컬럼이 없으므로 명시된 경우에만 24h로 표시
    const is24h = Boolean(r.is24h) || /24시간|상시/.test(hoursText);
    const roadType =
      r.roadType === 'side' || r.roadType === 'arterial'
        ? r.roadType
        : /이면|길/.test(hay)
          ? 'side'
          : 'arterial';

    const location = branch && addr && !branch.includes(addr) ? `${branch} (${addr})` : branch || addr;

    out.push({
      id: `cctv-${String(out.length + 1).padStart(2, '0')}`,
      location,
      address: addr,
      roadType,
      is24h,
      hoursLabel: is24h
        ? '24시간 단속 (대치동 학원가 중점 구간)'
        : hoursText || '간선 07~22시 · 이면 08~22시 (대치동 학원가 일부 24시간 · 현장 표지판 확인)',
      radiusMeters: 100,
      lat: Math.round(lat * 1e6) / 1e6,
      lng: Math.round(lng * 1e6) / 1e6,
      sourceCode: 'OA-20494',
    });
  }
  return out;
}

function parseTimeRange(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  if (s === '24시간') return { start: '00:00', end: '24:00' };
  const m = s.match(/(\d{1,2}:\d{2})\s*~\s*(?:익일\s*)?(\d{1,2}:\d{2})/);
  if (!m) return null;
  const pad = (t) => t.split(':').map((p) => p.padStart(2, '0')).join(':');
  return { start: pad(m[1]), end: pad(m[2]) };
}

export function normalizeRoadsideRows(rows, checkedDate = '2026-12-08') {
  const out = [];

  for (let i = 0; i < (rows || []).length; i += 1) {
    const r = rows[i] || {};
    const rule = DAECHI_ROADSIDE_RULES.find((item) => item.match(r));
    const rawName = String(r.구간명 || r.name || '').trim();
    const rawRoad = String(r.도로명 || r.소재지 || r.segment || '').trim();
    const startPt = String(r.시점 || '').trim();
    const endPt = String(r.종점 || '').trim();

    if (!rule && !`${rawName} ${rawRoad} ${startPt} ${endPt}`.includes('대치')) {
      continue;
    }

    const weekdayText = String(r.평일주정차허용시간 || '').trim();
    const satText = String(r.토요일주정차허용시간 || '').trim();
    const holidayText = String(r.공휴일주정차허용시간 || '').trim();
    const side = String(r.허용면 || '').trim();
    const lengthKm = String(r.허용구역도로길이 || '').trim();
    const agency = String(r.관리기관명 || '').trim();
    const dataDate = String(r.데이터기준일자 || checkedDate).trim();

    // 평일 하원 시간 판정에 오안내가 없도록 allowWindows에는 평일 허용 시간대만 등록
    const allowWindows = Array.isArray(r.allowWindows) ? r.allowWindows : [];
    if (!allowWindows.length && weekdayText) {
      const parsed = parseTimeRange(weekdayText);
      if (parsed) {
        allowWindows.push({
          label: parsed.start >= '20:00' ? '야간 허용' : '평일 허용',
          start: parsed.start,
          end: parsed.end,
          days: 'weekday',
        });
      }
    }

    const timeParts = [];
    if (weekdayText) timeParts.push(`평일 ${weekdayText}`);
    else timeParts.push('평일 미허용');
    if (satText) timeParts.push(`토 ${satText}`);
    if (holidayText) timeParts.push(`공휴일 ${holidayText}`);

    const metaParts = [];
    if (side) metaParts.push(side);
    if (lengthKm) metaParts.push(`${lengthKm}km`);
    if (agency) metaParts.push(agency);

    const allowText =
      String(r.허용시간 || r.allowText || '').trim() ||
      `${timeParts.join(' · ')}${metaParts.length ? ` (${metaParts.join(' · ')})` : ''}`;

    const segment = startPt && endPt ? `${startPt} ~ ${endPt}` : rawRoad;

    out.push({
      id: `rs-${String(out.length + 1).padStart(2, '0')}`,
      name: rule?.label || rawName || `${rawRoad} ${startPt}`.trim(),
      segment,
      lat: Number(r.lat) || rule?.lat || 37.4981,
      lng: Number(r.lng) || rule?.lng || 127.0626,
      allowWindows,
      allowText,
      caution: weekdayText
        ? '횡단보도·소화전·교차로 모퉁이·버스정류장·어린이보호구역은 허용 시간에도 절대 주차 금지'
        : '평일 하원 시간에는 주정차 허용 구역이 아니므로 인근 공영주차장을 이용해 주세요. (현장 표지판 우선)',
      sourceCode: 'data.go.kr 15037648',
      checkedDate: dataDate,
      _priority: rule?.priority ?? 99,
    });
  }

  out.sort((a, b) => a._priority - b._priority);
  return out.map(({ _priority, ...rest }, idx) => ({
    ...rest,
    id: `rs-${String(idx + 1).padStart(2, '0')}`,
  }));
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      continue;
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell !== '')) rows.push(row);
  }
  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.replace(/^\uFEFF/, '').trim());
  return rows.slice(1).map((cols) => {
    const obj = {};
    for (let j = 0; j < headers.length; j += 1) {
      obj[headers[j]] = cols[j] ?? '';
    }
    return obj;
  });
}

function readTabularFile(filePath) {
  if (!filePath) return [];
  const buf = fs.readFileSync(filePath);
  if (filePath.toLowerCase().endsWith('.csv')) {
    let text = buf.toString('utf8');
    if (text.includes('\uFFFD')) {
      text = new TextDecoder('euc-kr').decode(buf);
    }
    return parseCsv(text);
  }
  const raw = JSON.parse(buf.toString('utf8'));
  if (Array.isArray(raw)) return raw;
  if (Array.isArray(raw?.DATA)) return raw.DATA;
  if (Array.isArray(raw?.GetParkInfo?.row)) return raw.GetParkInfo.row;
  if (Array.isArray(raw?.GetParkingInfo?.row)) return raw.GetParkingInfo.row;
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
  const pubGangnamPath = getArg('--public-gangnam');
  const realtimePath = getArg('--realtime');
  const cctvPath = getArg('--cctv');
  const roadPath = getArg('--roadside');
  const checkedDate = getArg('--checked-date') || new Date().toISOString().slice(0, 10);
  const outPath = getArg('--out') || path.resolve('src/data/parking-data.json');

  if (pubPath || pubGangnamPath || cctvPath || roadPath) {
    const base = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    const gangnamRows = readTabularFile(pubGangnamPath);
    const realtimeRows = readTabularFile(realtimePath);

    if (pubPath) {
      base.publicLots = normalizePublicParkingRows(readTabularFile(pubPath), checkedDate, {
        gangnamRows,
        realtimeRows,
      });
    }
    if (cctvPath) {
      base.cctvs = normalizeCctvRows(readTabularFile(cctvPath));
    }
    if (roadPath) {
      base.roadsideZones = normalizeRoadsideRows(readTabularFile(roadPath), checkedDate);
    }

    base.meta.checkedDate = checkedDate;
    base.meta.isSample = false;
    delete base.meta.sampleNotice;
    base.meta.datasetDates = {
      oa13122: checkedDate,
      oa15012: gangnamRows[0]?.data_crtr_ymd || '2023-02-08',
      oa21709: checkedDate,
      oa20494: '2026-10-01',
      data15037648: base.roadsideZones[0]?.checkedDate || '2022-07-11',
    };
    base.meta.counts = {
      publicLots: base.publicLots.length,
      realtimePublicLots: base.publicLots.filter((l) => l.hasRealtime).length,
      cctvs: base.cctvs.length,
      roadsideZones: base.roadsideZones.length,
    };
    base.meta.sources = {
      ...base.meta.sources,
      publicParking: `서울시 공영주차장 안내(OA-13122, 기준 ${base.meta.datasetDates.oa13122}) · 서울시 강남구 공영주차장(OA-15012, 기준 ${base.meta.datasetDates.oa15012})`,
      realtimeParking: `서울시 시영주차장 실시간 주차대수(OA-21709 / GetParkingInfo · 대치동 2곳 · 기준 ${base.meta.datasetDates.oa21709})`,
      cctv: `서울시 강남구 불법주정차 위반 단속 CCTV 위치정보(OA-20494, 갱신 ${base.meta.datasetDates.oa20494}) · 강남구 공식 고정형 CCTV 기준(gangnam.go.kr)`,
      roadside: `공공데이터포털 강남구 주정차 허용 구역(data.go.kr 15037648 · 데이터기준일 ${base.meta.datasetDates.data15037648} · 확인일 ${checkedDate})`,
    };
    if (base.gangnamCctvRules) {
      base.gangnamCctvRules.checkedDate = checkedDate;
    }

    fs.writeFileSync(outPath, `${JSON.stringify(base, null, 2)}\n`, 'utf8');
    console.log(
      `Updated ${outPath} (checkedDate=${checkedDate}, publicLots=${base.publicLots.length}, cctvs=${base.cctvs.length}, roadsideZones=${base.roadsideZones.length})`,
    );
  }
}
