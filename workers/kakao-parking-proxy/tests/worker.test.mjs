import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_ALLOWED_ORIGINS,
  CACHE_TTL_SECONDS,
  GANGNAM_BOUNDS,
  MAX_SEARCH_RESULTS,
  handleRequest,
  parseAndValidateParams,
  parseAndValidateSearchParams,
} from '../src/index.js';

function createMemoryCache() {
  const store = new Map();
  return {
    async match(req) {
      const entry = store.get(req.url);
      return entry ? entry.clone() : undefined;
    },
    async put(req, res) {
      store.set(req.url, res.clone());
    },
    size() {
      return store.size;
    },
  };
}

function createWaitUntilCtx() {
  const pending = [];
  return {
    ctx: {
      waitUntil(promise) {
        pending.push(promise);
      },
    },
    flush: () => Promise.all(pending),
  };
}

test('health endpoint returns ok without requiring Origin', async () => {
  const req = new Request('https://proxy.example.workers.dev/health');
  const res = await handleRequest(req, {}, null, { cache: null });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
});

test('CORS strictly allows only the two tossmini origins by default', async () => {
  assert.deepEqual([...DEFAULT_ALLOWED_ORIGINS], [
    'https://daechi-parking.apps.tossmini.com',
    'https://daechi-parking.private-apps.tossmini.com',
  ]);

  // Disallowed origin blocked on GET
  const badRes = await handleRequest(
    new Request('https://proxy.example.workers.dev/api/pk6?lat=37.4981&lng=127.0626', {
      headers: { Origin: 'https://evil.example.com' },
    }),
    { KAKAO_REST_API_KEY: 'rest-secret' },
    null,
    { cache: null },
  );
  assert.equal(badRes.status, 403);
  assert.equal(badRes.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal((await badRes.json()).reason, 'origin-not-allowed');

  // Missing Origin header blocked on /api/pk6
  const noOriginRes = await handleRequest(
    new Request('https://proxy.example.workers.dev/api/pk6?lat=37.4981&lng=127.0626'),
    { KAKAO_REST_API_KEY: 'rest-secret' },
    null,
    { cache: null },
  );
  assert.equal(noOriginRes.status, 403);

  // Allowed preflight returns 204 with matching ACAO
  const preflight = await handleRequest(
    new Request('https://proxy.example.workers.dev/api/pk6', {
      method: 'OPTIONS',
      headers: { Origin: 'https://daechi-parking.private-apps.tossmini.com' },
    }),
    {},
    null,
    { cache: null },
  );
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), 'https://daechi-parking.private-apps.tossmini.com');
});

test('parameter validation clamps radius and enforces Gangnam/Daechi coordinate bounds', () => {
  const valid = parseAndValidateParams(new URLSearchParams('lat=37.498123&lng=127.062678&radius=9999'));
  assert.equal(valid.ok, true);
  assert.equal(valid.lat, 37.4981);
  assert.equal(valid.lng, 127.0627);
  assert.equal(valid.radius, 500);

  const minRadius = parseAndValidateParams(new URLSearchParams('lat=37.4981&lng=127.0626&radius=10'));
  assert.equal(minRadius.ok, true);
  assert.equal(minRadius.radius, 100);

  const invalid = parseAndValidateParams(new URLSearchParams('lat=abc&lng=127.0626'));
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, 'invalid-coords');

  const outOfBounds = parseAndValidateParams(new URLSearchParams('lat=35.1796&lng=129.0756'));
  assert.equal(outOfBounds.ok, false);
  assert.equal(outOfBounds.reason, 'out-of-bounds');
});

