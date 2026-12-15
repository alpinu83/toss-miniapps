// 대치동 하원 주차 순수 계산 모듈:
// - 거리/도보 시간 계산
// - 주차장별 짧은 주차 요금 (10분/15분/30분/60분)
// - 공영주차장(공공데이터) vs 카카오 PK6 민영주차장 중복 제거 (공공데이터 우선)
// - 하원 시간 기준 CCTV 단속 여부 & 길가 허용 시간 판정

export function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export function formatDistance(meters) {
  const m = Number(meters);
  if (!Number.isFinite(m) || m < 0) return '-';
  if (m < 1000) return `${Math.round(m)}m`;
  return `${(m / 1000).toFixed(1)}km`;
}

export function walkingMinutes(meters) {
  const m = Number(meters);
  if (!Number.isFinite(m) || m <= 0) return 1;
  return Math.max(1, Math.round(m / 67)); // 도보 약 4km/h (67m/min)
}

export function formatWon(won) {
  const n = Number(won);
  if (!Number.isFinite(n) || n < 0) return '-';
  if (n === 0) return '무료';
  return `${Math.round(n).toLocaleString('ko-KR')}원`;
}

/**
 * 주차장별 짧은 주차 예상 요금 계산 (10분 · 15분 · 30분 · 60분).
 */
export function calculateStayFee(lot, minutes) {
  if (!lot || !Number.isFinite(minutes) || minutes <= 0) return null;
  const free = Number(lot.freeMinutes) || 0;
  if (minutes <= free) return 0;

  const baseMin = Number(lot.baseMinutes);
  const baseFee = Number(lot.baseFee);
  const unitMin = Number(lot.unitMinutes);
  const unitFee = Number(lot.unitFee);
  if (!Number.isFinite(baseMin) || baseMin <= 0 || !Number.isFinite(baseFee) || baseFee < 0) {
    return null;
  }

  if (minutes <= baseMin) return Math.round(baseFee);
  if (!Number.isFinite(unitMin) || unitMin <= 0 || !Number.isFinite(unitFee) || unitFee < 0) {
    return Math.round(baseFee);
  }
  const extraMin = minutes - baseMin;
  const extraUnits = Math.ceil(extraMin / unitMin);
  return Math.round(baseFee + extraUnits * unitFee);
}

export function estimateShortStayFees(lot) {
  return [10, 15, 30, 60].map((minutes) => ({
    minutes,
    label: minutes === 60 ? '1시간' : `${minutes}분`,
    fee: calculateStayFee(lot, minutes),
  }));
}

/**
 * 리스트 카드·상세용 공영주차장 짧은 요금 한 줄 요약.
 * 예: "기본 5분 370원 · 1시간 4,440원"
 */
export function formatLotFeeOneLine(lot) {
  if (!lot) return '';
  const baseMin = Number(lot.baseMinutes);
  const baseFee = Number(lot.baseFee);
  const hourFee = calculateStayFee(lot, 60);
  if (Number.isFinite(baseMin) && baseMin > 0 && Number.isFinite(baseFee) && baseFee >= 0 && hourFee !== null) {
    if (baseFee === 0 && hourFee === 0) return '무료';
    return `기본 ${Math.round(baseMin)}분 ${formatWon(baseFee)} · 1시간 ${formatWon(hourFee)}`;
  }
  return String(lot.feeSummary || '').trim();
}

/**
 * 무료 회차·무료 주차 시간이 0보다 클 때만 강조 배지 문구를 반환한다.
 * 예: freeMinutes=10 -> "10분 무료", freeMinutes=0 -> ""
 */
export function getFreeMinutesBadgeText(lot) {
  const free = Number(lot?.freeMinutes);
  if (!Number.isFinite(free) || free <= 0) return '';
  return `${Math.round(free)}분 무료`;
}

/**
 * 공공데이터 원자료의 축약 구분("구영 노상", "시영 노외" 등)을
 * 필터 표기와 맞춘 전체 명칭("구청 공영 노상", "서울시 공영 노외" 등)으로 변환한다.
 */
export function formatPublicLotCategory(category) {
  const raw = String(category || '').trim();
  if (!raw) return '공영주차장';
  if (raw.startsWith('구영')) return raw.replace(/^구영/, '구청 공영');
  if (raw.startsWith('시영')) return raw.replace(/^시영/, '서울시 공영');
  return raw;
}

/**
 * 공공데이터 등 출처로 확인된 주차 방식(자주식/기계식)만 반환한다.
 * 출처 필드가 없으면 임의 추정하지 않고 미확인으로 반환한다.
 */
