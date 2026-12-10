// 대치동 하원 주차 미니앱용 카카오 로컬 REST API(PK6 민영주차장 + 키워드 위치 검색) 중계 Cloudflare Worker.
//
// 목적:
// - 토스 WebView 환경에서 카카오 지도 JS SDK 스크립트 로드가 실패하는 문제를 근본 해결.
// - 앱은 fetch로 이 Worker만 호출하고, 카카오 REST API 키는 Worker 비밀값(KAKAO_REST_API_KEY)으로 격리.
//
// 정책·보안 준수:
// - CORS는 토스 미니앱 2개 도메인(apps.tossmini.com, private-apps.tossmini.com)만 기본 허용.
// - 카카오 약관 준수: 검색 결과를 DB/KV/D1에 영구 저장하지 않고 Edge HTTP 캐시 10분(600초)만 사용.
// - 대치동·강남권 좌표 범위 및 반경(100~500m), 키워드 검색 최대 10건만 허용해 무단 남용 방지.

export const DEFAULT_ALLOWED_ORIGINS = Object.freeze([
  'https://daechi-parking.apps.tossmini.com',
  'https://daechi-parking.private-apps.tossmini.com',
]);

export const CACHE_TTL_SECONDS = 600; // 10분
export const UPSTREAM_TIMEOUT_MS = 10000;
export const MAX_SEARCH_RESULTS = 10;
export const MAX_QUERY_LENGTH = 60;

const KAKAO_CATEGORY_ENDPOINT = 'https://dapi.kakao.com/v2/local/search/category.json';
const KAKAO_KEYWORD_ENDPOINT = 'https://dapi.kakao.com/v2/local/search/keyword.json';

// 강남구·대치동 일대 좌표 허용 범위 (남용 방지)
export const GANGNAM_BOUNDS = Object.freeze({
  minLat: 37.45,
  maxLat: 37.55,
  minLng: 127.0,
  maxLng: 127.12,
  defaultLat: 37.4981,
  defaultLng: 127.0626,
});

export function isWithinGangnamBounds(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= GANGNAM_BOUNDS.minLat &&
    lat <= GANGNAM_BOUNDS.maxLat &&
    lng >= GANGNAM_BOUNDS.minLng &&
    lng <= GANGNAM_BOUNDS.maxLng
  );
}

export function getAllowedOrigins(env) {
  const set = new Set(DEFAULT_ALLOWED_ORIGINS);
  const extra = String(env?.EXTRA_ALLOWED_ORIGINS || '').trim();
  if (extra) {
    for (const part of extra.split(',')) {
      const origin = part.trim();
      if (/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin)) {
        set.add(origin);
      }
    }
  }
  return set;
}

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Accept',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(body, { status = 200, origin = '', extraHeaders = {} } = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...buildCorsHeaders(origin),
      ...extraHeaders,
    },
  });
}

export function parseAndValidateParams(searchParams) {
  const rawLat = searchParams.get('lat');
  const rawLng = searchParams.get('lng');
  const lat = rawLat === null || rawLat.trim() === '' ? NaN : Number(rawLat);
  const lng = rawLng === null || rawLng.trim() === '' ? NaN : Number(rawLng);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { ok: false, reason: 'invalid-coords' };
  }
  if (!isWithinGangnamBounds(lat, lng)) {
    return { ok: false, reason: 'out-of-bounds' };
  }

  const rawRadius = Number(searchParams.get('radius'));
  const radius =
    Number.isFinite(rawRadius) && rawRadius > 0
      ? Math.min(500, Math.max(100, Math.round(rawRadius)))
      : 500;

  // 약 11m 격자(소수 4자리)로 정규화해 10분 캐시 적중률 향상
  return {
    ok: true,
    lat: Number(lat.toFixed(4)),
    lng: Number(lng.toFixed(4)),
    radius,
  };
}