test('proxy calls Kakao Local REST API with KakaoAK secret, caches 10 minutes, and preserves per-origin CORS', async () => {
  const cache = createMemoryCache();
  const { ctx, flush } = createWaitUntilCtx();
  let upstreamCalls = 0;
  let capturedAuth = '';
  let capturedUrl = '';

  const mockFetch = async (url, init) => {
    upstreamCalls += 1;
    capturedUrl = url;
    capturedAuth = init.headers.Authorization;
    return new Response(
      JSON.stringify({
        documents: [
          {
            id: '12345',
            place_name: '대치프라자 민영주차장',
            address_name: '서울 강남구 대치동 989',
            road_address_name: '서울 강남구 도곡로 450',
            phone: '02-555-0000',
            place_url: 'https://place.map.kakao.com/12345',
            y: '37.4985',
            x: '127.0621',
            distance: '85',
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  // First request from private-apps.tossmini.com -> cache MISS
  const res1 = await handleRequest(
    new Request('https://proxy.example.workers.dev/api/pk6?lat=37.4981&lng=127.0626&radius=500', {
      headers: { Origin: 'https://daechi-parking.private-apps.tossmini.com' },
    }),
    { KAKAO_REST_API_KEY: 'my-secret-rest-key' },
    ctx,
    { cache, fetchImpl: mockFetch },
  );
  await flush();

  assert.equal(res1.status, 200);
  assert.equal(res1.headers.get('X-Cache'), 'MISS');
  assert.equal(res1.headers.get('Cache-Control'), `public, max-age=${CACHE_TTL_SECONDS}`);
  assert.equal(res1.headers.get('Access-Control-Allow-Origin'), 'https://daechi-parking.private-apps.tossmini.com');
  assert.equal(capturedAuth, 'KakaoAK my-secret-rest-key');
  assert.match(capturedUrl, /category_group_code=PK6/);
  assert.match(capturedUrl, /radius=500/);
  assert.equal(upstreamCalls, 1);

  const body1 = await res1.json();
  assert.equal(body1.status, 'ok');
  assert.equal(body1.items.length, 1);
  assert.equal(body1.items[0].placeId, '12345');
  assert.equal(body1.items[0].name, '대치프라자 민영주차장');

  // Second request from apps.tossmini.com -> cache HIT with apps.tossmini.com ACAO (no CORS poisoning)
  const res2 = await handleRequest(
    new Request('https://proxy.example.workers.dev/api/pk6?lat=37.4981&lng=127.0626&radius=500', {
      headers: { Origin: 'https://daechi-parking.apps.tossmini.com' },
    }),
    { KAKAO_REST_API_KEY: 'my-secret-rest-key' },
    ctx,
    { cache, fetchImpl: mockFetch },
  );
  assert.equal(res2.status, 200);
  assert.equal(res2.headers.get('X-Cache'), 'HIT');
  assert.equal(res2.headers.get('Access-Control-Allow-Origin'), 'https://daechi-parking.apps.tossmini.com');
  assert.equal(upstreamCalls, 1);
  const body2 = await res2.json();
  assert.equal(body2.items[0].placeId, '12345');
});

test('missing REST secret returns 503 no-key and upstream failure returns 502 api-error without caching', async () => {
  const cache = createMemoryCache();

  const noKeyRes = await handleRequest(
    new Request('https://proxy.example.workers.dev/api/pk6?lat=37.4981&lng=127.0626', {
      headers: { Origin: 'https://daechi-parking.apps.tossmini.com' },
    }),
    {},
    null,
    { cache },
  );
  assert.equal(noKeyRes.status, 503);
  assert.equal((await noKeyRes.json()).reason, 'no-key');
  assert.equal(cache.size(), 0);

  const failRes = await handleRequest(
    new Request('https://proxy.example.workers.dev/api/pk6?lat=37.4981&lng=127.0626', {
      headers: { Origin: 'https://daechi-parking.apps.tossmini.com' },
    }),
    { KAKAO_REST_API_KEY: 'secret' },
    null,
    {
      cache,
      fetchImpl: async () => new Response('unauthorized', { status: 401 }),
    },
  );
  assert.equal(failRes.status, 502);
  assert.equal((await failRes.json()).reason, 'api-error');
  assert.equal(cache.size(), 0);
});

test('/api/search enforces CORS, validates query and Gangnam bounds, caps to 10 items, and caches 10 minutes only', async () => {
  // Param validation
  assert.equal(parseAndValidateSearchParams(new URLSearchParams('')).reason, 'invalid-query');
  assert.equal(parseAndValidateSearchParams(new URLSearchParams(`q=${'가'.repeat(61)}`)).reason, 'invalid-query');
  assert.equal(parseAndValidateSearchParams(new URLSearchParams('q=대치&lat=35.1&lng=129.0')).reason, 'out-of-bounds');
  assert.equal(parseAndValidateSearchParams(new URLSearchParams('q=대치&lat=abc&lng=127.06')).reason, 'invalid-coords');

  const defaultValid = parseAndValidateSearchParams(new URLSearchParams('q=  은마   상가  '));
  assert.equal(defaultValid.ok, true);
  assert.equal(defaultValid.query, '은마 상가');
  assert.equal(defaultValid.lat, GANGNAM_BOUNDS.defaultLat);
  assert.equal(defaultValid.lng, GANGNAM_BOUNDS.defaultLng);

  // Disallowed origin blocked on /api/search
  const blocked = await handleRequest(
    new Request('https://proxy.example.workers.dev/api/search?q=대치역', {
      headers: { Origin: 'https://evil.example.com' },
    }),
    { KAKAO_REST_API_KEY: 'rest-secret' },
    null,
    { cache: null },
  );
  assert.equal(blocked.status, 403);
  assert.equal(blocked.headers.get('Access-Control-Allow-Origin'), null);

  // Allowed origin calls Kakao keyword REST with Gangnam rect, filters out-of-bounds docs, caps at 10, caches 10m
  const cache = createMemoryCache();
  const { ctx, flush } = createWaitUntilCtx();
  let upstreamCalls = 0;
  let capturedUrl = '';
  let capturedAuth = '';

  const docs = [];
  for (let i = 0; i < 12; i++) {
    docs.push({
      id: String(2000 + i),
      place_name: `대치 학원빌딩 ${i + 1}`,
      address_name: `서울 강남구 대치동 9${i}0`,
      road_address_name: `서울 강남구 도곡로 4${i}0`,
      category_group_name: '학원',
      y: String(37.4981234 + i * 0.0001),
      x: String(127.0626789 + i * 0.0001),
      distance: String(50 + i * 10),
    });
  }
  // Include an out-of-bounds result (Busan) that must be filtered out
  docs.unshift({
    id: '99999',
    place_name: '부산 대치학원',
    address_name: '부산 해운대구',
    road_address_name: '',
    y: '35.1631',
    x: '129.1635',
    distance: '320000',
  });

  const mockFetch = async (url, init) => {
    upstreamCalls += 1;
    capturedUrl = url;
    capturedAuth = init.headers.Authorization;
    return new Response(JSON.stringify({ documents: docs }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const res1 = await handleRequest(
    new Request('https://proxy.example.workers.dev/api/search?q=%EB%8C%80%EC%B9%98%20%ED%95%99%EC%9B%90', {
      headers: { Origin: 'https://daechi-parking.private-apps.tossmini.com' },
    }),
    { KAKAO_REST_API_KEY: 'rest-secret' },
    ctx,
    { cache, fetchImpl: mockFetch },
  );
  await flush();

  assert.equal(res1.status, 200);
  assert.equal(res1.headers.get('X-Cache'), 'MISS');
  assert.equal(res1.headers.get('Cache-Control'), `public, max-age=${CACHE_TTL_SECONDS}`);
  assert.equal(res1.headers.get('Access-Control-Allow-Origin'), 'https://daechi-parking.private-apps.tossmini.com');
  assert.equal(capturedAuth, 'KakaoAK rest-secret');
  assert.match(capturedUrl, /v2\/local\/search\/keyword\.json/);
  assert.match(capturedUrl, /rect=127%2C37\.45%2C127\.12%2C37\.55/);
  assert.match(capturedUrl, /size=10/);

  const body1 = await res1.json();
  assert.equal(body1.status, 'ok');
  assert.equal(body1.items.length, MAX_SEARCH_RESULTS);
  assert.equal(body1.items.some((x) => x.placeId === '99999'), false, 'out-of-bounds result must be excluded');
  // Coords rounded to 5 decimals
  assert.equal(body1.items[0].lat, 37.49812);
  assert.equal(body1.items[0].lng, 127.06268);

  // Cache HIT with second allowed origin preserves per-origin ACAO without calling upstream
  const res2 = await handleRequest(
    new Request('https://proxy.example.workers.dev/api/search?q=%EB%8C%80%EC%B9%98%20%ED%95%99%EC%9B%90', {
      headers: { Origin: 'https://daechi-parking.apps.tossmini.com' },
    }),
    { KAKAO_REST_API_KEY: 'rest-secret' },
    ctx,
    { cache, fetchImpl: mockFetch },
  );
  assert.equal(res2.status, 200);
  assert.equal(res2.headers.get('X-Cache'), 'HIT');
  assert.equal(res2.headers.get('Access-Control-Allow-Origin'), 'https://daechi-parking.apps.tossmini.com');
  assert.equal(upstreamCalls, 1);
});
