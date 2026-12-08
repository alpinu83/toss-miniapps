// 기기 로컬 저장 상태 관리 (로그인 없음):
// - 내 학원·하원 시간 (등록 후 앱을 열면 바로 그 기준 화면)
// - 즐겨찾는 주차장:
//   * 공영주차장: 공공데이터 ID 저장
//   * 민영(카카오맵) 주차장: 카카오 정책상 이름·주소·좌표 저장 금지! 오직 placeId와 placeUrl만 저장한다.
// - 홈 화면 바로가기 안내 닫힘 여부

export const STORAGE_KEY = 'daechi-parking:v1';

export function createInitialState(defaultHub) {
  const hub = defaultHub || {
    id: 'eunma',
    name: '은마아파트 입구 사거리 (도곡로·삼성로)',
    lat: 37.4981,
    lng: 127.0626,
  };
  return {
    myAcademy: {
      configured: false,
      name: '',
      hubId: hub.id,
      hubLabel: hub.name,
      lat: hub.lat,
      lng: hub.lng,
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
  const lat = Number(ac.lat);
  const lng = Number(ac.lng);
  const pickupTime = /^\d{2}:\d{2}$/.test(String(ac.pickupTime || '')) ? String(ac.pickupTime) : base.myAcademy.pickupTime;

  const myAcademy = {
    configured: Boolean(ac.configured && (ac.name || ac.hubId)),
    name: String(ac.name || '').trim().slice(0, 30),
    hubId: String(ac.hubId || base.myAcademy.hubId),
    hubLabel: String(ac.hubLabel || base.myAcademy.hubLabel).slice(0, 50),
    lat: Number.isFinite(lat) && lat > 37 && lat < 38 ? lat : base.myAcademy.lat,
    lng: Number.isFinite(lng) && lng > 126 && lng < 128 ? lng : base.myAcademy.lng,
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

export function setMyAcademy(state, { name, hub, pickupTime }) {
  if (!hub) return state;
  const cleanName = String(name || '').trim().slice(0, 30);
  const cleanTime = /^\d{2}:\d{2}$/.test(String(pickupTime || '')) ? String(pickupTime) : state.myAcademy.pickupTime;
  return {
    ...state,
    myAcademy: {
      configured: true,
      name: cleanName || hub.name,
      hubId: hub.id,
      hubLabel: hub.name,
      lat: hub.lat,
      lng: hub.lng,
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
