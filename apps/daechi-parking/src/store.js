// 기기 로컬 저장 상태 관리 (로그인 없음):
// - 내 학원·하원 시간: 사용자가 직접 고른 위치 좌표(소수 5자리)와 직접 입력한 학원 이름, 하원 시간만 기기에 저장.
//   (위치 권한 GPS 미요청 · 카카오 장소 검색 결과 원본 이름·주소 묶음 저장 금지)
// - 즐겨찾는 주차장:
//   * 공영주차장: 공공데이터 ID 저장
//   * 민영(카카오맵) 주차장: 카카오 정책상 이름·주소·좌표 저장 금지! 오직 placeId와 placeUrl만 저장한다.
// - 홈 화면 바로가기 안내 닫힘 여부

export const STORAGE_KEY = 'daechi-parking:v1';

export const GANGNAM_BOUNDS = Object.freeze({
  minLat: 37.45,
  maxLat: 37.55,
  minLng: 127.0,
  maxLng: 127.12,
});

export function roundCoord5(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return NaN;
  return Number(n.toFixed(5));
}

export function isValidGangnamCoord(lat, lng) {
  const la = Number(lat);
  const ln = Number(lng);
  return (
    Number.isFinite(la) &&
    Number.isFinite(ln) &&
    la >= GANGNAM_BOUNDS.minLat &&
    la <= GANGNAM_BOUNDS.maxLat &&
    ln >= GANGNAM_BOUNDS.minLng &&
    ln <= GANGNAM_BOUNDS.maxLng
  );
}

export function createInitialState(defaultHub) {
  const lat = isValidGangnamCoord(defaultHub?.lat, defaultHub?.lng)
    ? roundCoord5(defaultHub.lat)
    : 37.4981;
  const lng = isValidGangnamCoord(defaultHub?.lat, defaultHub?.lng)
    ? roundCoord5(defaultHub.lng)
    : 127.0626;
  return {
    myAcademy: {
      configured: false,
      name: '',
      lat,
      lng,
      pickupTime: '21:50',
    },
    favoritePublicIds: [],
    // 카카오 정책 준수: 오직 { placeId, placeUrl, savedAt }만 허용
    favoriteKakaoPlaces: [],
    shortcutDismissed: false,
  };
}

function sanitizeKakaoFavorite(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const placeId = String(entry.placeId || '').trim();
  const placeUrl = String(entry.placeUrl || '').trim();
  if (!placeId) return null;
  // 카카오 정책상 이름·주소·좌표는 절대 저장하지 않는다.
  const safeUrl = /^https:\/\/place\.map\.kakao\.com\//i.test(placeUrl)
    ? placeUrl
    : `https://place.map.kakao.com/${encodeURIComponent(placeId)}`;
  return {
    placeId,
    placeUrl: safeUrl,
    savedAt: Number(entry.savedAt) || Date.now(),
  };
}

export function normalizeState(raw, defaultHub) {
  const base = createInitialState(defaultHub);
  if (!raw || typeof raw !== 'object') return base;

  const ac = raw.myAcademy && typeof raw.myAcademy === 'object' ? raw.myAcademy : {};
  const hasValidCoord = isValidGangnamCoord(ac.lat, ac.lng);
  const pickupTime = /^\d{2}:\d{2}$/.test(String(ac.pickupTime || ''))
    ? String(ac.pickupTime)
    : base.myAcademy.pickupTime;

  // 사용자가 고른 좌표(소수 5자리)와 사용자가 직접 적은 학원 이름만 보관.
  // 카카오 장소 결과 원본 필드(address, roadAddress, placeId, placeUrl, placeName 등)는 모두 제거.
  const myAcademy = {
    configured: Boolean(ac.configured && hasValidCoord),
    name: String(ac.name || '').trim().slice(0, 30),
    lat: hasValidCoord ? roundCoord5(ac.lat) : base.myAcademy.lat,
    lng: hasValidCoord ? roundCoord5(ac.lng) : base.myAcademy.lng,
    pickupTime,
  };

  const favoritePublicIds = Array.isArray(raw.favoritePublicIds)
    ? Array.from(new Set(raw.favoritePublicIds.map((x) => String(x).trim()).filter(Boolean))).slice(0, 30)
    : [];

  const seenKakao = new Set();
  const favoriteKakaoPlaces = [];
  if (Array.isArray(raw.favoriteKakaoPlaces)) {
    for (const item of raw.favoriteKakaoPlaces) {
      const clean = sanitizeKakaoFavorite(item);
      if (clean && !seenKakao.has(clean.placeId)) {
        seenKakao.add(clean.placeId);
        favoriteKakaoPlaces.push(clean);
      }
      if (favoriteKakaoPlaces.length >= 30) break;
    }
  }

  return {
    myAcademy,
    favoritePublicIds,
    favoriteKakaoPlaces,
    shortcutDismissed: Boolean(raw.shortcutDismissed),
  };
}

/**
 * 내 학원 위치·이름·하원 시간 저장.
 * - 좌표(소수 5자리)와 사용자가 입력한 이름만 저장한다.
 * - 호출자가 카카오 검색 결과 객체의 address/roadAddress/placeId 등을 함께 넘겨도 절대 저장하지 않는다.
 */
export function setMyAcademy(state, input = {}) {
  const rawLat = input.lat !== undefined ? input.lat : input.hub?.lat;
  const rawLng = input.lng !== undefined ? input.lng : input.hub?.lng;
  if (!isValidGangnamCoord(rawLat, rawLng)) return state;

  const cleanName = String(input.name || '').trim().slice(0, 30);
  const cleanTime = /^\d{2}:\d{2}$/.test(String(input.pickupTime || ''))
    ? String(input.pickupTime)
    : state.myAcademy.pickupTime;

  return {
    ...state,
    myAcademy: {
      configured: true,
      name: cleanName,
      lat: roundCoord5(rawLat),
      lng: roundCoord5(rawLng),
      pickupTime: cleanTime,
    },
  };
}

export function toggleFavoritePublic(state, lotId) {
  const id = String(lotId || '').trim();
  if (!id) return state;
  const exists = state.favoritePublicIds.includes(id);
  const favoritePublicIds = exists
    ? state.favoritePublicIds.filter((x) => x !== id)
    : [id, ...state.favoritePublicIds].slice(0, 30);
  return { ...state, favoritePublicIds };
}

/**
 * 카카오 민영 주차장 즐겨찾기 토글.
 * 호출자가 name·address·lat·lng 등을 함께 넘겨도 placeId와 placeUrl만 남겨 저장한다.
 */
export function toggleFavoriteKakao(state, place) {
  const clean = sanitizeKakaoFavorite(place);
  if (!clean) return state;
  const exists = state.favoriteKakaoPlaces.some((x) => x.placeId === clean.placeId);
  const favoriteKakaoPlaces = exists
    ? state.favoriteKakaoPlaces.filter((x) => x.placeId !== clean.placeId)
    : [clean, ...state.favoriteKakaoPlaces].slice(0, 30);
  return { ...state, favoriteKakaoPlaces };
}