export function parseAndValidateSearchParams(searchParams) {
  const rawQuery = searchParams.get('q') ?? searchParams.get('query') ?? '';
  const query = String(rawQuery).trim().replace(/\s+/g, ' ');
  if (!query || query.length > MAX_QUERY_LENGTH) {
    return { ok: false, reason: 'invalid-query' };
  }

  const rawLat = searchParams.get('lat');
  const rawLng = searchParams.get('lng');
  const hasLat = rawLat !== null && rawLat.trim() !== '';
  const hasLng = rawLng !== null && rawLng.trim() !== '';

  let lat = GANGNAM_BOUNDS.defaultLat;
  let lng = GANGNAM_BOUNDS.defaultLng;

  if (hasLat || hasLng) {
    lat = hasLat ? Number(rawLat) : NaN;
    lng = hasLng ? Number(rawLng) : NaN;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return { ok: false, reason: 'invalid-coords' };
    }
    if (!isWithinGangnamBounds(lat, lng)) {
      return { ok: false, reason: 'out-of-bounds' };
    }
  }

  return {
    ok: true,
    query,
    lat: Number(lat.toFixed(4)),
    lng: Number(lng.toFixed(4)),
  };
}

function mapKakaoDocument(doc) {
  return {
    placeId: String(doc?.id || ''),
    name: String(doc?.place_name || ''),
    address: String(doc?.address_name || ''),
    roadAddress: String(doc?.road_address_name || ''),
    phone: String(doc?.phone || ''),
    placeUrl: String(doc?.place_url || ''),
    lat: Number(doc?.y),
    lng: Number(doc?.x),
    distance: Number(doc?.distance) || 0,
  };
}

function mapKakaoSearchDocument(doc) {
  const lat = Number(doc?.y);
  const lng = Number(doc?.x);
  return {
    placeId: String(doc?.id || ''),
    name: String(doc?.place_name || ''),
    address: String(doc?.address_name || ''),
    roadAddress: String(doc?.road_address_name || ''),
    category: String(doc?.category_group_name || doc?.category_name || ''),
    lat: Number.isFinite(lat) ? Number(lat.toFixed(5)) : NaN,
    lng: Number.isFinite(lng) ? Number(lng.toFixed(5)) : NaN,
    distance: Number(doc?.distance) || 0,
  };
}

