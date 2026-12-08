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
 * 공영주차장(공공데이터) + 카카오 PK6 민영주차장 병합 (중복 시 공영 우선, 거리순 정렬).
 * 시영 실시간 잔여 면수는 hasRealtime === true 인 2곳(학여울역·영동6교밑)만 노출.
 */
export function mergeParkingResults(publicLots, kakaoPlaces, origin, { query = '', filter = 'all', favoritePublicIds = [], favoriteKakaoIds = [] } = {}) {
  const favPubSet = new Set(favoritePublicIds || []);
  const favKakaoSet = new Set(favoriteKakaoIds || []);

  const normalizedPublic = (publicLots || []).map((lot) => {
    const distance = origin ? haversineMeters(origin.lat, origin.lng, lot.lat, lot.lng) : 0;
    return {
      ...lot,
      kind: 'public',
      distance,
      walkMin: walkingMinutes(distance),
      shortFees: estimateShortStayFees(lot),
      isFavorite: favPubSet.has(lot.id),
      // 실시간 잔여 면수는 시영 실시간 대상(hasRealtime: true)에만 표시
      realtimeAvailable: lot.hasRealtime ? lot.realtimeSampleAvailable ?? null : null,
    };
  });

  const dedupedKakao = (kakaoPlaces || [])
    .filter((k) => !isDuplicateWithPublic(k, publicLots))
    .map((k) => {
      const distance = origin && Number.isFinite(k.lat) && Number.isFinite(k.lng)
        ? haversineMeters(origin.lat, origin.lng, k.lat, k.lng)
        : Number(k.distance) || 0;
      return {
        id: `kakao:${k.placeId}`,
        placeId: String(k.placeId),
        placeUrl: String(k.placeUrl || ''),
        name: String(k.name || ''),
        category: '민영 (카카오맵)',
        address: String(k.roadAddress || k.address || ''),
        phone: String(k.phone || ''),
        lat: Number(k.lat),
        lng: Number(k.lng),
        kind: 'kakao',
        hasRealtime: false,
        totalSpaces: null,
        shortFees: [],
        distance,
        walkMin: walkingMinutes(distance),
        isFavorite: favKakaoSet.has(String(k.placeId)),
        sourceCode: '카카오맵 오픈 API (PK6 · 실시간 조회)',
      };
    });

  let merged = [...normalizedPublic, ...dedupedKakao];

  const q = String(query || '').trim().toLowerCase();
  if (q) {
    merged = merged.filter((item) => {
      const hay = `${item.name} ${item.address} ${item.category} ${item.note || ''}`.toLowerCase();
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
