// 카카오 민영 주차장(PK6) 실시간 조회 + 지도 위치 검색(/api/search) + 카카오 지도 JS SDK 로더.
// - 우선 경로: Cloudflare Worker 중계(KAKAO_PROXY_URL)로 카카오 로컬 REST API(/api/pk6, /api/search)를 fetch 호출
//   (토스 WebView 환경에서 카카오 JS SDK 스크립트 실패 우회).
// - 지도 렌더링 & 예비 경로: KAKAO_JS_KEY가 설정된 경우 카카오 지도 JavaScript SDK(kakao.maps.Map / services.Places) 사용.
//
// 정책 준수 (카카오 DevTalk 12/2 답변):
// 1. 검색 결과(장소명·주소·좌표 묶음)는 로컬 스토리지·DB에 저장하지 않고 화면 세션 메모리에만 유지한다.
// 2. 즐겨찾기에는 오직 장소 ID(placeId)와 place_url만 저장한다(src/store.js에서 강제).
// 3. 위치 선택 시에도 사용자가 고른 좌표(소수 5자리)와 사용자가 직접 입력한 학원 이름만 기기에 저장한다.
// 4. 조회/지도 로드 실패 시 조용히 숨기지 않고 상태·실패 이유 코드와 다시 시도 버튼을 안내한다.

/* global __KAKAO_JS_KEY__, __KAKAO_PROXY_URL__ */

let sdkPromise = null;
export const KAKAO_SDK_TIMEOUT_MS = 15000;
export const KAKAO_PROXY_TIMEOUT_MS = 15000;
export const LOCATION_SEARCH_MAX_ITEMS = 10;

const GANGNAM_SEARCH_BOUNDS = {
  minLat: 37.45,
  maxLat: 37.55,
  minLng: 127.0,
  maxLng: 127.12,
};

export function getKakaoJsKey(overrideKey) {
  if (typeof overrideKey === 'string') return overrideKey.trim();
  if (typeof __KAKAO_JS_KEY__ === 'string') return __KAKAO_JS_KEY__.trim();
  return '';
}

export function hasKakaoKey(overrideKey) {
  return Boolean(getKakaoJsKey(overrideKey));
}

export function getKakaoProxyUrl(overrideUrl) {
  const raw =
    typeof overrideUrl === 'string'
      ? overrideUrl.trim()
      : typeof __KAKAO_PROXY_URL__ === 'string'
        ? __KAKAO_PROXY_URL__.trim()
        : '';
  if (!raw) return '';
  if (/^https:\/\//i.test(raw) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(raw)) {
    return raw;
  }
  return '';
}

export function hasKakaoProxy(overrideUrl) {
  return Boolean(getKakaoProxyUrl(overrideUrl));
}

export function hasKakaoSource({ apiKey, proxyUrl } = {}) {
  return hasKakaoProxy(proxyUrl) || hasKakaoKey(apiKey);
}

export function normalizeKakaoPlace(p) {
  return {
    placeId: String(p?.placeId ?? p?.id ?? ''),
    name: String(p?.name ?? p?.place_name ?? ''),
    address: String(p?.address ?? p?.address_name ?? ''),
    roadAddress: String(p?.roadAddress ?? p?.road_address_name ?? ''),
    category: String(p?.category ?? p?.category_group_name ?? ''),
    phone: String(p?.phone ?? ''),
    placeUrl: String(p?.placeUrl ?? p?.place_url ?? ''),
    lat: Number(p?.lat ?? p?.y),
    lng: Number(p?.lng ?? p?.x),
    distance: Number(p?.distance) || 0,
  };
}

function clampRadius(radius) {
  return Math.min(500, Math.max(100, Math.round(Number(radius) || 500)));
}

function buildProxyRequestUrl(baseUrl, { lat, lng, radius }) {
  const url = new URL(baseUrl);
  if (!url.pathname || url.pathname === '/') {
    url.pathname = '/api/pk6';
  }
  url.searchParams.set('lat', String(lat));
  url.searchParams.set('lng', String(lng));
  url.searchParams.set('radius', String(clampRadius(radius)));
  return url.toString();
}

