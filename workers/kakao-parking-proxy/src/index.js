// 대치동 하원 주차 미니앱용 카카오 로컬 REST API(PK6) 중계 Cloudflare Worker.
//
// 목적:
// - 토스 WebView 환경에서 카카오 지도 JS SDK 스크립트 로드가 실패하는 문제를 근본 해결.
// - 앱은 fetch로 이 Worker만 호출하고, 카카오 REST API 키는 Worker 비밀값(KAKAO_REST_API_KEY)으로 격리.
//
// 정책·보안 준수:
// - CORS는 토스 미니앱 2개 도메인(apps.tossmini.com, private-apps.tossmini.com)만 기본 허용.
// - 카카오 약관 준수: 검색 결과를 DB/KV/D1에 영구 저장하지 않고 Edge HTTP 캐시 10분(600초)만 사용.
// - 대치동·강남권 좌표 범위 및 반경(100~500m)만 허용해 무단 남용 방지.

export const DEFAULT_ALLOWED_ORIGINS = Object.freeze([
  'https://daechi-parking.apps.tossmini.com',
  'https://daechi-parking.private-apps.tossmini.com',
]);

export const CACHE_TTL_SECONDS = 600; // 10분
export const UPSTREAM_TIMEOUT_MS = 10000;
const KAKAO_CATEGORY_ENDPOINT = 'https://dapi.kakao.com/v2/local/search/category.json';

// 강남구·대치동 일대 좌표 허용 범위 (남용 방지)
const MIN_LAT = 37.45;
const MAX_LAT = 37.55;
const MIN_LNG = 127.0;
const MAX_LNG = 127.12;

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
  if (lat < MIN_LAT || lat > MAX_LAT || lng < MIN_LNG || lng > MAX_LNG) {
    return { ok: false, reason: 'out-of-bounds' };
  }

  const rawRadius = Number(searchParams.get('radius'));
  const radius = Number.isFinite(rawRadius) && rawRadius > 0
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

    if (url.pathname !== '/' && url.pathname !== '/api/pk6') {
      return jsonResponse(
        { status: 'error', reason: 'not-found', items: [] },
        { status: 404, origin: isAllowedOrigin ? origin : '' },
      );
    }

    if (!isAllowedOrigin) {
      console.log(JSON.stringify({ message: 'blocked_origin', origin: origin || 'missing', path: url.pathname }));
      return jsonResponse({ status: 'error', reason: 'origin-not-allowed', items: [] }, { status: 403 });
    }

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

    if (cache) {
      const cached = await cache.match(cacheKey);
      if (cached) {
        const headers = new Headers(cached.headers);
        for (const [k, v] of Object.entries(buildCorsHeaders(origin))) {
          headers.set(k, v);
        }
        headers.set('X-Cache', 'HIT');
        console.log(JSON.stringify({ message: 'pk6_cache_hit', lat: parsed.lat, lng: parsed.lng, radius: parsed.radius }));
        return new Response(cached.body, { status: cached.status, headers });
      }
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

    const fetchImpl = deps.fetchImpl || fetch;
    const timeoutMs = deps.timeoutMs ?? UPSTREAM_TIMEOUT_MS;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller?.abort();
    }, timeoutMs);

    let upstreamRes;
    try {
      upstreamRes = await fetchImpl(upstreamUrl.toString(), {
        method: 'GET',
        headers: {
          Authorization: `KakaoAK ${restKey}`,
          Accept: 'application/json',
        },
        signal: controller?.signal,
      });
    } catch (err) {
      const isTimeout = timedOut || err?.name === 'AbortError';
      console.error(
        JSON.stringify({
          message: 'kakao_upstream_fetch_error',
          timeout: isTimeout,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      return jsonResponse(
        { status: 'error', reason: isTimeout ? 'proxy-timeout' : 'api-error', items: [] },
        { status: isTimeout ? 504 : 502, origin, extraHeaders: { 'Cache-Control': 'no-store' } },
      );
    } finally {
      clearTimeout(timer);
    }

    if (!upstreamRes.ok) {
      console.error(JSON.stringify({ message: 'kakao_upstream_http_error', upstreamStatus: upstreamRes.status }));
      return jsonResponse(
        { status: 'error', reason: 'api-error', items: [] },
        { status: 502, origin, extraHeaders: { 'Cache-Control': 'no-store' } },
      );
    }

    const data = await upstreamRes.json();
    const docs = Array.isArray(data?.documents) ? data.documents : [];
    const items = docs.map(mapKakaoDocument).filter((item) => item.placeId && item.name);
    const payload = {
      status: items.length > 0 ? 'ok' : 'empty',
      items,
    };
    const serialized = JSON.stringify(payload);

    if (cache) {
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