async function fetchKakaoUpstream(upstreamUrl, restKey, { fetchImpl = fetch, timeoutMs = UPSTREAM_TIMEOUT_MS } = {}) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller?.abort();
  }, timeoutMs);

  try {
    const res = await fetchImpl(upstreamUrl.toString(), {
      method: 'GET',
      headers: {
        Authorization: `KakaoAK ${restKey}`,
        Accept: 'application/json',
      },
      signal: controller?.signal,
    });
    if (!res.ok) {
      return { ok: false, status: 502, reason: 'api-error', upstreamStatus: res.status };
    }
    const data = await res.json();
    return { ok: true, data };
  } catch (err) {
    const isTimeout = timedOut || err?.name === 'AbortError';
    return {
      ok: false,
      status: isTimeout ? 504 : 502,
      reason: isTimeout ? 'proxy-timeout' : 'api-error',
      error: err instanceof Error ? err.message : String(err),
      timeout: isTimeout,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function matchEdgeCache(cache, cacheKey, origin) {
  if (!cache) return null;
  const cached = await cache.match(cacheKey);
  if (!cached) return null;
  const headers = new Headers(cached.headers);
  for (const [k, v] of Object.entries(buildCorsHeaders(origin))) {
    headers.set(k, v);
  }
  headers.set('X-Cache', 'HIT');
  return new Response(cached.body, { status: cached.status, headers });
}

async function storeEdgeCache(cache, ctx, cacheKey, serialized) {
  if (!cache) return;
  const cacheable = new Response(serialized, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}`,
    },
  });
  const putPromise = cache.put(cacheKey, cacheable);
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(putPromise);
  } else {
    await putPromise;
  }
}

async function handlePk6(url, env, ctx, origin, deps) {
  const parsed = parseAndValidateParams(url.searchParams);
  if (!parsed.ok) {
    return jsonResponse(
      { status: 'error', reason: parsed.reason, items: [] },
      { status: 400, origin, extraHeaders: { 'Cache-Control': 'no-store' } },
    );
  }

  const cache = deps.cache !== undefined ? deps.cache : typeof caches !== 'undefined' ? caches.default : null;
  const cacheKey = new Request(
    `https://kakao-pk6-cache.internal/pk6?lat=${parsed.lat}&lng=${parsed.lng}&radius=${parsed.radius}`,
    { method: 'GET' },
  );

  const hit = await matchEdgeCache(cache, cacheKey, origin);
  if (hit) {
    console.log(JSON.stringify({ message: 'pk6_cache_hit', lat: parsed.lat, lng: parsed.lng, radius: parsed.radius }));
    return hit;
  }

  const restKey = String(env?.KAKAO_REST_API_KEY || '').trim();
  if (!restKey) {
    console.error(JSON.stringify({ message: 'missing_kakao_rest_api_key' }));
    return jsonResponse(
      { status: 'error', reason: 'no-key', items: [] },
      { status: 503, origin, extraHeaders: { 'Cache-Control': 'no-store' } },
    );
  }

  const upstreamUrl = new URL(KAKAO_CATEGORY_ENDPOINT);
  upstreamUrl.searchParams.set('category_group_code', 'PK6');
  upstreamUrl.searchParams.set('x', String(parsed.lng));
  upstreamUrl.searchParams.set('y', String(parsed.lat));
  upstreamUrl.searchParams.set('radius', String(parsed.radius));
  upstreamUrl.searchParams.set('sort', 'distance');
  upstreamUrl.searchParams.set('size', '15');

  const upstream = await fetchKakaoUpstream(upstreamUrl, restKey, {
    fetchImpl: deps.fetchImpl || fetch,
    timeoutMs: deps.timeoutMs ?? UPSTREAM_TIMEOUT_MS,
  });
  if (!upstream.ok) {
    console.error(
      JSON.stringify({
        message: upstream.upstreamStatus ? 'kakao_upstream_http_error' : 'kakao_upstream_fetch_error',
        path: '/api/pk6',
        upstreamStatus: upstream.upstreamStatus,
        timeout: upstream.timeout,
        error: upstream.error,
      }),
    );
    return jsonResponse(
      { status: 'error', reason: upstream.reason, items: [] },
      { status: upstream.status, origin, extraHeaders: { 'Cache-Control': 'no-store' } },
    );
  }

  const docs = Array.isArray(upstream.data?.documents) ? upstream.data.documents : [];
  const items = docs.map(mapKakaoDocument).filter((item) => item.placeId && item.name);
  const payload = {
    status: items.length > 0 ? 'ok' : 'empty',
    items,
  };
  const serialized = JSON.stringify(payload);

  await storeEdgeCache(cache, ctx, cacheKey, serialized);

  console.log(
    JSON.stringify({
      message: 'pk6_upstream_ok',
      lat: parsed.lat,
      lng: parsed.lng,
      radius: parsed.radius,
      count: items.length,
    }),
  );

  return new Response(serialized, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}`,
      'X-Cache': 'MISS',
      ...buildCorsHeaders(origin),
    },
  });
}

async function handleKeywordSearch(url, env, ctx, origin, deps) {
  const parsed = parseAndValidateSearchParams(url.searchParams);
  if (!parsed.ok) {
    return jsonResponse(
      { status: 'error', reason: parsed.reason, items: [] },
      { status: 400, origin, extraHeaders: { 'Cache-Control': 'no-store' } },
    );
  }

  const cache = deps.cache !== undefined ? deps.cache : typeof caches !== 'undefined' ? caches.default : null;
  const cacheKey = new Request(
    `https://kakao-pk6-cache.internal/search?q=${encodeURIComponent(parsed.query.toLowerCase())}&lat=${parsed.lat}&lng=${parsed.lng}`,
    { method: 'GET' },
  );

  const hit = await matchEdgeCache(cache, cacheKey, origin);
  if (hit) {
    console.log(JSON.stringify({ message: 'search_cache_hit', lat: parsed.lat, lng: parsed.lng }));
    return hit;
  }

  const restKey = String(env?.KAKAO_REST_API_KEY || '').trim();
  if (!restKey) {
    console.error(JSON.stringify({ message: 'missing_kakao_rest_api_key' }));
    return jsonResponse(
      { status: 'error', reason: 'no-key', items: [] },
      { status: 503, origin, extraHeaders: { 'Cache-Control': 'no-store' } },
    );
  }

  const upstreamUrl = new URL(KAKAO_KEYWORD_ENDPOINT);
  upstreamUrl.searchParams.set('query', parsed.query);
  upstreamUrl.searchParams.set(
    'rect',
    `${GANGNAM_BOUNDS.minLng},${GANGNAM_BOUNDS.minLat},${GANGNAM_BOUNDS.maxLng},${GANGNAM_BOUNDS.maxLat}`,
  );
  upstreamUrl.searchParams.set('x', String(parsed.lng));
  upstreamUrl.searchParams.set('y', String(parsed.lat));
  upstreamUrl.searchParams.set('size', String(MAX_SEARCH_RESULTS));

  const upstream = await fetchKakaoUpstream(upstreamUrl, restKey, {
    fetchImpl: deps.fetchImpl || fetch,
    timeoutMs: deps.timeoutMs ?? UPSTREAM_TIMEOUT_MS,
  });
  if (!upstream.ok) {
    console.error(
      JSON.stringify({
        message: upstream.upstreamStatus ? 'kakao_upstream_http_error' : 'kakao_upstream_fetch_error',
        path: '/api/search',
        upstreamStatus: upstream.upstreamStatus,
        timeout: upstream.timeout,
        error: upstream.error,
      }),
    );
    return jsonResponse(
      { status: 'error', reason: upstream.reason, items: [] },
      { status: upstream.status, origin, extraHeaders: { 'Cache-Control': 'no-store' } },
    );
  }

  const docs = Array.isArray(upstream.data?.documents) ? upstream.data.documents : [];
  const items = docs
    .map(mapKakaoSearchDocument)
    .filter((item) => item.placeId && item.name && isWithinGangnamBounds(item.lat, item.lng))
    .slice(0, MAX_SEARCH_RESULTS);

  const payload = {
    status: items.length > 0 ? 'ok' : 'empty',
    items,
  };
  const serialized = JSON.stringify(payload);

  await storeEdgeCache(cache, ctx, cacheKey, serialized);

  console.log(
    JSON.stringify({
      message: 'search_upstream_ok',
      lat: parsed.lat,
      lng: parsed.lng,
      count: items.length,
    }),
  );

  return new Response(serialized, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}`,
      'X-Cache': 'MISS',
      ...buildCorsHeaders(origin),
    },
  });
}

export async function handleRequest(request, env, ctx, deps = {}) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin') || '';
  const allowedOrigins = getAllowedOrigins(env);
  const isAllowedOrigin = Boolean(origin) && allowedOrigins.has(origin);

  try {
    if (url.pathname === '/health' && request.method === 'GET') {
      return jsonResponse(
        { ok: true, service: 'daechi-parking-kakao-proxy' },
        {
          status: 200,
          origin: isAllowedOrigin ? origin : '',
          extraHeaders: { 'Cache-Control': 'no-store' },
        },
      );
    }

    if (request.method === 'OPTIONS') {
      if (!isAllowedOrigin) {
        return jsonResponse({ status: 'error', reason: 'origin-not-allowed', items: [] }, { status: 403 });
      }
      return new Response(null, {
        status: 204,
        headers: buildCorsHeaders(origin),
      });
    }

    if (request.method !== 'GET') {
      return jsonResponse(
        { status: 'error', reason: 'method-not-allowed', items: [] },
        { status: 405, origin: isAllowedOrigin ? origin : '' },
      );
    }

    const isPk6Path = url.pathname === '/' || url.pathname === '/api/pk6';
    const isSearchPath = url.pathname === '/api/search';
    if (!isPk6Path && !isSearchPath) {
      return jsonResponse(
        { status: 'error', reason: 'not-found', items: [] },
        { status: 404, origin: isAllowedOrigin ? origin : '' },
      );
    }

    if (!isAllowedOrigin) {
      console.log(JSON.stringify({ message: 'blocked_origin', origin: origin || 'missing', path: url.pathname }));
      return jsonResponse({ status: 'error', reason: 'origin-not-allowed', items: [] }, { status: 403 });
    }

    if (isSearchPath) {
      return await handleKeywordSearch(url, env, ctx, origin, deps);
    }
    return await handlePk6(url, env, ctx, origin, deps);
  } catch (err) {
    console.error(
      JSON.stringify({
        message: 'unhandled_worker_error',
        error: err instanceof Error ? err.message : String(err),
        path: url.pathname,
      }),
    );
    return jsonResponse(
      { status: 'error', reason: 'api-error', items: [] },
      { status: 500, origin: isAllowedOrigin ? origin : '', extraHeaders: { 'Cache-Control': 'no-store' } },
    );
  }
}

export default {
  async fetch(request, env, ctx) {
    return handleRequest(request, env, ctx);
  },
};