export function buildProxySearchUrl(baseUrl, { query, lat, lng }) {
  const url = new URL(baseUrl);
  url.pathname = '/api/search';
  url.search = '';
  url.searchParams.set('q', String(query).trim());
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    url.searchParams.set('lat', String(Number(lat.toFixed(4))));
    url.searchParams.set('lng', String(Number(lng.toFixed(4))));
  }
  return url.toString();
}

/**
 * Cloudflare Worker 중계(fetch)를 통해 카카오 로컬 REST API(PK6) 결과를 가져온다.
 */
export async function fetchPrivateParkingViaProxy({
  lat,
  lng,
  radius = 500,
  proxyUrl,
  fetchImpl = typeof fetch === 'function' ? fetch : null,
  timeoutMs = KAKAO_PROXY_TIMEOUT_MS,
} = {}) {
  const base = getKakaoProxyUrl(proxyUrl);
  if (!base) {
    return { status: 'no-key', reason: 'no-key', items: [], source: 'proxy' };
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { status: 'invalid-coords', reason: 'invalid-coords', items: [], source: 'proxy' };
  }
  if (typeof fetchImpl !== 'function') {
    return { status: 'error', reason: 'proxy-network-error', items: [], source: 'proxy' };
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller?.abort();
  }, timeoutMs);

  try {
    const reqUrl = buildProxyRequestUrl(base, { lat, lng, radius });
    const res = await fetchImpl(reqUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller?.signal,
    });

    let payload = null;
    try {
      payload = await res.json();
    } catch {
      payload = null;
    }

    if (!res.ok) {
      const serverReason = typeof payload?.reason === 'string' && payload.reason.trim() ? payload.reason.trim() : '';
      return {
        status: 'error',
        reason: serverReason || `proxy-http-${res.status}`,
        items: [],
        source: 'proxy',
      };
    }

    if (!payload || typeof payload !== 'object') {
      return { status: 'error', reason: 'proxy-invalid-response', items: [], source: 'proxy' };
    }

    if (payload.status === 'error') {
      return {
        status: 'error',
        reason: String(payload.reason || 'api-error'),
        items: [],
        source: 'proxy',
      };
    }

    if (!Array.isArray(payload.items)) {
      return { status: 'error', reason: 'proxy-invalid-response', items: [], source: 'proxy' };
    }

    const items = payload.items.map(normalizeKakaoPlace).filter((item) => item.placeId && item.name);
    if (items.length === 0 || payload.status === 'empty') {
      return { status: 'empty', reason: 'empty', items: [], source: 'proxy' };
    }
    return { status: 'ok', reason: 'ok', items, source: 'proxy' };
  } catch (err) {
    const isAbort = timedOut || err?.name === 'AbortError';
    return {
      status: 'error',
      reason: isAbort ? 'proxy-timeout' : 'proxy-network-error',
      items: [],
      source: 'proxy',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 카카오 지도 JavaScript SDK 로드 (Map + services).
 * requireServices=true면 services.Places까지 확인, false면 maps.Map만 있어도 성공.
 */
export function loadKakaoMapSdk({
  apiKey,
  timeoutMs = KAKAO_SDK_TIMEOUT_MS,
  requireServices = false,
} = {}) {
  const key = getKakaoJsKey(apiKey);
  if (!key) {
    return Promise.reject(new Error('no-key'));
  }
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('no-dom'));
  }
  const hasReadyMap = Boolean(window.kakao?.maps?.Map);
  const hasReadyServices = Boolean(window.kakao?.maps?.services?.Places);
  if (requireServices ? hasReadyServices : hasReadyMap) {
    return Promise.resolve(window.kakao);
  }
  if (!sdkPromise) {
    sdkPromise = new Promise((resolve, reject) => {
      let settled = false;
      let script = null;
      const finishResolve = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        sdkPromise = null;
        resolve(val);
      };
      const finishReject = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        sdkPromise = null;
        if (script && typeof script.remove === 'function') {
          script.remove();
        }
        reject(err);
      };
      const timer = setTimeout(() => {
        finishReject(new Error('sdk-timeout'));
      }, timeoutMs);

      script = document.createElement('script');
      script.async = true;
      script.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(key)}&libraries=services&autoload=false`;
      script.onload = () => {
        if (!window.kakao?.maps?.load) {
          finishReject(new Error(requireServices ? 'services-unavailable' : 'map-unavailable'));
          return;
        }
        window.kakao.maps.load(() => {
          finishResolve(window.kakao);
        });
      };
      script.onerror = () => {
        finishReject(new Error('sdk-load-failed'));
      };
      document.head.appendChild(script);
    });
  }

  return sdkPromise.then((kakao) => {
    if (requireServices) {
      if (kakao?.maps?.services?.Places) return kakao;
      sdkPromise = null;
      throw new Error('services-unavailable');
    }
    if (kakao?.maps?.Map) return kakao;
    sdkPromise = null;
    throw new Error('map-unavailable');
  });
}

const KNOWN_SDK_REASONS = new Set([
  'no-key',
  'no-dom',
  'sdk-timeout',
  'sdk-load-failed',
  'map-unavailable',
  'services-unavailable',
  'api-error',
]);

export async function searchPrivateParkingViaSdk({
  lat,
  lng,
  radius = 500,
  apiKey,
  timeoutMs = KAKAO_SDK_TIMEOUT_MS,
} = {}) {
  const key = getKakaoJsKey(apiKey);
  if (!key) {
    return { status: 'no-key', reason: 'no-key', items: [], source: 'sdk' };
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { status: 'invalid-coords', reason: 'invalid-coords', items: [], source: 'sdk' };
  }

  try {
    const kakao = await loadKakaoMapSdk({ apiKey: key, timeoutMs, requireServices: true });
    const places = new kakao.maps.services.Places();
    return await new Promise((resolve) => {
      let settled = false;
      const done = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };
      const timer = setTimeout(() => {
        done({ status: 'error', reason: 'sdk-timeout', items: [], source: 'sdk' });
      }, timeoutMs);

      try {
        places.categorySearch(
          'PK6',
          (data, status) => {
            const OK = kakao.maps.services.Status.OK;
            const ZERO = kakao.maps.services.Status.ZERO_RESULT;
            if (status === OK && Array.isArray(data)) {
              const items = data.map(normalizeKakaoPlace).filter((item) => item.placeId && item.name);
              if (items.length === 0) {
                done({ status: 'empty', reason: 'empty', items: [], source: 'sdk' });
              } else {
                done({ status: 'ok', reason: 'ok', items, source: 'sdk' });
              }
            } else if (status === ZERO) {
              done({ status: 'empty', reason: 'empty', items: [], source: 'sdk' });
            } else {
              done({ status: 'error', reason: 'api-error', items: [], source: 'sdk' });
            }
          },
          {
            x: lng,
            y: lat,
            radius: clampRadius(radius),
            sort: kakao.maps.services.SortBy?.DISTANCE,
          },
        );
      } catch {
        done({ status: 'error', reason: 'api-error', items: [], source: 'sdk' });
      }
    });
  } catch (err) {
    const code = KNOWN_SDK_REASONS.has(err?.message) ? err.message : 'api-error';
    return { status: 'error', reason: code, items: [], source: 'sdk' };
  }
}

/**
 * 학원 좌표 기준 반경 500m 내 민영 주차장(PK6)을 실시간 조회한다.
 * - KAKAO_PROXY_URL이 설정되어 있으면 중계 Worker를 우선 호출한다(웹뷰 안전).
 * - 중계 실패 시 KAKAO_JS_KEY가 함께 설정되어 있고 DOM이 있으면 SDK로 예비 시도한다.
 * - 둘 다 비어 있으면 { status: 'no-key', reason: 'no-key', items: [] }를 반환하며 앱은 정상 동작한다.
 * - 결과는 절대 영구 저장하지 않는다.
 */
export async function searchPrivateParkingKakao({
  lat,
  lng,
  radius = 500,
  apiKey,
  proxyUrl,
  fetchImpl,
  timeoutMs,
} = {}) {
  const proxy = getKakaoProxyUrl(proxyUrl);
  const key = getKakaoJsKey(apiKey);
  if (!proxy && !key) {
    return { status: 'no-key', reason: 'no-key', items: [], source: 'none' };
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { status: 'invalid-coords', reason: 'invalid-coords', items: [], source: 'none' };
  }

  if (proxy) {
    const proxyRes = await fetchPrivateParkingViaProxy({
      lat,
      lng,
      radius,
      proxyUrl: proxy,
      fetchImpl,
      timeoutMs: timeoutMs ?? KAKAO_PROXY_TIMEOUT_MS,
    });
    if (proxyRes.status === 'ok' || proxyRes.status === 'empty') {
      return proxyRes;
    }
    if (key && typeof window !== 'undefined' && typeof document !== 'undefined') {
      const sdkRes = await searchPrivateParkingViaSdk({
        lat,
        lng,
        radius,
        apiKey: key,
        timeoutMs: timeoutMs ?? KAKAO_SDK_TIMEOUT_MS,
      });
      if (sdkRes.status === 'ok' || sdkRes.status === 'empty') {
        return { ...sdkRes, source: 'sdk-fallback' };
      }
      return {
        status: 'error',
        reason: `${proxyRes.reason}/${sdkRes.reason}`,
        items: [],
        source: 'proxy+sdk',
      };
    }
    return proxyRes;
  }

  return searchPrivateParkingViaSdk({
    lat,
    lng,
    radius,
    apiKey: key,
    timeoutMs: timeoutMs ?? KAKAO_SDK_TIMEOUT_MS,
  });
}

const ALLOWED_SEARCH_DISTRICTS = new Set(['강남구', '서초구']);

export function extractSeoulDistrict(place) {
  const text = `${place?.roadAddress || ''} ${place?.address || ''}`;
  const m = text.match(/([가-힣]+구)(?:\s|$)/);
  return m ? m[1] : '';
}

export function isAllowedSearchDistrict(place) {
  const district = extractSeoulDistrict(place);
  if (!district) return true;
  return ALLOWED_SEARCH_DISTRICTS.has(district);
}

function filterAndOrderLocationItems(rawItems) {
  const filtered = (rawItems || [])
    .map(normalizeKakaoPlace)
    .filter(
      (item) =>
        item.name &&
        isInsideGangnamSearchBounds(item.lat, item.lng) &&
        isAllowedSearchDistrict(item),
    );
  // 강남구 결과를 서초구보다 먼저 노출 (같은 구 안에서는 원래 순서 유지)
  return filtered
    .map((item, idx) => ({ item, idx, district: extractSeoulDistrict(item) }))
    .sort((a, b) => {
      const rank = (d) => (d === '강남구' ? 0 : d === '서초구' ? 1 : 2);
      return rank(a.district) - rank(b.district) || a.idx - b.idx;
    })
    .map((entry) => entry.item)
    .slice(0, LOCATION_SEARCH_MAX_ITEMS);
}

function isInsideGangnamSearchBounds(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= GANGNAM_SEARCH_BOUNDS.minLat &&
    lat <= GANGNAM_SEARCH_BOUNDS.maxLat &&
    lng >= GANGNAM_SEARCH_BOUNDS.minLng &&
    lng <= GANGNAM_SEARCH_BOUNDS.maxLng
  );
}

/**
 * Worker 새 경로(/api/search)를 통해 강남구·대치동 학원·건물·주소를 실시간 키워드 검색한다.
 * 검색 결과 원본은 화면 선택용으로만 임시 반환하며 절대 저장하지 않는다.
 */
export async function searchLocationsViaProxy({
  query,
  lat,
  lng,
  proxyUrl,
  fetchImpl = typeof fetch === 'function' ? fetch : null,
  timeoutMs = KAKAO_PROXY_TIMEOUT_MS,
} = {}) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) {
    return { status: 'invalid-query', reason: 'invalid-query', items: [], source: 'proxy' };
  }
  const base = getKakaoProxyUrl(proxyUrl);
  if (!base) {
    return { status: 'no-key', reason: 'no-key', items: [], source: 'proxy' };
  }
  if (typeof fetchImpl !== 'function') {
    return { status: 'error', reason: 'proxy-network-error', items: [], source: 'proxy' };
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller?.abort();
  }, timeoutMs);

  try {
    const reqUrl = buildProxySearchUrl(base, { query: cleanQuery, lat, lng });
    const res = await fetchImpl(reqUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller?.signal,
    });

    let payload = null;
    try {
      payload = await res.json();
    } catch {
      payload = null;
    }

    if (!res.ok) {
      const serverReason = typeof payload?.reason === 'string' && payload.reason.trim() ? payload.reason.trim() : '';
      return {
        status: 'error',
        reason: serverReason || `proxy-http-${res.status}`,
        items: [],
        source: 'proxy',
      };
    }

    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.items)) {
      return { status: 'error', reason: 'proxy-invalid-response', items: [], source: 'proxy' };
    }

    const items = filterAndOrderLocationItems(payload.items);

    if (items.length === 0 || payload.status === 'empty') {
      return { status: 'empty', reason: 'empty', items: [], source: 'proxy' };
    }
    return { status: 'ok', reason: 'ok', items, source: 'proxy' };
  } catch (err) {
    const isAbort = timedOut || err?.name === 'AbortError';
    return {
      status: 'error',
      reason: isAbort ? 'proxy-timeout' : 'proxy-network-error',
      items: [],
      source: 'proxy',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function searchLocationsViaSdk({
  query,
  apiKey,
  timeoutMs = KAKAO_SDK_TIMEOUT_MS,
} = {}) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) {
    return { status: 'invalid-query', reason: 'invalid-query', items: [], source: 'sdk' };
  }
  const key = getKakaoJsKey(apiKey);
  if (!key) {
    return { status: 'no-key', reason: 'no-key', items: [], source: 'sdk' };
  }

  try {
    const kakao = await loadKakaoMapSdk({ apiKey: key, timeoutMs, requireServices: true });
    const places = new kakao.maps.services.Places();
    return await new Promise((resolve) => {
      let settled = false;
      const done = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };
      const timer = setTimeout(() => {
        done({ status: 'error', reason: 'sdk-timeout', items: [], source: 'sdk' });
      }, timeoutMs);

      try {
        const bounds =
          typeof kakao.maps.LatLngBounds === 'function' && typeof kakao.maps.LatLng === 'function'
            ? new kakao.maps.LatLngBounds(
                new kakao.maps.LatLng(GANGNAM_SEARCH_BOUNDS.minLat, GANGNAM_SEARCH_BOUNDS.minLng),
                new kakao.maps.LatLng(GANGNAM_SEARCH_BOUNDS.maxLat, GANGNAM_SEARCH_BOUNDS.maxLng),
              )
            : undefined;
        places.keywordSearch(
          cleanQuery,
          (data, status) => {
            const OK = kakao.maps.services.Status.OK;
            const ZERO = kakao.maps.services.Status.ZERO_RESULT;
            if (status === OK && Array.isArray(data)) {
              const items = filterAndOrderLocationItems(data);
              if (items.length === 0) {
                done({ status: 'empty', reason: 'empty', items: [], source: 'sdk' });
              } else {
                done({ status: 'ok', reason: 'ok', items, source: 'sdk' });
              }
            } else if (status === ZERO) {
              done({ status: 'empty', reason: 'empty', items: [], source: 'sdk' });
            } else {
              done({ status: 'error', reason: 'api-error', items: [], source: 'sdk' });
            }
          },
          { bounds, size: LOCATION_SEARCH_MAX_ITEMS },
        );
      } catch {
        done({ status: 'error', reason: 'api-error', items: [], source: 'sdk' });
      }
    });
  } catch (err) {
    const code = KNOWN_SDK_REASONS.has(err?.message) ? err.message : 'api-error';
    return { status: 'error', reason: code, items: [], source: 'sdk' };
  }
}

export async function searchLocationsKakao({
  query,
  lat,
  lng,
  proxyUrl,
  apiKey,
  fetchImpl,
  timeoutMs,
} = {}) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) {
    return { status: 'invalid-query', reason: 'invalid-query', items: [], source: 'none' };
  }
  const proxy = getKakaoProxyUrl(proxyUrl);
  const key = getKakaoJsKey(apiKey);
  if (!proxy && !key) {
    return { status: 'no-key', reason: 'no-key', items: [], source: 'none' };
  }

  if (proxy) {
    const proxyRes = await searchLocationsViaProxy({
      query: cleanQuery,
      lat,
      lng,
      proxyUrl: proxy,
      fetchImpl,
      timeoutMs: timeoutMs ?? KAKAO_PROXY_TIMEOUT_MS,
    });
    if (proxyRes.status === 'ok' || proxyRes.status === 'empty') {
      return proxyRes;
    }
    if (key && typeof window !== 'undefined' && typeof document !== 'undefined') {
      const sdkRes = await searchLocationsViaSdk({
        query: cleanQuery,
        apiKey: key,
        timeoutMs: timeoutMs ?? KAKAO_SDK_TIMEOUT_MS,
      });
      if (sdkRes.status === 'ok' || sdkRes.status === 'empty') {
        return { ...sdkRes, source: 'sdk-fallback' };
      }
      return {
        status: 'error',
        reason: `${proxyRes.reason}/${sdkRes.reason}`,
        items: [],
        source: 'proxy+sdk',
      };
    }
    return proxyRes;
  }

  return searchLocationsViaSdk({
    query: cleanQuery,
    apiKey: key,
    timeoutMs: timeoutMs ?? KAKAO_SDK_TIMEOUT_MS,
  });
}

/**
 * 민영 주차장 조회 상태별 사용자 안내 문구/코드/재시도 노출 여부 생성.
 * 실패 시 "0곳"으로 조용히 숨기지 않고 상태·이유 코드·다시 시도 버튼을 분명히 구분한다.
 */
export function describeKakaoStatus({
  status = 'idle',
  reason = '',
  totalFetched = 0,
  shownCount = 0,
} = {}) {
  if (status === 'loading' || status === 'idle') {
    return {
      tone: 'info',
      text: '민영 주차장(카카오맵 PK6) 불러오는 중…',
      detail: '반경 500m 내 민영 주차장을 조회하고 있어요.',
      code: '',
      showRetry: false,
    };
  }
  if (status === 'no-key') {
    return {
      tone: 'muted',
      text: '민영 주차장(카카오맵 PK6) 조회가 비활성화되어 있어요.',
      detail: '공영주차장 목록은 정상 확인할 수 있어요.',
      code: 'no-key',
      showRetry: false,
    };
  }
  if (status === 'error' || status === 'invalid-coords') {
    return {
      tone: 'error',
      text: '민영 주차장(카카오맵 PK6) 불러오기에 실패했어요.',
      detail: '공영주차장 목록은 정상 이용할 수 있어요. 잠시 후 다시 시도해 주세요.',
      code: reason || (status === 'invalid-coords' ? 'invalid-coords' : 'api-error'),
      showRetry: true,
    };
  }
  if (status === 'empty') {
    return {
      tone: 'neutral',
      text: '반경 500m 주변에 민영 주차장(카카오맵 PK6)이 없어요.',
      detail: '지도에서 다른 위치를 지정하거나 공영주차장 목록을 확인해 주세요.',
      code: '',
      showRetry: false,
    };
  }
  if (totalFetched > 0 && shownCount === 0) {
    return {
      tone: 'neutral',
      text: `장소 검색: 카카오맵 오픈 API · 반경 500m 민영 PK6 ${totalFetched}곳 조회됨 (현재 조건 표시 0곳)`,
      detail: '공영주차장과 중복 시 공공데이터를 우선 표시하며, 현재 검색어·필터에 해당하는 민영 주차장이 없어요.',
      code: '',
      showRetry: false,
    };
  }
  return {
    tone: 'ok',
    text: `장소 검색: 카카오맵 오픈 API · 반경 500m 민영 PK6 ${shownCount}곳 표시`,
    detail: '공영주차장·같은 주소 중복 항목은 하나로 정리해 표시해요.',
    code: '',
    showRetry: false,
  };
}