export function getParkingMethodInfo(lot) {
  const raw = String(lot?.parkingMethod || '').trim().toLowerCase();
  if (raw === 'self' || raw === '자주식') {
    return { code: 'self', label: '자주식', verified: true };
  }
  if (raw === 'mechanical' || raw === '기계식') {
    return { code: 'mechanical', label: '기계식', verified: true };
  }
  if (raw === 'mixed' || raw === '혼용' || raw === '자주식·기계식') {
    return { code: 'mixed', label: '자주식·기계식', verified: true };
  }
  return { code: 'unknown', label: '주차 방식 미확인', verified: false };
}

/**
 * 공영주차장(공공데이터)과 카카오 PK6 결과 중복 판정용 이름 정규화.
 */
export function normalizeLotName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/서울시|강남구|시영|구영|노외|노상|공영|민영|주차장/g, '')
    .replace(/[^a-z0-9가-힣]/g, '');
}

/**
 * 카카오 PK6 민영 주차장 결과가 기존 공영주차장(공공데이터)과 겹치는지 검사.
 * 겹치면 공공데이터 쪽(요금·총 면수·실시간 대상 정보 보유)을 우선 보여 준다.
 */
export function isDuplicateWithPublic(kakaoPlace, publicLots) {
  const kName = normalizeLotName(kakaoPlace?.name);
  const kAddr = String(kakaoPlace?.address || kakaoPlace?.roadAddress || '').replace(/\s+/g, '');
  const kLat = Number(kakaoPlace?.lat);
  const kLng = Number(kakaoPlace?.lng);

  for (const pub of publicLots || []) {
    const pName = normalizeLotName(pub.name);
    const dist =
      Number.isFinite(kLat) && Number.isFinite(kLng) && Number.isFinite(pub.lat) && Number.isFinite(pub.lng)
        ? haversineMeters(kLat, kLng, pub.lat, pub.lng)
        : Infinity;

    // 1) 정규화 이름 일치 + 반경 250m 이내
    if (kName && pName && (kName === pName || (kName.length >= 3 && pName.includes(kName)) || (pName.length >= 3 && kName.includes(pName))) && dist <= 250) {
      return true;
    }

    // 2) 매우 근접(70m 이내)하고 카카오 이름에 '공영'이 포함되거나 지번 일치
    if (dist <= 70) {
      if (String(kakaoPlace?.name || '').includes('공영')) return true;
      const lotNumMatch = String(pub.address || '').match(/(?:대치동|역삼동|도곡동|삼성동)\s*\d+(?:-\d+)?/);
      if (lotNumMatch && kAddr.includes(lotNumMatch[0].replace(/\s+/g, ''))) {
        return true;
      }
    }
  }
  return false;
}

/**
 * 민영 주차장 주소 중복 판정용 주소 정규화.
 * - "서울특별시/서울시/서울", "지하", 괄호·공백을 정리해 같은 건물/지번의 중복 등록을 판정한다.
 *   예: "서울 강남구 남부순환로 지하 3104" === "서울 강남구 남부순환로 3104"
 *   예: "서울 강남구 영동대로 217" === "서울 강남구 영동대로 217"
 */
export function normalizeParkingAddress(addr) {
  return String(addr || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/서울특별시|서울시|서울/g, '')
    .replace(/지하/g, '')
    .replace(/[^a-z0-9가-힣-]/g, '');
}

/**
 * 민영(카카오 PK6) 주차장끼리 같은 주소·같은 건물 중복 항목을 하나로 합친다.
 * 즐겨찾기된 항목을 최우선으로, 그다음 기준 위치에 더 가까운 항목을 유지한다.
 */
