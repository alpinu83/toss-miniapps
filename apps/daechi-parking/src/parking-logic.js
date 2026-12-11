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
      const lotNumMatch = String(pub.address || '').match(/대치동\s*\d+(?:-\d+)?/);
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