export function deduplicateKakaoPlaces(kakaoPlaces, origin, favoriteKakaoIds = []) {
  const favSet = new Set(favoriteKakaoIds || []);
  const enriched = (kakaoPlaces || []).map((k, idx) => {
    const lat = Number(k.lat);
    const lng = Number(k.lng);
    const distance =
      origin && Number.isFinite(lat) && Number.isFinite(lng)
        ? haversineMeters(origin.lat, origin.lng, lat, lng)
        : Number(k.distance) || 0;
    const roadKey = normalizeParkingAddress(k.roadAddress);
    const lotKey = normalizeParkingAddress(k.address);
    const nameKey = normalizeLotName(k.name);
    return {
      raw: k,
      idx,
      lat,
      lng,
      distance,
      placeId: String(k.placeId || ''),
      isFav: favSet.has(String(k.placeId || '')),
      roadKey: /\d/.test(roadKey) ? roadKey : '',
      lotKey: /\d/.test(lotKey) ? lotKey : '',
      nameKey,
    };
  });

  // 즐겨찾기 우선 → 거리순 → 원래 순서로 정렬해 대표 항목이 먼저 선택되도록 함
  enriched.sort(
    (a, b) => Number(b.isFav) - Number(a.isFav) || a.distance - b.distance || a.idx - b.idx,
  );

  const kept = [];
  for (const cand of enriched) {
    const isDup = kept.some((prev) => {
      if (cand.placeId && prev.placeId && cand.placeId === prev.placeId) return true;
      const dist =
        Number.isFinite(cand.lat) &&
        Number.isFinite(cand.lng) &&
        Number.isFinite(prev.lat) &&
        Number.isFinite(prev.lng)
          ? haversineMeters(cand.lat, cand.lng, prev.lat, prev.lng)
          : Infinity;

      // 1) 도로명 주소가 같고 근접(150m 이내 또는 좌표 없음)
      if (cand.roadKey && prev.roadKey && cand.roadKey === prev.roadKey && (dist <= 150 || !Number.isFinite(dist))) {
        return true;
      }
      // 2) 지번 주소가 같고 근접(100m 이내)
      if (cand.lotKey && prev.lotKey && cand.lotKey === prev.lotKey && dist <= 100) {
        return true;
      }
      // 3) 정규화 이름이 같고 매우 근접(80m 이내)
      if (cand.nameKey && cand.nameKey.length >= 3 && cand.nameKey === prev.nameKey && dist <= 80) {
        return true;
      }
      return false;
    });
    if (!isDup) kept.push(cand);
  }

  return kept.map((item) => item.raw);
}

/**
 * 공영주차장(공공데이터) + 카카오 PK6 민영주차장 병합 (중복 시 공영 우선 · 민영 같은 주소 중복 정리, 거리순 정렬).
 */
export function mergeParkingResults(publicLots, kakaoPlaces, origin, { query = '', filter = 'all', favoritePublicIds = [], favoriteKakaoIds = [] } = {}) {
  const favPubSet = new Set(favoritePublicIds || []);
  const favKakaoSet = new Set(favoriteKakaoIds || []);

  const normalizedPublic = (publicLots || []).map((lot) => {
    const distance = origin ? haversineMeters(origin.lat, origin.lng, lot.lat, lot.lng) : 0;
    return {
      ...lot,
      kind: 'public',
      displayCategory: formatPublicLotCategory(lot.category),
      distance,
      walkMin: walkingMinutes(distance),
      shortFees: estimateShortStayFees(lot),
      feeOneLine: formatLotFeeOneLine(lot),
      freeMinutesBadge: getFreeMinutesBadgeText(lot),
      parkingMethodInfo: getParkingMethodInfo(lot),
      isFavorite: favPubSet.has(lot.id),
      // 실시간 잔여 면수는 실제 연동 숫자가 있을 때만 표시 (현재 앱은 총 면수·요금만 제공)
      realtimeAvailable: lot.hasRealtime ? lot.realtimeSampleAvailable ?? null : null,
    };
  });

  const nonPublicKakao = (kakaoPlaces || []).filter((k) => !isDuplicateWithPublic(k, publicLots));
  const dedupedKakao = deduplicateKakaoPlaces(nonPublicKakao, origin, favoriteKakaoIds).map((k) => {
    const distance =
      origin && Number.isFinite(k.lat) && Number.isFinite(k.lng)
        ? haversineMeters(origin.lat, origin.lng, k.lat, k.lng)
        : Number(k.distance) || 0;
    return {
      id: `kakao:${k.placeId}`,
      placeId: String(k.placeId),
      placeUrl: String(k.placeUrl || ''),
      name: String(k.name || ''),
      category: '민영',
      address: String(k.roadAddress || k.address || ''),
      phone: String(k.phone || ''),
      lat: Number(k.lat),
      lng: Number(k.lng),
      kind: 'kakao',
      hasRealtime: false,
      totalSpaces: null,
      shortFees: [],
      feeOneLine: '',
      freeMinutesBadge: '',
      parkingMethodInfo: getParkingMethodInfo(k),
      distance,
      walkMin: walkingMinutes(distance),
      isFavorite: favKakaoSet.has(String(k.placeId)),
      sourceCode: '카카오맵 오픈 API (PK6)',
    };
  });

  let merged = [...normalizedPublic, ...dedupedKakao];

  const q = String(query || '').trim().toLowerCase();
  if (q) {
    merged = merged.filter((item) => {
      const hay = `${item.name} ${item.address} ${item.category} ${item.displayCategory || ''} ${item.note || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }

  if (filter === 'realtime') {
    merged = merged.filter((item) => item.kind === 'public' && item.hasRealtime);
  } else if (filter === 'public') {
    merged = merged.filter((item) => item.kind === 'public');
  } else if (filter === 'favorite') {
    merged = merged.filter((item) => item.isFavorite);
  }

  merged.sort((a, b) => a.distance - b.distance);
  return merged;
}

export function parseHHMM(timeStr) {
  const m = String(timeStr || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

/**
 * 지정한 Date(기본값: 현재 시각)를 한국 표준시(KST, UTC+9) 기준 "HH:MM"으로 반환한다.
 */
export function getCurrentKstHHMM(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '00:00';
  const kst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
  const h = String(kst.getUTCHours()).padStart(2, '0');
  const m = String(kst.getUTCMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

/**
 * 24시간제 하원 시간 직접 입력값("23:30", "2330", "9:05" 등)을 "HH:MM"으로 정규화한다.
 * 유효하지 않으면 null을 반환한다.
 */
export function normalizePickupTimeInput(raw) {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return null;
  let h;
  let min;
  const colonMatch = cleaned.match(/^(\d{1,2})\s*[:：]\s*(\d{1,2})$/);
  if (colonMatch) {
    h = Number(colonMatch[1]);
    min = Number(colonMatch[2]);
  } else {
    const digitsMatch = cleaned.match(/^(\d{3,4})$/);
    if (!digitsMatch) return null;
    const d = digitsMatch[1].padStart(4, '0');
    h = Number(d.slice(0, 2));
    min = Number(d.slice(2, 4));
  }
  if (!Number.isInteger(h) || !Number.isInteger(min) || h < 0 || h > 23 || min < 0 || min > 59) {
    return null;
  }
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/**
 * 등록된 하원 시간(예: '21:50') 기준 CCTV 단속 상태 판정.
 */
export function evaluateCctvStatus(cctv, timeHHMM) {
  if (cctv.is24h) {
    return {
      active: true,
      severity: 'critical',
      label: '24시간 상시 단속',
      detail: '대치동 학원가 24시간 단속 구간 · 5분 이상 정차 시 탑승해도 단속',
    };
  }
  const mins = parseHHMM(timeHHMM);
  const start = cctv.roadType === 'side' ? 8 * 60 : 7 * 60;
  const end = 22 * 60;
  if (mins === null) {
    return {
      active: true,
      severity: 'warn',
      label: cctv.roadType === 'side' ? '이면 08~22시 단속' : '간선 07~22시 단속',
      detail: '5분 이상 정차 시 운전자 탑승해도 단속',
    };
  }
  if (mins >= start && mins < end) {
    return {
      active: true,
      severity: 'warn',
      label: `${timeHHMM} 단속 중`,
      detail: `${cctv.roadType === 'side' ? '이면 08~22시' : '간선 07~22시'} 운영 · 5분 이상 탑승해도 단속`,
    };
  }
  return {
    active: false,
    severity: 'off',
    label: `${timeHHMM} 고정형 운영 외`,
    detail: '고정형 일반 운영 외 시간대이나, 주민신고 즉시단속 구역은 24시간 단속돼요.',
  };
}

/**
 * 길가 주정차 허용 시간대(data.go.kr 15037648)가 현재 설정한 하원 시간에 해당하는지 판정.
 */
export function evaluateRoadsideZone(zone, timeHHMM) {
  const mins = parseHHMM(timeHHMM);
  if (mins === null || !Array.isArray(zone.allowWindows)) {
    return { allowedNow: false, matchedLabel: '' };
  }
  for (const w of zone.allowWindows) {
    const s = parseHHMM(w.start);
    const e = parseHHMM(w.end);
    if (s === null || e === null) continue;
    const inWindow = s <= e ? mins >= s && mins < e : mins >= s || mins < e;
    if (inWindow) {
      return { allowedNow: true, matchedLabel: w.label };
    }
  }
  return { allowedNow: false, matchedLabel: '' };
}

// ---------- 12/12 보완: 하원 시각 기준 요금 표시 ----------

/** 한국 시간 기준 요일(0=일 ~ 6=토). */
export function getKstDay(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return new Date(d.getTime() + 9 * 60 * 60 * 1000).getUTCDay();
}

function parseHoursRange(text) {
  const m = String(text || '').match(/(\d{1,2}):(\d{2})\s*~\s*(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return { start: Number(m[1]) * 60 + Number(m[2]), end: Number(m[3]) * 60 + Number(m[4]) };
}

function parseWindowEndHHMM(timeStr) {
  if (String(timeStr || '').trim() === '24:00') return 24 * 60;
  return parseHHMM(timeStr);
}

// 강남구 구영 공영노외 야간 50% 감면(20:00~08:00, 2026-07-16 시행). 1~3급지(5분당 200~400원)만, 4급지(5분당 100원)·시영·민영·노상은 대상 아님.
// 근거: 강남구 보도자료 https://www.gangnam.go.kr/board/B_000031/1075204/view.do?mid=ID01_0313 (2026-07-15),
//       강남구도시관리공단 요금표 https://park.gncity.or.kr/user/html/parkingFee.html , 공지 boardId=9740 (대상 23개소)
export const GANGNAM_NIGHT_DISCOUNT = Object.freeze({ start: 20 * 60, end: 8 * 60, rate: 0.5, since: '2026-07-16' });

/**
 * 하원 시각(HH:MM) 기준 공영주차장 요금 상태.
 * - 무료 시간대(freeWindows, 예: 대치2동문화센터 일요일 12~24시 무료) 우선 적용 → 0원
 * - 노상 공영: 주말·공휴일 무료(weekendFree=true)는 주말 0원, 그 밖은 평일 운영시간 밖 0원 / 주말 표지판 확인
 * - 구영 노외: 명시 야간 요금(nightFee, nightStart, nightEnd) 우선 적용, 미지정 시 1~3급지 20:00~08:00 50% 감면
 * 반환: { kind: 'free-offhours' | 'night-discount' | 'weekend-check' | null, label, hourFee }
 */
export function getLotTimeFeeStatus(lot, timeHHMM, kstDay = getKstDay()) {
  const none = { kind: null, label: '', hourFee: null };
  if (!lot || lot.kind === 'kakao') return none;
  const mins = parseHHMM(timeHHMM);
  if (mins === null) return none;
  const category = String(lot.category || '');
  const isWeekend = kstDay === 0 || kstDay === 6;

  // 1) 요일·시간대 지정 무료(예: 대치2동문화센터 일요일 12:00~24:00 무료)는 야간 감면보다 우선
  if (Array.isArray(lot.freeWindows)) {
    for (const w of lot.freeWindows) {
      if (Array.isArray(w.days) && !w.days.includes(kstDay)) continue;
      const ws = parseHHMM(w.start);
      const we = parseWindowEndHHMM(w.end);
      if (ws === null || we === null) continue;
      const inFree = ws <= we ? mins >= ws && mins < we : mins >= ws || mins < we;
      if (inFree) {
        const freeLabel = String(w.label || '무료 운영시간').trim();
        return {
          kind: 'free-offhours',
          label: `${freeLabel} · 0원`,
          hourFee: 0,
          caption: `${freeLabel} 0원`,
          detailNote: `강남구도시관리공단 안내 기준 ${freeLabel} 시간대예요. 현장 표지판을 함께 확인해 주세요.`,
        };
      }
    }
  }

  if (category.includes('노상')) {
    const range = parseHoursRange(lot.operatingHours);
    if (!range || range.start >= range.end) return none;
    if (isWeekend) {
      if (lot.weekendFree === true) {
        const freeLabel = String(lot.weekendFreeLabel || '토·공휴일 무료').trim();
        return {
          kind: 'free-offhours',
          label: `${freeLabel} · 0원`,
          hourFee: 0,
          caption: `${freeLabel} 0원`,
          detailNote: `강남구도시관리공단 안내 기준 ${freeLabel} 주차장이에요. 현장 표지판을 함께 확인해 주세요.`,
        };
      }
      return { kind: 'weekend-check', label: '주말 요금은 현장 표지판 확인', hourFee: null };
    }
    if (mins < range.start || mins >= range.end) {
      return { kind: 'free-offhours', label: `${timeHHMM} 운영시간 밖 · 0원`, hourFee: 0 };
    }
    return none;
  }

  // 2) 주차장 데이터에 명시된 야간 구간 요금(nightFee, nightStart, nightEnd) 우선 적용
  const explicitNightFee = Number(lot.nightFee);
  if (Number.isFinite(explicitNightFee) && explicitNightFee >= 0 && lot.nightStart && lot.nightEnd) {
    const ns = parseHHMM(lot.nightStart);
    const ne = parseWindowEndHHMM(lot.nightEnd);
    if (ns !== null && ne !== null) {
      const inNight = ns < ne ? mins >= ns && mins < ne : mins >= ns || mins < ne;
      if (!inNight) return none;
      const hourFee = calculateStayFee({ ...lot, baseFee: explicitNightFee, unitFee: explicitNightFee }, 60);
      const baseFull = calculateStayFee(lot, 60);
      if (hourFee === null) return none;
      const feeRatio = baseFull && baseFull > 0 ? hourFee / baseFull : 1 - GANGNAM_NIGHT_DISCOUNT.rate;
      const rangeText = `${String(lot.nightStart).slice(0, 2)}~${String(lot.nightEnd).slice(0, 2)}시`;
      const unitMinutes = Math.round(Number(lot.baseMinutes) || Number(lot.unitMinutes) || 5);
      return {
        kind: 'night-discount',
        label: `야간(${rangeText}) ${unitMinutes}분 ${formatWon(explicitNightFee)} · 1시간 ${formatWon(hourFee)}`,
        cardBadgeLabel: `야간 ${rangeText}`,
        hourFee,
        nightFee: explicitNightFee,
        appliedUnitFee: explicitNightFee,
        unitMinutes,
        feeRatio,
        caption: `야간(${rangeText}) ${unitMinutes}분 ${formatWon(explicitNightFee)} 반영`,
      };
    }
  }

  if (category.startsWith('구영') && category.includes('노외')) {
    const d = GANGNAM_NIGHT_DISCOUNT;
    const inNight = mins >= d.start || mins < d.end;
    if (!inNight) return none;
    const per5 = (Number(lot.unitFee) / Number(lot.unitMinutes)) * 5;
    if (!Number.isFinite(per5) || per5 <= 100) return none; // 4급지 제외
    const full = calculateStayFee(lot, 60);
    if (full === null) return none;
    const hourFee = Math.round(full * (1 - d.rate));
    const unitMinutes = Math.round(Number(lot.baseMinutes) || Number(lot.unitMinutes) || 5);
    const baseUnitFee = Number(lot.baseFee ?? lot.unitFee);
    const appliedUnitFee = Number.isFinite(baseUnitFee) ? Math.round(baseUnitFee * (1 - d.rate)) : null;
    return {
      kind: 'night-discount',
      label: `야간 50% 감면 · 1시간 ${formatWon(hourFee)}`,
      cardBadgeLabel: '야간 20~08시 50%',
      hourFee,
      appliedUnitFee,
      unitMinutes,
    };
  }
  return none;
}

/**
 * 하원 시각 요금 상태(getLotTimeFeeStatus)를 짧은 주차 요금 칩에도 맞춰 준다(12/13, 피클 검수: 배지는 할인가인데 칩은 기본가라 헷갈림).
 * - night-discount: 각 요금 × feeRatio(기본 0.5), 반올림(1시간 값은 배지 hourFee와 같음)
 * - free-offhours: 0원
 * - 그 밖: 그대로
 * 반환: { adjusted: boolean, fees: [{ minutes, label, fee, baseFee }] }
 */
export function applyTimeFeeToShortFees(shortFees, status) {
  const list = Array.isArray(shortFees) ? shortFees : [];
  const kind = status?.kind;
  if (kind !== 'night-discount' && kind !== 'free-offhours') {
    return { adjusted: false, fees: list.map((f) => ({ ...f, baseFee: f.fee })) };
  }
  const ratio = Number.isFinite(Number(status?.feeRatio)) ? Number(status.feeRatio) : 1 - GANGNAM_NIGHT_DISCOUNT.rate;
  return {
    adjusted: true,
    fees: list.map((f) => {
      const base = f.fee;
      if (base === null || base === undefined || !Number.isFinite(Number(base))) return { ...f, baseFee: base };
      const fee = kind === 'free-offhours' ? 0 : Math.round(Number(base) * ratio);
      return { ...f, fee, baseFee: base };
    }),
  };
}

/**
 * 지금 허용 중인 길가 구역이 0곳일 때, 다음에 열리는 시각과 그때 열리는 구역 수·가장 가까운 거리.
 * zones: distance 필드가 있는 구역 목록. 반환: { start: 'HH:MM', count, nearest } 또는 null
 */
export function getNextRoadsideOpening(zones, timeHHMM) {
  const mins = parseHHMM(timeHHMM);
  if (mins === null) return null;
  let best = null;
  for (const z of zones || []) {
    for (const w of z.allowWindows || []) {
      const s = parseHHMM(w.start);
      if (s === null) continue;
      const wait = (s - mins + 24 * 60) % (24 * 60);
      if (wait === 0) continue;
      if (!best || wait < best.wait) best = { wait, start: w.start, zones: new Map([[z.id, z]]) };
      else if (wait === best.wait) best.zones.set(z.id, z);
    }
  }
  if (!best) return null;
  const list = [...best.zones.values()];
  const nearest = list.reduce((m, z) => (Number.isFinite(z.distance) && (m === null || z.distance < m) ? z.distance : m), null);
  return { start: best.start, count: list.length, nearest };
}

/**
 * 카드·상세 시트용 공영주차장 적용 단가/기본가 표시 정보.
 * - 야간 감면: 지금 적용 단가(예: "지금 야간 5분 200원")를 주 표기로, "기본가 5분 400원"은 보조 표기로 분리
 * - 운영시간 밖·무료 시간대: "지금 0원"을 주 표기로, "기본가 5분 300원"은 보조 표기 + "현장 표지판 확인" 단서 제공
 * - 평시: 기존 한 줄 요금 표기 유지
 */
export function formatLotFeeDisplay(lot, status, { isNowTime = true, pickupTime = '' } = {}) {
  const baseMin = Number(lot?.baseMinutes);
  const baseFee = Number(lot?.baseFee);
  const hasBaseUnit = Number.isFinite(baseMin) && baseMin > 0 && Number.isFinite(baseFee) && baseFee >= 0;
  const unitMin = Number.isFinite(Number(status?.unitMinutes)) && Number(status.unitMinutes) > 0
    ? Math.round(Number(status.unitMinutes))
    : hasBaseUnit
      ? Math.round(baseMin)
      : 5;
  const timePrefix = isNowTime ? '지금' : String(pickupTime || '').trim() || '지금';

  if (status?.kind === 'night-discount') {
    const appliedUnitFee = Number.isFinite(Number(status.appliedUnitFee))
      ? Number(status.appliedUnitFee)
      : Number.isFinite(Number(status.nightFee))
        ? Number(status.nightFee)
        : null;
    const primary =
      appliedUnitFee !== null
        ? `${timePrefix} 야간 ${unitMin}분 ${formatWon(appliedUnitFee)}`
        : `${timePrefix} 야간 1시간 ${formatWon(status.hourFee)}`;
    const secondary = hasBaseUnit ? `기본가 ${Math.round(baseMin)}분 ${formatWon(baseFee)}` : '';
    return { mode: 'night', label: '', primary, secondary, signNote: '' };
  }

  if (status?.kind === 'free-offhours') {
    const primary = `${timePrefix} 0원`;
    const secondary = hasBaseUnit ? `기본가 ${Math.round(baseMin)}분 ${formatWon(baseFee)}` : '';
    return {
      mode: 'free',
      label: '',
      primary,
      secondary,
      signNote: '현장 표지판 확인 · 무료 여부 현장 기준',
    };
  }

  const feeOneLine = lot?.feeOneLine || formatLotFeeOneLine(lot);
  return {
    mode: 'default',
    label: '요금',
    primary: feeOneLine || '현장 요금표 확인',
    secondary: '',
    signNote: '',
  };
}

function splitTopLevelMiddleDot(text) {
  const s = String(text || '');
  const parts = [];
  let cur = '';
  let depth = 0;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === '(') depth += 1;
    else if (ch === ')' && depth > 0) depth -= 1;
    if (depth === 0 && ch === '·' && i > 0 && i < s.length - 1 && /\s/.test(s[i - 1]) && /\s/.test(s[i + 1])) {
      const trimmed = cur.trim();
      if (trimmed) parts.push(trimmed);
      cur = '';
    } else {
      cur += ch;
    }
  }
  const last = cur.trim();
  if (last) parts.push(last);
  return parts;
}

function splitOuterParen(text) {
  const s = String(text || '').trim();
  const openIdx = s.indexOf('(');
  if (openIdx === -1 || !s.endsWith(')')) return { head: s, inner: '' };
  let depth = 0;
  for (let i = openIdx; i < s.length; i += 1) {
    if (s[i] === '(') depth += 1;
    else if (s[i] === ')') depth -= 1;
    if (depth === 0 && i < s.length - 1) return { head: s, inner: '' };
  }
  return {
    head: s.slice(0, openIdx).trim(),
    inner: s.slice(openIdx + 1, -1).trim(),
  };
}

function normalizeClauseForDedup(text) {
  return String(text || '')
    .replace(/:00\b/g, '')
    .replace(/(\d)\s*~\s*(\d+)/g, '$1~$2')
    .replace(/(\d+)\s*시/g, '$1')
    .replace(/\s+/g, '')
    .toLowerCase();
}

function stripMatchedPhraseFromText(text, shownNormalizedSet) {
  let out = String(text || '');
  // 1) "… 및 <중복 문구> 확인" 또는 "… 및 <중복 문구>" 정리
  out = out.replace(/\s*및\s+([^(),]+?)(\s+확인)?(?=\s*$|[),])/g, (match, phrase, confirmSuffix) => {
    const norm = normalizeClauseForDedup(phrase);
    if (norm.length >= 5 && shownNormalizedSet.has(norm)) {
      return confirmSuffix || '';
    }
    return match;
  });
  // 2) "…, <중복 문구>" 정리 (예: "평일 09~19시 유료, 토·공휴일 무료(park.gncity.or.kr 확인)")
  out = out.replace(/,\s*([^(),]+?)(?=\s*\(|\s*$)/g, (match, phrase) => {
    const norm = normalizeClauseForDedup(phrase);
    if (norm.length >= 5 && shownNormalizedSet.has(norm)) {
      return '';
    }
    return match;
  });
  return out.replace(/\s{2,}/g, ' ').replace(/\s+\(/g, ' (').trim();
}

/**
 * 운영시간 문자열에서 괄호 부가 설명을 떼고 핵심 시간 구간만 추출한다.
 * 예: "09:00~19:00 (평일 · 토·공휴일 무료)" -> "09:00~19:00"
 */
export function extractOperatingHoursCore(operatingHours) {
  const raw = String(operatingHours || '').trim();
  if (!raw) return '';
  const { head } = splitOuterParen(raw);
  const cleaned = (head || raw).replace(/\s*\([^)]*\)/g, '').trim();
  return cleaned || raw;
}

/**
 * 상세 시트 상단 시간대 요금 설명문 생성.
 * - 노상 평일 운영시간 밖: 운영시간의 괄호 부가 조건(예: "토·공휴일 무료")을 다시 인용하지 않고
 *   시간 구간만 넣어 중복 표기와 괄호 겹침("평일 유료 운영시간(09:00~19:00 (...))")을 방지한다.
 */
export function formatLotTimeFeeNote(lot, timeFee, pickupTime) {
  if (!timeFee || !timeFee.kind) return '';
  if (timeFee.detailNote) return timeFee.detailNote;
  if (timeFee.kind === 'free-offhours') {
    const hoursCore = extractOperatingHoursCore(lot?.operatingHours);
    const hoursText = hoursCore ? ` ${hoursCore}` : '';
    return `${pickupTime}은 이 노상 주차장의 평일 유료 운영시간${hoursText} 밖이에요. 강남구 조례상 운영시간 밖에는 요금을 받지 않을 수 있어 0원으로 봤어요. 현장 표지판을 먼저 확인해 주세요.`;
  }
  if (timeFee.kind === 'night-discount') {
    return '강남구 구영 공영노외 주차장(1~3급지)은 20:00~다음 날 08:00 요금을 50% 자동 감면해요(2026.7.16 시행, 강남구 공지). 월 정기권은 제외예요.';
  }
  if (timeFee.kind === 'weekend-check') {
    return '데이터의 유료 운영시간은 평일 기준이에요. 주말·공휴일 요금은 현장 표지판을 확인해 주세요.';
  }
  return '';
}

/**
 * 상세 시트 하단 안내(요금 기준 · 운영시간 · 참고 메모)에서 같은 조건 문구가 중복 노출되지 않도록 정리한다.
 * 원본 parking-data.json 값은 변경하지 않고 표시 문자열만 중복 제거한다.
 */
export function formatLotDetailMeta(lot, rawNote = '') {
  const rawFee = String(lot?.feeSummary || '').trim();
  const rawHours = String(lot?.operatingHours || '').trim();
  const noteInput = String(rawNote || '').trim();

  const opOuter = splitOuterParen(rawHours);
  const opInnerParts = opOuter.inner ? splitTopLevelMiddleDot(opOuter.inner) : [];
  const opNormSet = new Set(opInnerParts.map(normalizeClauseForDedup).filter((n) => n.length >= 5));

  const feeOuter = splitOuterParen(rawFee);
  let feeSummary = rawFee;
  let keptFeeParts = [];
  if (feeOuter.inner) {
    const feeParts = splitTopLevelMiddleDot(feeOuter.inner);
    keptFeeParts = feeParts.filter((part) => {
      const norm = normalizeClauseForDedup(part);
      return !(norm.length >= 5 && opNormSet.has(norm));
    });
    feeSummary = keptFeeParts.length ? `${feeOuter.head} (${keptFeeParts.join(' · ')})` : feeOuter.head;
  }

  const shownNormSet = new Set(
    [...opInnerParts, ...keptFeeParts]
      .map(normalizeClauseForDedup)
      .filter((n) => n.length >= 5),
  );
  const shownList = [...shownNormSet];

  let note = '';
  if (noteInput) {
    const noteParts = splitTopLevelMiddleDot(noteInput);
    const cleanedParts = [];
    for (const part of noteParts) {
      const partNorm = normalizeClauseForDedup(part);
      if (partNorm.length >= 5 && shownNormSet.has(partNorm)) continue;

      let cleaned = part;
      const pOuter = splitOuterParen(cleaned);
      if (pOuter.inner) {
        const innerParts = splitTopLevelMiddleDot(pOuter.inner);
        const keptInner = innerParts.filter((ip) => {
          const ipNorm = normalizeClauseForDedup(ip);
          if (ipNorm.length >= 5 && shownNormSet.has(ipNorm)) return false;
          if (shownList.some((sn) => sn.length >= 7 && ipNorm.includes(sn))) return false;
          return true;
        });
        cleaned = keptInner.length ? `${pOuter.head}(${keptInner.join(' · ')})` : pOuter.head;
      }

      cleaned = stripMatchedPhraseFromText(cleaned, shownNormSet);
      if (cleaned) cleanedParts.push(cleaned);
    }
    note = cleanedParts.join(' · ');
  }

  return {
    feeSummary,
    operatingHours: rawHours,
    note,
  };
}
