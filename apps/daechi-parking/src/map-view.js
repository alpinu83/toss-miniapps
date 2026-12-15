// 대치동 학원가 듀얼 엔진 인터랙티브 지도:
// 1) 우선 엔진: 카카오 지도 JS SDK (kakao.maps.Map) — 실제 도로/건물 타일, 핀치 줌·드래그 이동, +/- 버튼, 마커·100m 반경 원
// 2) 예비 엔진: 고품질 확대·이동 SVG 지도 (1x~4x 줌, +/- 버튼, 두 손가락 핀치 줌, 드래그 이동, 길게 누르기)
//    — 토스 WebView 등에서 SDK 로드 실패·키 미설정 시에도 빈 화면 없이 즉시 동작하며 이유 코드를 표시한다.

import { evaluateCctvStatus, evaluateRoadsideZone, haversineMeters } from './parking-logic.js';
import { getKakaoJsKey, loadKakaoMapSdk } from './kakao-places.js';
import { GANGNAM_BOUNDS, roundCoord5 } from './store.js';

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

export const DAECHI_MAP_BOUNDS = Object.freeze({
  minLat: 37.4915,
  maxLat: 37.5065,
  minLng: 127.0495,
  maxLng: 127.0765,
});

export const SVG_W = 440;
export const SVG_H = 340;
export const SVG_MIN_ZOOM = 1;
export const SVG_MAX_ZOOM = 4;

export function isInsideDaechiSvgBounds(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= DAECHI_MAP_BOUNDS.minLat &&
    lat <= DAECHI_MAP_BOUNDS.maxLat &&
    lng >= DAECHI_MAP_BOUNDS.minLng &&
    lng <= DAECHI_MAP_BOUNDS.maxLng
  );
}

export function projectCoord(lat, lng) {
  const x = ((lng - DAECHI_MAP_BOUNDS.minLng) / (DAECHI_MAP_BOUNDS.maxLng - DAECHI_MAP_BOUNDS.minLng)) * SVG_W;
  const y = ((DAECHI_MAP_BOUNDS.maxLat - lat) / (DAECHI_MAP_BOUNDS.maxLat - DAECHI_MAP_BOUNDS.minLat)) * SVG_H;
  return {
    x: Math.max(8, Math.min(SVG_W - 8, Math.round(x * 10) / 10)),
    y: Math.max(8, Math.min(SVG_H - 8, Math.round(y * 10) / 10)),
  };
}

export function unprojectSvgPoint(x, y) {
  const rawLng =
    DAECHI_MAP_BOUNDS.minLng + (x / SVG_W) * (DAECHI_MAP_BOUNDS.maxLng - DAECHI_MAP_BOUNDS.minLng);
  const rawLat =
    DAECHI_MAP_BOUNDS.maxLat - (y / SVG_H) * (DAECHI_MAP_BOUNDS.maxLat - DAECHI_MAP_BOUNDS.minLat);
  const clampedLat = Math.max(GANGNAM_BOUNDS.minLat, Math.min(GANGNAM_BOUNDS.maxLat, rawLat));
  const clampedLng = Math.max(GANGNAM_BOUNDS.minLng, Math.min(GANGNAM_BOUNDS.maxLng, rawLng));
  return {
    lat: roundCoord5(clampedLat),
    lng: roundCoord5(clampedLng),
  };
}

export function createSvgViewport({ centerLat, centerLng, zoom = 1 } = {}) {
  const z = Math.max(SVG_MIN_ZOOM, Math.min(SVG_MAX_ZOOM, Number(zoom) || 1));
  const p = Number.isFinite(centerLat) && Number.isFinite(centerLng)
    ? projectCoord(centerLat, centerLng)
    : { x: SVG_W / 2, y: SVG_H / 2 };
  return clampSvgViewport({ cx: p.x, cy: p.y, zoom: z });
}

export function clampSvgViewport(vp) {
  const zoom = Math.max(SVG_MIN_ZOOM, Math.min(SVG_MAX_ZOOM, Number(vp?.zoom) || 1));
  const halfW = SVG_W / (2 * zoom);
  const halfH = SVG_H / (2 * zoom);
  const cx = Math.max(halfW, Math.min(SVG_W - halfW, Number.isFinite(vp?.cx) ? vp.cx : SVG_W / 2));
  const cy = Math.max(halfH, Math.min(SVG_H - halfH, Number.isFinite(vp?.cy) ? vp.cy : SVG_H / 2));
  return {
    cx: Math.round(cx * 100) / 100,
    cy: Math.round(cy * 100) / 100,
    zoom: Math.round(zoom * 100) / 100,
  };
}

export function zoomSvgViewport(vp, factor, focalRatioX = 0.5, focalRatioY = 0.5) {
  const cur = clampSvgViewport(vp);
  const nextZoom = Math.max(SVG_MIN_ZOOM, Math.min(SVG_MAX_ZOOM, cur.zoom * factor));
  const curW = SVG_W / cur.zoom;
  const curH = SVG_H / cur.zoom;
  const nextW = SVG_W / nextZoom;
  const nextH = SVG_H / nextZoom;
  const fx = cur.cx - curW / 2 + focalRatioX * curW;
  const fy = cur.cy - curH / 2 + focalRatioY * curH;
  const nextCx = fx + (0.5 - focalRatioX) * nextW;
  const nextCy = fy + (0.5 - focalRatioY) * nextH;
  return clampSvgViewport({ cx: nextCx, cy: nextCy, zoom: nextZoom });
}

export function panSvgViewport(vp, dxRatio, dyRatio) {
  const cur = clampSvgViewport(vp);
  const viewW = SVG_W / cur.zoom;
  const viewH = SVG_H / cur.zoom;
  return clampSvgViewport({
    cx: cur.cx - dxRatio * viewW,
    cy: cur.cy - dyRatio * viewH,
    zoom: cur.zoom,
  });
}

export function getSvgViewBox(vp) {
  const cur = clampSvgViewport(vp);
  const w = SVG_W / cur.zoom;
  const h = SVG_H / cur.zoom;
  const x = cur.cx - w / 2;
  const y = cur.cy - h / 2;
  return `${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)}`;
}

export function getSvgCenterCoord(vp) {
  const cur = clampSvgViewport(vp);
  return unprojectSvgPoint(cur.cx, cur.cy);
}

export function isPointInSvgViewport(vp, lat, lng, marginRatio = 0.04) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  const cur = clampSvgViewport(vp);
  const p = projectCoord(lat, lng);
  const halfW = (SVG_W / (2 * cur.zoom)) * (1 - Math.max(0, Math.min(0.45, marginRatio)));
  const halfH = (SVG_H / (2 * cur.zoom)) * (1 - Math.max(0, Math.min(0.45, marginRatio)));
  return Math.abs(p.x - cur.cx) <= halfW && Math.abs(p.y - cur.cy) <= halfH;
}

export function countVisiblePointsInSvgViewport(vp, points = [], { containerWidth, containerHeight } = {}) {
  const cur = clampSvgViewport(vp);
  const svgAspect = SVG_W / SVG_H;
  const hasBox = Number.isFinite(containerWidth) && containerWidth > 0 && Number.isFinite(containerHeight) && containerHeight > 0;
  const boxAspect = hasBox ? containerWidth / containerHeight : svgAspect;
  const visibleScaleX = boxAspect < svgAspect ? boxAspect / svgAspect : 1;
  const visibleScaleY = boxAspect > svgAspect ? svgAspect / boxAspect : 1;
  const halfW = (SVG_W / (2 * cur.zoom)) * visibleScaleX;
  const halfH = (SVG_H / (2 * cur.zoom)) * visibleScaleY;
  let visible = 0;
  for (const pt of points || []) {
    if (!Number.isFinite(pt?.lat) || !Number.isFinite(pt?.lng)) continue;
    const p = projectCoord(pt.lat, pt.lng);
    if (Math.abs(p.x - cur.cx) <= halfW && Math.abs(p.y - cur.cy) <= halfH) {
      visible += 1;
    }
  }
  return visible;
}

export function formatParkingMapBadge(visibleCount, totalCount) {
  const total = Math.max(0, Math.round(Number(totalCount) || 0));
  if (visibleCount !== null && visibleCount !== undefined && Number.isFinite(Number(visibleCount)) && Number(visibleCount) >= 0) {
    const visible = Math.min(total, Math.max(0, Math.round(Number(visibleCount))));
    return `지도에 ${visible}곳 표시 / 전체 ${total}곳`;
  }
  return `전체 ${total}곳`;
}

/**
 * 기준 위치(origin)와 가장 가까운 대상 마커(targets 중 최단거리 1곳 이상)가
 * 첫 화면에 함께 들어오도록 카카오맵 레벨과 SVG 예비 지도 줌을 계산한다.
 */
export function computeInitialMapView({
  origin,
  targets = [],
  mode = 'explore',
  containerWidth,
  containerHeight,
} = {}) {
  const defaultWidth = 320;
  const defaultHeight = mode === 'picker' ? 196 : mode === 'parking' ? 240 : 310;
  const width = Number.isFinite(containerWidth) && containerWidth > 0 ? containerWidth : defaultWidth;
  const height = Number.isFinite(containerHeight) && containerHeight > 0 ? containerHeight : defaultHeight;

  const minKakaoLevel = 4;
  const maxSvgZoom = mode === 'picker' ? 1.65 : mode === 'parking' ? 1.4 : 1.35;

  const validTargets = (targets || []).filter(
    (t) => Number.isFinite(t?.lat) && Number.isFinite(t?.lng),
  );
  if (!origin || !Number.isFinite(origin.lat) || !Number.isFinite(origin.lng) || !validTargets.length) {
    return {
      kakaoLevel: mode === 'parking' ? 5 : minKakaoLevel,
      svgZoom: maxSvgZoom,
      nearestTarget: null,
    };
  }

  let nearestTarget = validTargets[0];
  let nearestDist = haversineMeters(origin.lat, origin.lng, nearestTarget.lat, nearestTarget.lng);
  for (let i = 1; i < validTargets.length; i += 1) {
    const d = haversineMeters(origin.lat, origin.lng, validTargets[i].lat, validTargets[i].lng);
    if (d < nearestDist) {
      nearestDist = d;
      nearestTarget = validTargets[i];
    }
  }

  // 1) 카카오맵 배율 계산: Lv.3 ≈ 1 m/px, Lv.4 ≈ 2 m/px, Lv.5 ≈ 4 m/px, Lv.6 ≈ 8 m/px
  const cosLat = Math.cos((origin.lat * Math.PI) / 180);
  const dxMeters = Math.abs(nearestTarget.lng - origin.lng) * 111000 * cosLat;
  const dyMeters = Math.abs(nearestTarget.lat - origin.lat) * 111000;
  const usableHalfW = Math.max(40, (width / 2) * 0.72);
  const usableHalfH = Math.max(40, (height / 2) * 0.72);
  const reqMpp = Math.max(dxMeters / usableHalfW, dyMeters / usableHalfH);
  const fitLevel = reqMpp > 0 ? Math.ceil(Math.log2(reqMpp) + 3) : minKakaoLevel;
  const kakaoLevel = Math.max(minKakaoLevel, Math.min(7, fitLevel));

  // 2) SVG 예비 지도 줌 계산 (preserveAspectRatio="xMidYMid slice" 크롭 비율 반영)
  const p0 = projectCoord(origin.lat, origin.lng);
  const p1 = projectCoord(nearestTarget.lat, nearestTarget.lng);
  const dxSvg = Math.abs(p1.x - p0.x);
  const dySvg = Math.abs(p1.y - p0.y);
  const svgAspect = SVG_W / SVG_H;
  const boxAspect = width / height;
  const visibleScaleX = boxAspect < svgAspect ? boxAspect / svgAspect : 1;
  const visibleScaleY = boxAspect > svgAspect ? svgAspect / boxAspect : 1;
  const maxZoomX = dxSvg > 0 ? (0.76 * visibleScaleX * SVG_W) / (2 * dxSvg) : maxSvgZoom;
  const maxZoomY = dySvg > 0 ? (0.76 * visibleScaleY * SVG_H) / (2 * dySvg) : maxSvgZoom;
  const rawZoom = Math.min(maxSvgZoom, maxZoomX, maxZoomY);
  const svgZoom = Math.max(SVG_MIN_ZOOM, Math.min(SVG_MAX_ZOOM, Math.floor(rawZoom * 20) / 20));

  return {
    kakaoLevel,
    svgZoom,
    nearestTarget,
  };
}

export function describeMapStatus(mode, reason = '') {
  if (mode === 'kakao') {
    return {
      tone: 'ok',
      text: '카카오맵 실제 지도',
      detail: '두 손가락 확대·축소, 끌어 이동, +/- 버튼을 지원해요.',
      code: '',
      showRetry: false,
    };
  }
  if (mode === 'loading') {
    return {
      tone: 'info',
      text: '카카오맵 실제 지도 불러오는 중…',
      detail: '불러오는 동안에도 확대·이동 가능한 예비 지도를 바로 볼 수 있어요.',
      code: '',
      showRetry: false,
    };
  }
  const code = reason || 'sdk-load-failed';
  const showRetry = code !== 'no-key';
  return {
    tone: code === 'no-key' ? 'muted' : 'warn',
    text: '예비 확대 지도로 표시 중이에요',
    detail:
      code === 'no-key'
        ? '카카오 지도 키가 설정되지 않아 확대·이동 가능한 예비 지도를 보여 드려요.'
        : '현재 화면(WebView/네트워크)에서 카카오 지도 SDK를 열지 못해 확대·이동 가능한 예비 지도로 전환했어요.',
    code,
    showRetry,
  };
}

// 100m를 대치동 위도(37.5도) 기준 SVG 픽셀 반경으로 변환
function metersToSvgRadius(meters) {
  const latSpanMeters = (DAECHI_MAP_BOUNDS.maxLat - DAECHI_MAP_BOUNDS.minLat) * 111000;
  return Math.max(8, Math.round((meters / latSpanMeters) * SVG_H * 10) / 10);
}

const PARKS = [
  // 양재천 남단 녹지
  { points: [[37.4926, 127.0500], [37.4938, 127.0645], [37.4959, 127.0758], [37.4918, 127.0758], [37.4916, 127.0500]], label: '양재천' },
  // 한티근린공원 인근
  { points: [[37.4990, 127.0535], [37.5008, 127.0558], [37.4992, 127.0570], [37.4978, 127.0550]], label: '' },
];

const SECONDARY_ROADS = [
  // 학원가 이면도로 격자 (도곡로·삼성로·선릉로 사이)
  [[37.5015, 127.0518], [37.5023, 127.0610], [37.5030, 127.0695]],
  [[37.4998, 127.0522], [37.5005, 127.0617], [37.5012, 127.0700]],
  [[37.4955, 127.0545], [37.4963, 127.0631], [37.4976, 127.0715]],
  [[37.5045, 127.0558], [37.4972, 127.0574], [37.4932, 127.0585]],
  [[37.5045, 127.0648], [37.4986, 127.0663], [37.4945, 127.0675]],
];

const ARTERIAL_ROADS = [
  { name: '테헤란로', points: [[37.5044, 127.0496], [37.5056, 127.0598], [37.5062, 127.0720]] },
  { name: '도곡로', points: [[37.4957, 127.0496], [37.4981, 127.0626], [37.4997, 127.0762]] },
  { name: '남부순환로', points: [[37.4932, 127.0496], [37.4946, 127.0636], [37.4969, 127.0762]] },
  { name: '선릉로', points: [[37.5062, 127.0511], [37.4962, 127.0529], [37.4918, 127.0539]] },
  { name: '삼성로', points: [[37.5062, 127.0595], [37.4981, 127.0626], [37.4920, 127.0645]] },
  { name: '영동대로', points: [[37.5062, 127.0687], [37.4967, 127.0706], [37.4918, 127.0721]] },
];

const LANDMARKS = [
  { label: '한티역', lat: 37.4962, lng: 127.0529, isStation: true },
  { label: '은마사거리', lat: 37.4981, lng: 127.0626, isStation: false },
  { label: '대치역', lat: 37.4946, lng: 127.0636, isStation: true },
  { label: '대치사거리', lat: 37.5038, lng: 127.0604, isStation: false },
  { label: '학여울역', lat: 37.4967, lng: 127.0706, isStation: true },
  { label: '도곡역', lat: 37.4919, lng: 127.0553, isStation: true },
];

export function renderDaechiSvgMarkup({
  origin,
  publicLots = [],
  privateLots = [],
  cctvs = [],
  roadsideZones = [],
  pickupTime = '21:50',
  layers = { cctv: true, parking: true, roadside: true },
  selectedPinId = null,
  viewport = null,
  filterByActiveTime = false,
}) {
  const vp = clampSvgViewport(viewport || createSvgViewport({ centerLat: origin?.lat, centerLng: origin?.lng, zoom: 1 }));
  const viewBox = getSvgViewBox(vp);
  const inv = 1 / Math.pow(vp.zoom, 0.55);
  const r100 = metersToSvgRadius(100);

  const parkPolys = PARKS.map((pk) => {
    const pts = pk.points.map(([lat, lng]) => {
      const p = projectCoord(lat, lng);
      return `${p.x},${p.y}`;
    });
    const mid = projectCoord(pk.points[1][0], pk.points[1][1]);
    return `<polygon points="${pts.join(' ')}" fill="#ddf3e7" opacity="0.85" />
      ${pk.label ? `<text x="${mid.x}" y="${mid.y + 11 * inv}" font-size="${(8 * inv).toFixed(2)}" fill="#2b7a55" font-weight="600">${escapeHtml(pk.label)}</text>` : ''}`;
  }).join('');

  const secRoads = SECONDARY_ROADS.map((ptsArr) => {
    const pts = ptsArr.map(([lat, lng]) => {
      const p = projectCoord(lat, lng);
      return `${p.x},${p.y}`;
    });
    return `<polyline points="${pts.join(' ')}" fill="none" stroke="#ffffff" stroke-width="${(3.2 * inv).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" opacity="0.92" />`;
  }).join('');

  const roadLines = ARTERIAL_ROADS.map((road) => {
    const pts = road.points.map(([lat, lng]) => {
      const p = projectCoord(lat, lng);
      return `${p.x},${p.y}`;
    });
    const mid = projectCoord(road.points[1][0], road.points[1][1]);
    return `<polyline points="${pts.join(' ')}" fill="none" stroke="#cbd5e1" stroke-width="${(8.2 * inv).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" />
      <polyline points="${pts.join(' ')}" fill="none" stroke="#ffffff" stroke-width="${(6.2 * inv).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" />
      <text x="${mid.x}" y="${(mid.y - 5.5 * inv).toFixed(2)}" font-size="${(8.5 * inv).toFixed(2)}" class="map-road-label">${escapeHtml(road.name)}</text>`;
  }).join('');

  const landmarkMarks = LANDMARKS.map((lm) => {
    const p = projectCoord(lm.lat, lm.lng);
    const fs = (8.8 * inv).toFixed(2);
    return `<g class="map-landmark">
      <circle cx="${p.x}" cy="${p.y}" r="${(2.6 * inv).toFixed(2)}" fill="${lm.isStation ? '#2563eb' : '#64748b'}" stroke="#ffffff" stroke-width="${(1.1 * inv).toFixed(2)}" />
      <text x="${p.x}" y="${(p.y + 11.5 * inv).toFixed(2)}" text-anchor="middle" font-size="${fs}" fill="${lm.isStation ? '#1e3a8a' : '#475569'}">${escapeHtml(lm.label)}</text>
    </g>`;
  }).join('');

  const roadsidePins = layers.roadside
    ? roadsideZones
        .filter((z) => !filterByActiveTime || evaluateRoadsideZone(z, pickupTime).allowedNow)
        .map((z) => {
          const p = projectCoord(z.lat, z.lng);
          const sel = selectedPinId === z.id;
          const evalRes = evaluateRoadsideZone(z, pickupTime);
          const half = 9 * inv;
          const fill = evalRes.allowedNow ? '#03b26c' : '#94a3b8';
          return `<g class="map-pin" data-map-pin="roadside:${escapeHtml(z.id)}" tabindex="0" role="button" aria-label="${escapeHtml(z.name)}">
            <rect x="${(p.x - half).toFixed(2)}" y="${(p.y - half).toFixed(2)}" width="${(half * 2).toFixed(2)}" height="${(half * 2).toFixed(2)}" rx="${(5 * inv).toFixed(2)}" fill="${fill}" stroke="${sel ? '#191f28' : '#ffffff'}" stroke-width="${((sel ? 2.4 : 1.4) * inv).toFixed(2)}" />
            <text x="${p.x}" y="${(p.y + 3.4 * inv).toFixed(2)}" text-anchor="middle" fill="#ffffff" font-size="${(9.5 * inv).toFixed(2)}" font-weight="700">허</text>
          </g>`;
        })
        .join('')
    : '';

  const cctvPins = layers.cctv
    ? cctvs
        .filter((c) => !filterByActiveTime || evaluateCctvStatus(c, pickupTime).active)
        .map((c) => {
          const p = projectCoord(c.lat, c.lng);
          const st = evaluateCctvStatus(c, pickupTime);
          const sel = selectedPinId === c.id;
          const color = c.is24h ? '#e11d48' : st.active ? '#f59e0b' : '#94a3b8';
          const fillAlpha = c.is24h ? 'rgba(225,29,72,0.14)' : st.active ? 'rgba(245,158,11,0.12)' : 'rgba(148,163,184,0.10)';
          return `<g class="map-pin" data-map-pin="cctv:${escapeHtml(c.id)}" tabindex="0" role="button" aria-label="${escapeHtml(c.location)}">
            <circle cx="${p.x}" cy="${p.y}" r="${r100}" fill="${fillAlpha}" stroke="${color}" stroke-width="${((sel ? 1.8 : 0.8) * inv).toFixed(2)}" stroke-dasharray="${sel ? 'none' : `${(3 * inv).toFixed(1)} ${(2 * inv).toFixed(1)}`}" pointer-events="none" />
            <circle cx="${p.x}" cy="${p.y}" r="${(8.2 * inv).toFixed(2)}" fill="${color}" stroke="${sel ? '#191f28' : '#ffffff'}" stroke-width="${((sel ? 2.3 : 1.3) * inv).toFixed(2)}" />
            <text x="${p.x}" y="${(p.y + 3 * inv).toFixed(2)}" text-anchor="middle" fill="#ffffff" font-size="${(8 * inv).toFixed(2)}" font-weight="800">${c.is24h ? '24' : 'C'}</text>
          </g>`;
        })
        .join('')
    : '';

  const privateParkingPins = layers.parking
    ? (privateLots || [])
        .filter((lot) => Number.isFinite(lot?.lat) && Number.isFinite(lot?.lng))
        .map((lot) => {
          const p = projectCoord(lot.lat, lot.lng);
          const sel = selectedPinId === lot.id;
          return `<g class="map-pin" data-map-pin="parking:${escapeHtml(lot.id)}" tabindex="0" role="button" aria-label="${escapeHtml(lot.name)}">
            <circle cx="${p.x}" cy="${p.y}" r="${(9.2 * inv).toFixed(2)}" fill="#eab308" stroke="${sel ? '#191f28' : '#ffffff'}" stroke-width="${((sel ? 2.4 : 1.6) * inv).toFixed(2)}" />
            <text x="${p.x}" y="${(p.y + 3.4 * inv).toFixed(2)}" text-anchor="middle" fill="#191f28" font-size="${(9.5 * inv).toFixed(2)}" font-weight="800">민</text>
          </g>`;
        })
        .join('')
    : '';

  const parkingPins = layers.parking
    ? publicLots
        .map((lot) => {
          const p = projectCoord(lot.lat, lot.lng);
          const sel = selectedPinId === lot.id;
          const fill = lot.hasRealtime ? '#1b64da' : '#3182f6';
          return `<g class="map-pin" data-map-pin="parking:${escapeHtml(lot.id)}" tabindex="0" role="button" aria-label="${escapeHtml(lot.name)}">
            <circle cx="${p.x}" cy="${p.y}" r="${(9.8 * inv).toFixed(2)}" fill="${fill}" stroke="${sel ? '#191f28' : '#ffffff'}" stroke-width="${((sel ? 2.4 : 1.6) * inv).toFixed(2)}" />
            <text x="${p.x}" y="${(p.y + 3.6 * inv).toFixed(2)}" text-anchor="middle" fill="#ffffff" font-size="${(10.5 * inv).toFixed(2)}" font-weight="800">P</text>
          </g>`;
        })
        .join('')
    : '';

  const originPin = origin
    ? (() => {
        const p = projectCoord(origin.lat, origin.lng);
        return `<g class="map-origin" aria-label="기준 위치">
          <circle cx="${p.x}" cy="${p.y}" r="${(13.5 * inv).toFixed(2)}" fill="rgba(49,130,246,0.22)" stroke="#3182f6" stroke-width="${(1.2 * inv).toFixed(2)}" />
          <circle cx="${p.x}" cy="${p.y}" r="${(6 * inv).toFixed(2)}" fill="#191f28" stroke="#ffffff" stroke-width="${(2 * inv).toFixed(2)}" />
        </g>`;
      })()
    : '';

  return `<svg viewBox="${viewBox}" class="daechi-svg" preserveAspectRatio="xMidYMid slice" role="img" aria-label="대치동 학원가 단속 CCTV 및 공영주차장 지도">
    <rect x="0" y="0" width="${SVG_W}" height="${SVG_H}" fill="#eef2f6" />
    ${parkPolys}
    ${secRoads}
    ${roadLines}
    ${landmarkMarks}
    ${roadsidePins}
    ${cctvPins}
    ${privateParkingPins}
    ${parkingPins}
    ${originPin}
  </svg>`;
}

export function renderDaechiMap(options) {
  return `
    <div class="map-frame">
      <div class="map-viewport">${renderDaechiSvgMarkup(options)}</div>
      <div class="map-legend">
        <span><i class="dot blue"></i>공영주차장</span>
        <span><i class="dot red"></i>24시간 CCTV (반경 100m)</span>
        <span><i class="dot amber"></i>일반 CCTV</span>
        <span><i class="dot green"></i>길가 허용</span>
        <span><i class="dot dark"></i>기준 위치</span>
      </div>
    </div>
  `;
}

const PIN_DRAG_THRESHOLD_PX = 6;
const PIN_DRAG_SUPPRESS_MS = 400;

function hasExceededDragThreshold(start, x, y) {
  return (
    Boolean(start) &&
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Math.hypot(x - start.x, y - start.y) > PIN_DRAG_THRESHOLD_PX
  );
}

function buildKakaoMarkerDom({ className, text, title, selected = false, onClick, shouldIgnoreClick }) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = `kmap-pin ${className}${selected ? ' is-selected' : ''}`;
  el.textContent = text;
  if (title) el.setAttribute('aria-label', title);

  let downPos = null;
  const markStart = (x, y) => {
    downPos = Number.isFinite(x) && Number.isFinite(y) ? { x, y, moved: false } : null;
  };
  const markMove = (x, y) => {
    if (hasExceededDragThreshold(downPos, x, y)) {
      downPos.moved = true;
    }
  };

  el.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    markStart(e.clientX, e.clientY);
  });
  el.addEventListener('pointermove', (e) => {
    markMove(e.clientX, e.clientY);
  });
  el.addEventListener('pointerup', (e) => {
    markMove(e.clientX, e.clientY);
  });
  el.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches && e.touches.length === 1) {
        markStart(e.touches[0].clientX, e.touches[0].clientY);
      } else if (e.touches && e.touches.length > 1) {
        downPos = { x: 0, y: 0, moved: true };
      }
    },
    { passive: true },
  );
  el.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches && e.touches.length === 1) {
        markMove(e.touches[0].clientX, e.touches[0].clientY);
      } else if (e.touches && e.touches.length > 1 && downPos) {
        downPos.moved = true;
      }
    },
    { passive: true },
  );
  el.addEventListener(
    'touchend',
    (e) => {
      const t = e.changedTouches?.[0];
      if (t) markMove(t.clientX, t.clientY);
    },
    { passive: true },
  );

  el.addEventListener('click', (e) => {
    e.stopPropagation();
    const draggedOnPin =
      Boolean(downPos?.moved) ||
      (e.detail !== 0 && hasExceededDragThreshold(downPos, e.clientX, e.clientY));
    downPos = null;
    if (draggedOnPin || (typeof shouldIgnoreClick === 'function' && shouldIgnoreClick())) return;
    if (typeof onClick === 'function') onClick();
  });
  return el;
}

/**
 * 컨테이너 DOM에 듀얼 엔진(카카오맵 실제 지도 + 확대/이동 SVG 예비 지도)을 마운트한다.
 * - mode: 'explore' (단속 지도 탭) | 'parking' (주차 찾기 탭) | 'picker' (학원 등록 시트 위치 선택기)
 */
export function mountInteractiveMap(
  container,
  {
    mode = 'explore',
    origin,
    publicLots = [],
    privateLots = [],
    cctvs = [],
    roadsideZones = [],
    pickupTime = '21:50',
    layers = { cctv: true, parking: true, roadside: true },
    selectedPinId = null,
    filterByActiveTime = false,
    initialZoom,
    initialKakaoLevel,
    apiKey,
    onSelectPin,
    onCenterChange,
    onLongPressCoord,
    onVisibleCountChange,
  } = {},
) {
  if (!container) return null;

  let destroyed = false;
  let currentOrigin = origin || { lat: 37.4981, lng: 127.0626 };
  let currentPublicLots = Array.isArray(publicLots) ? publicLots : [];
  let currentPrivateLots = Array.isArray(privateLots) ? privateLots : [];
  let currentFilterByActiveTime = Boolean(filterByActiveTime);
  let targetCenter = {
    lat: roundCoord5(currentOrigin.lat),
    lng: roundCoord5(currentOrigin.lng),
  };
  let hasExplicitCenter = true;
  let userHasInteracted = false;
  let programmaticMove = false;
  let programmaticTimer = null;
  let suppressTapUntil = 0;
  let kakaoDragging = false;
  let suppressPinClickUntil = 0;
  let currentLayers = { ...layers };
  let currentSelectedPinId = selectedPinId;
  let currentPickupTime = pickupTime;
  let pickCrosshairVisible = mode === 'picker';

  function markPinDrag(ms = PIN_DRAG_SUPPRESS_MS) {
    suppressPinClickUntil = Math.max(suppressPinClickUntil, Date.now() + Math.max(0, Number(ms) || 0));
  }

  function clearPinDragSuppression() {
    if (!kakaoDragging) {
      suppressPinClickUntil = 0;
    }
  }

  function shouldIgnorePinClick() {
    return kakaoDragging || Date.now() < suppressPinClickUntil;
  }

  function getAutoFitTargets() {
    if (mode === 'parking') {
      return currentPublicLots.length ? currentPublicLots : currentPrivateLots;
    }
    if (mode === 'picker') {
      const list = [];
      if (currentLayers.parking) list.push(...currentPublicLots, ...currentPrivateLots);
      if (currentLayers.cctv) {
        list.push(
          ...(cctvs || []).filter(
            (c) => !currentFilterByActiveTime || evaluateCctvStatus(c, currentPickupTime).active,
          ),
        );
      }
      if (currentLayers.roadside) {
        list.push(
          ...(roadsideZones || []).filter(
            (z) => !currentFilterByActiveTime || evaluateRoadsideZone(z, currentPickupTime).allowedNow,
          ),
        );
      }
      return list;
    }
    return [];
  }

  function getMeasuredBoxSize() {
    const rect =
      typeof container.getBoundingClientRect === 'function'
        ? container.getBoundingClientRect()
        : null;
    const width = rect && rect.width > 0 ? rect.width : 320;
    const height =
      mode === 'picker' ? 196 : mode === 'parking' ? 240 : rect && rect.height > 0 ? rect.height : 310;
    return { width, height };
  }

  const shouldAutoFit = (mode === 'parking' || mode === 'picker') && initialKakaoLevel === undefined;
  const initialBox = getMeasuredBoxSize();
  const autoView = computeInitialMapView({
    origin: currentOrigin,
    targets: getAutoFitTargets(),
    mode,
    containerWidth: initialBox.width,
    containerHeight: initialBox.height,
  });
  const resolvedInitialZoom = Number.isFinite(initialZoom)
    ? initialZoom
    : mode === 'parking' || mode === 'picker'
      ? autoView.svgZoom
      : 1.35;
  const resolvedInitialKakaoLevel = Number.isFinite(initialKakaoLevel)
    ? initialKakaoLevel
    : mode === 'parking' || mode === 'picker'
      ? autoView.kakaoLevel
      : 4;

  let engine = 'loading'; // 'loading' | 'kakao' | 'svg'
  let fallbackReason = '';
  let svgViewport = createSvgViewport({
    centerLat: currentOrigin.lat,
    centerLng: currentOrigin.lng,
    zoom: resolvedInitialZoom,
  });

  function beginProgrammaticMove(durationMs = 320) {
    programmaticMove = true;
    if (programmaticTimer) {
      clearTimeout(programmaticTimer);
      programmaticTimer = null;
    }
    programmaticTimer = setTimeout(() => {
      programmaticTimer = null;
      programmaticMove = false;
    }, durationMs);
  }

  function clearProgrammaticMove() {
    if (programmaticTimer) {
      clearTimeout(programmaticTimer);
      programmaticTimer = null;
    }
    programmaticMove = false;
  }

  function suppressNextTap(ms = 350) {
    suppressTapUntil = Date.now() + Math.max(0, Number(ms) || 0);
  }

  // Kakao Map 인스턴스 및 오버레이 관리
  let kakaoInstance = null;
  let kakaoMap = null;
  let kakaoOverlays = [];
  let kakaoOverlayMeta = [];
  let kakaoCircles = [];

  const shellModeClass = mode === 'picker' ? 'is-picker' : mode === 'parking' ? 'is-parking' : '';
  const legendHtml =
    mode === 'explore'
      ? `<div class="map-legend">
          <span><i class="dot blue"></i>공영주차장</span>
          <span><i class="dot red"></i>24시간 CCTV (100m)</span>
          <span><i class="dot amber"></i>일반 CCTV</span>
          <span><i class="dot green"></i>길가 허용</span>
          <span><i class="dot dark"></i>기준 위치</span>
        </div>`
      : mode === 'parking'
        ? `<div class="map-legend">
            <span><i class="dot blue"></i>공영주차장</span>
            <span><i class="dot kakao"></i>민영주차장</span>
            <span><i class="dot dark"></i>기준 위치</span>
          </div>`
        : '';

  container.innerHTML = `
    <div class="map-shell ${shellModeClass}">
      <div class="map-status-bar" data-map-status></div>
      <div class="map-canvas-wrap">
        <div class="map-kakao-host" data-kakao-host hidden></div>
        <div class="map-svg-host" data-svg-host></div>
        <div class="map-crosshair" data-map-crosshair ${pickCrosshairVisible ? '' : 'hidden'} aria-hidden="true">
          <div class="map-crosshair-pin"></div>
          <div class="map-crosshair-shadow"></div>
        </div>
        <div class="map-controls" role="group" aria-label="지도 확대 축소">
          <button type="button" class="map-ctrl-btn" data-map-zoom="in" aria-label="지도 확대">+</button>
          <button type="button" class="map-ctrl-btn" data-map-zoom="out" aria-label="지도 축소">−</button>
          <button type="button" class="map-ctrl-btn map-ctrl-recenter" data-map-recenter="1" aria-label="기준 위치로 이동" title="기준 위치로">⌖</button>
        </div>
        <div class="map-zoom-badge" data-zoom-badge></div>
        <div class="map-empty-hint" data-map-empty-hint hidden>
          <span>이 확대 범위에 마커 없음</span>
          <button type="button" class="map-empty-zoom-btn" data-map-zoom="out">주변 보기(−)</button>
        </div>
      </div>
      ${legendHtml}
    </div>
  `;

  const statusEl = container.querySelector('[data-map-status]');
  const kakaoHost = container.querySelector('[data-kakao-host]');
  const svgHost = container.querySelector('[data-svg-host]');
  const crosshairEl = container.querySelector('[data-map-crosshair]');
  const zoomBadgeEl = container.querySelector('[data-zoom-badge]');
  const emptyHintEl = container.querySelector('[data-map-empty-hint]');

  function renderStatusBar() {
    if (destroyed || !statusEl) return;
    const info = describeMapStatus(engine, fallbackReason);
    const codeBadge = info.code ? ` <code class="status-code">${escapeHtml(info.code)}</code>` : '';
    const retryBtn = info.showRetry
      ? `<button type="button" class="btn ghost sm" data-map-retry="1">다시 시도</button>`
      : '';
    statusEl.className = `map-status-bar tone-${info.tone}`;
    statusEl.innerHTML = `
      <div class="map-status-text">
        <strong>${escapeHtml(info.text)}${codeBadge}</strong>
        <span>${escapeHtml(info.detail)}</span>
      </div>
      ${retryBtn}
    `;
  }

  function updateZoomBadge() {
    if (destroyed || !zoomBadgeEl) return;
    if (engine === 'kakao' && kakaoMap) {
      const lv = kakaoMap.getLevel();
      zoomBadgeEl.textContent = `확대 Lv.${lv}`;
    } else {
      zoomBadgeEl.textContent = `${svgViewport.zoom.toFixed(1)}x`;
    }
  }

  function emitCenterCoord() {
    if (programmaticMove || typeof onCenterChange !== 'function') return;
    if (engine === 'kakao' && kakaoMap) {
      const c = kakaoMap.getCenter();
      const coord = { lat: roundCoord5(c.getLat()), lng: roundCoord5(c.getLng()) };
      targetCenter = coord;
      hasExplicitCenter = false;
      onCenterChange(coord);
    } else {
      const coord = getSvgCenterCoord(svgViewport);
      targetCenter = coord;
      hasExplicitCenter = false;
      onCenterChange(coord);
    }
  }

  function emitVisibleParkingCount(visible) {
    if (destroyed || typeof onVisibleCountChange !== 'function') return;
    const total = currentPublicLots.length + currentPrivateLots.filter((l) => Number.isFinite(l?.lat) && Number.isFinite(l?.lng)).length;
    onVisibleCountChange({
      visible: Number.isFinite(visible) && visible >= 0 ? Math.min(total, visible) : null,
      total,
    });
  }

  function renderSvg() {
    if (destroyed || !svgHost) return;
    if (emptyHintEl) emptyHintEl.hidden = true;
    const svgOrigin = mode === 'picker' ? targetCenter : currentOrigin;
    svgHost.innerHTML = renderDaechiSvgMarkup({
      origin: svgOrigin,
      publicLots: currentPublicLots,
      privateLots: currentPrivateLots,
      cctvs,
      roadsideZones,
      pickupTime: currentPickupTime,
      layers: currentLayers,
      selectedPinId: currentSelectedPinId,
      viewport: svgViewport,
      filterByActiveTime: currentFilterByActiveTime,
    });
    updateZoomBadge();
    if (mode === 'parking') {
      const box = getMeasuredBoxSize();
      const allLots = [
        ...currentPublicLots,
        ...currentPrivateLots.filter((l) => Number.isFinite(l?.lat) && Number.isFinite(l?.lng)),
      ];
      emitVisibleParkingCount(
        countVisiblePointsInSvgViewport(svgViewport, allLots, {
          containerWidth: box.width,
          containerHeight: box.height,
        }),
      );
    }
  }

  function clearKakaoOverlays() {
    for (const ov of kakaoOverlays) {
      try {
        ov.setMap(null);
      } catch {}
    }
    for (const c of kakaoCircles) {
      try {
        c.setMap(null);
      } catch {}
    }
    kakaoOverlays = [];
    kakaoOverlayMeta = [];
    kakaoCircles = [];
  }

  function syncKakaoOverlaysAfterZoom({ allowRemount = true } = {}) {
    if (destroyed || engine !== 'kakao' || !kakaoMap) return;
    updateZoomBadge();
    for (const ov of kakaoOverlays) {
      try {
        if (typeof ov.getMap === 'function' && ov.getMap() !== kakaoMap) {
          ov.setMap(kakaoMap);
        }
      } catch {}
    }
    for (const circle of kakaoCircles) {
      try {
        if (typeof circle.getMap === 'function' && circle.getMap() !== kakaoMap) {
          circle.setMap(kakaoMap);
        }
      } catch {}
    }

    let inBoundsCount = -1;
    let parkingInBoundsCount = -1;
    if (typeof kakaoMap.getBounds === 'function') {
      try {
        const bounds = kakaoMap.getBounds();
        const sw = bounds?.getSouthWest?.();
        const ne = bounds?.getNorthEast?.();
        if (sw && ne) {
          const minLat = sw.getLat();
          const maxLat = ne.getLat();
          const minLng = sw.getLng();
          const maxLng = ne.getLng();
          inBoundsCount = kakaoOverlayMeta.filter(
            (m) => m.lat >= minLat && m.lat <= maxLat && m.lng >= minLng && m.lng <= maxLng,
          ).length;
          parkingInBoundsCount = kakaoOverlayMeta.filter(
            (m) =>
              (m.kind === 'parking' || m.kind === 'privateParking') &&
              m.lat >= minLat &&
              m.lat <= maxLat &&
              m.lng >= minLng &&
              m.lng <= maxLng,
          ).length;
        }
      } catch {}
    }

    // 확대/축소 후 뷰포트 안에 마커가 있는데 DOM에서 누락된 경우 오버레이를 재부착해 마커 유지
    if (
      allowRemount &&
      inBoundsCount > 0 &&
      kakaoHost &&
      typeof kakaoHost.querySelectorAll === 'function' &&
      kakaoHost.querySelectorAll('.kmap-pin').length === 0
    ) {
      renderKakaoOverlays();
      return;
    }

    if (emptyHintEl) {
      const lv = typeof kakaoMap.getLevel === 'function' ? kakaoMap.getLevel() : 4;
      const shouldShow = kakaoOverlayMeta.length > 0 && inBoundsCount === 0 && lv < 6;
      emptyHintEl.hidden = !shouldShow;
    }

    if (mode === 'parking') {
      emitVisibleParkingCount(parkingInBoundsCount);
    }
  }

  function ensureNearestTargetInKakaoBounds() {
    if (destroyed || !shouldAutoFit || userHasInteracted || engine !== 'kakao' || !kakaoMap) return;
    if (typeof kakaoMap.getBounds !== 'function' || typeof kakaoMap.getLevel !== 'function' || typeof kakaoMap.setLevel !== 'function') {
      return;
    }
    const targets = getAutoFitTargets();
    if (!targets.length) return;
    const center = getCurrentCenter();
    const { nearestTarget } = computeInitialMapView({
      origin: center,
      targets,
      mode,
    });
    if (!nearestTarget) return;

    for (let step = 0; step < 4; step += 1) {
      const bounds = kakaoMap.getBounds();
      const sw = bounds?.getSouthWest?.();
      const ne = bounds?.getNorthEast?.();
      if (!sw || !ne) break;
      const inBounds =
        nearestTarget.lat >= sw.getLat() &&
        nearestTarget.lat <= ne.getLat() &&
        nearestTarget.lng >= sw.getLng() &&
        nearestTarget.lng <= ne.getLng();
      const curLv = kakaoMap.getLevel();
      if (inBounds || curLv >= 7) break;
      beginProgrammaticMove(320);
      kakaoMap.setLevel(curLv + 1);
      if (kakaoInstance && typeof kakaoMap.setCenter === 'function') {
        kakaoMap.setCenter(new kakaoInstance.maps.LatLng(center.lat, center.lng));
      }
    }
  }

  function renderKakaoOverlays() {
    if (destroyed || !kakaoMap || !kakaoInstance) return;
    clearKakaoOverlays();
    const maps = kakaoInstance.maps;

    if (currentLayers.cctv) {
      for (const c of cctvs) {
        const st = evaluateCctvStatus(c, currentPickupTime);
        if (currentFilterByActiveTime && !st.active) continue;
        const sel = currentSelectedPinId === c.id;
        const strokeColor = c.is24h ? '#e11d48' : st.active ? '#f59e0b' : '#94a3b8';
        if (typeof maps.Circle === 'function') {
          const circle = new maps.Circle({
            center: new maps.LatLng(c.lat, c.lng),
            radius: Number(c.radiusMeters) || 100,
            strokeWeight: sel ? 2 : 1,
            strokeColor,
            strokeOpacity: sel ? 0.9 : 0.55,
            strokeStyle: sel ? 'solid' : 'shortdash',
            fillColor: strokeColor,
            fillOpacity: c.is24h ? 0.14 : 0.11,
          });
          circle.setMap(kakaoMap);
          kakaoCircles.push(circle);
        }
        const dom = buildKakaoMarkerDom({
          className: c.is24h ? 'pin-cctv-24' : st.active ? 'pin-cctv-warn' : 'pin-cctv-off',
          text: c.is24h ? '24' : 'C',
          title: c.location,
          selected: sel,
          onClick: () => onSelectPin?.({ kind: 'cctv', id: c.id }),
          shouldIgnoreClick: shouldIgnorePinClick,
        });
        const ov = new maps.CustomOverlay({
          position: new maps.LatLng(c.lat, c.lng),
          content: dom,
          yAnchor: 0.5,
          zIndex: sel ? 18 : 8,
        });
        ov.setMap(kakaoMap);
        kakaoOverlays.push(ov);
        kakaoOverlayMeta.push({ kind: 'cctv', lat: c.lat, lng: c.lng });
      }
    }

    if (currentLayers.roadside) {
      for (const z of roadsideZones) {
        const evalRes = evaluateRoadsideZone(z, currentPickupTime);
        if (currentFilterByActiveTime && !evalRes.allowedNow) continue;
        const sel = currentSelectedPinId === z.id;
        const dom = buildKakaoMarkerDom({
          className: evalRes.allowedNow ? 'pin-roadside' : 'pin-roadside-off',
          text: '허',
          title: z.name,
          selected: sel,
          onClick: () => onSelectPin?.({ kind: 'roadside', id: z.id }),
          shouldIgnoreClick: shouldIgnorePinClick,
        });
        const ov = new maps.CustomOverlay({
          position: new maps.LatLng(z.lat, z.lng),
          content: dom,
          yAnchor: 0.5,
          zIndex: sel ? 19 : 9,
        });
        ov.setMap(kakaoMap);
        kakaoOverlays.push(ov);
        kakaoOverlayMeta.push({ kind: 'roadside', lat: z.lat, lng: z.lng });
      }
    }

    if (currentLayers.parking) {
      for (const lot of currentPrivateLots) {
        if (!Number.isFinite(lot?.lat) || !Number.isFinite(lot?.lng)) continue;
        const sel = currentSelectedPinId === lot.id;
        const dom = buildKakaoMarkerDom({
          className: 'pin-parking-private',
          text: '민',
          title: lot.name,
          selected: sel,
          onClick: () => onSelectPin?.({ kind: 'parking', id: lot.id }),
          shouldIgnoreClick: shouldIgnorePinClick,
        });
        const ov = new maps.CustomOverlay({
          position: new maps.LatLng(lot.lat, lot.lng),
          content: dom,
          yAnchor: 0.5,
          zIndex: sel ? 19 : 11,
        });
        ov.setMap(kakaoMap);
        kakaoOverlays.push(ov);
        kakaoOverlayMeta.push({ kind: 'privateParking', lat: lot.lat, lng: lot.lng });
      }

      for (const lot of currentPublicLots) {
        const sel = currentSelectedPinId === lot.id;
        const dom = buildKakaoMarkerDom({
          className: lot.hasRealtime ? 'pin-parking-rt' : 'pin-parking',
          text: 'P',
          title: lot.name,
          selected: sel,
          onClick: () => onSelectPin?.({ kind: 'parking', id: lot.id }),
          shouldIgnoreClick: shouldIgnorePinClick,
        });
        const ov = new maps.CustomOverlay({
          position: new maps.LatLng(lot.lat, lot.lng),
          content: dom,
          yAnchor: 0.5,
          zIndex: sel ? 20 : 12,
        });
        ov.setMap(kakaoMap);
        kakaoOverlays.push(ov);
        kakaoOverlayMeta.push({ kind: 'parking', lat: lot.lat, lng: lot.lng });
      }
    }

    if (currentOrigin && (mode === 'explore' || mode === 'parking')) {
      const originDom = document.createElement('div');
      originDom.className = 'kmap-origin-dot';
      originDom.setAttribute('aria-label', '기준 위치');
      const ov = new maps.CustomOverlay({
        position: new maps.LatLng(currentOrigin.lat, currentOrigin.lng),
        content: originDom,
        yAnchor: 0.5,
        zIndex: 25,
      });
      ov.setMap(kakaoMap);
      kakaoOverlays.push(ov);
    }

    syncKakaoOverlaysAfterZoom({ allowRemount: false });
  }

  // ---------- SVG 제스처 (드래그 이동, 핀치 줌, 휠 줌, 길게 누르기, 핀 클릭) ----------
  let dragState = null;
  let pinchState = null;
  let longPressTimer = null;

  function clearLongPress() {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  }

  function clientPointToSvgCoord(clientX, clientY) {
    const rect = svgHost.getBoundingClientRect();
    if (!rect.width || !rect.height) return getSvgCenterCoord(svgViewport);
    const rx = (clientX - rect.left) / rect.width;
    const ry = (clientY - rect.top) / rect.height;
    const cur = clampSvgViewport(svgViewport);
    const viewW = SVG_W / cur.zoom;
    const viewH = SVG_H / cur.zoom;
    const svgX = cur.cx - viewW / 2 + rx * viewW;
    const svgY = cur.cy - viewH / 2 + ry * viewH;
    return unprojectSvgPoint(svgX, svgY);
  }

  function startLongPress(clientX, clientY, getCoordFn) {
    clearLongPress();
    if (typeof onLongPressCoord !== 'function') return;
    longPressTimer = setTimeout(() => {
      longPressTimer = null;
      const coord = getCoordFn(clientX, clientY);
      if (coord && Number.isFinite(coord.lat) && Number.isFinite(coord.lng)) {
        onLongPressCoord(coord);
      }
    }, 480);
  }

  svgHost.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    const startedOnPin = Boolean(e.target?.closest?.('[data-map-pin]'));
    clearPinDragSuppression();
    dragState = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: false,
      startedOnPin,
      captured: false,
    };
    if (!startedOnPin) {
      try {
        svgHost.setPointerCapture(e.pointerId);
        dragState.captured = true;
      } catch {}
    }
    if (!startedOnPin || mode === 'picker') {
      startLongPress(e.clientX, e.clientY, clientPointToSvgCoord);
    }
  });

  svgHost.addEventListener('pointermove', (e) => {
    if (!dragState || e.pointerId !== dragState.pointerId || pinchState) return;
    const totalDist = Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY);
    if (totalDist > PIN_DRAG_THRESHOLD_PX) {
      dragState.moved = true;
      markPinDrag();
      clearLongPress();
      if (!dragState.captured) {
        try {
          svgHost.setPointerCapture(e.pointerId);
          dragState.captured = true;
        } catch {}
      }
    }
    if (!dragState.moved) return;
    const rect = svgHost.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dx = (e.clientX - dragState.lastX) / rect.width;
    const dy = (e.clientY - dragState.lastY) / rect.height;
    dragState.lastX = e.clientX;
    dragState.lastY = e.clientY;
    clearProgrammaticMove();
    svgViewport = panSvgViewport(svgViewport, dx, dy);
    targetCenter = getSvgCenterCoord(svgViewport);
    hasExplicitCenter = false;
    renderSvg();
    emitCenterCoord();
  });

  svgHost.addEventListener('pointerup', (e) => {
    clearLongPress();
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const moved =
      dragState.moved ||
      (Number.isFinite(e.clientX) &&
        Number.isFinite(e.clientY) &&
        Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY) > PIN_DRAG_THRESHOLD_PX);
    if (moved) {
      markPinDrag();
    }
    const wasTap = !moved;
    dragState = null;
    if (wasTap && mode === 'picker' && Date.now() >= suppressTapUntil) {
      clearProgrammaticMove();
      const coord = clientPointToSvgCoord(e.clientX, e.clientY);
      svgViewport = createSvgViewport({ centerLat: coord.lat, centerLng: coord.lng, zoom: svgViewport.zoom });
      targetCenter = getSvgCenterCoord(svgViewport);
      hasExplicitCenter = false;
      renderSvg();
      emitCenterCoord();
    }
  });

  svgHost.addEventListener('pointercancel', () => {
    clearLongPress();
    if (dragState?.moved) {
      markPinDrag();
    }
    dragState = null;
  });

  svgHost.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length === 2) {
        clearLongPress();
        markPinDrag();
        dragState = null;
        const [t1, t2] = e.touches;
        pinchState = {
          dist: Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY) || 1,
          midX: (t1.clientX + t2.clientX) / 2,
          midY: (t1.clientY + t2.clientY) / 2,
        };
      }
    },
    { passive: true },
  );

  svgHost.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length === 2 && pinchState) {
        e.preventDefault();
        const [t1, t2] = e.touches;
        const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY) || 1;
        const factor = dist / pinchState.dist;
        const rect = svgHost.getBoundingClientRect();
        const fx = rect.width ? (pinchState.midX - rect.left) / rect.width : 0.5;
        const fy = rect.height ? (pinchState.midY - rect.top) / rect.height : 0.5;
        pinchState.dist = dist;
        clearProgrammaticMove();
        svgViewport = zoomSvgViewport(svgViewport, factor, fx, fy);
        targetCenter = getSvgCenterCoord(svgViewport);
        hasExplicitCenter = false;
        renderSvg();
        emitCenterCoord();
      }
    },
    { passive: false },
  );

  svgHost.addEventListener('touchend', (e) => {
    if (e.touches.length < 2) pinchState = null;
  });

  svgHost.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const rect = svgHost.getBoundingClientRect();
      const fx = rect.width ? (e.clientX - rect.left) / rect.width : 0.5;
      const fy = rect.height ? (e.clientY - rect.top) / rect.height : 0.5;
      const factor = e.deltaY < 0 ? 1.25 : 0.8;
      clearProgrammaticMove();
      svgViewport = zoomSvgViewport(svgViewport, factor, fx, fy);
      targetCenter = getSvgCenterCoord(svgViewport);
      hasExplicitCenter = false;
      renderSvg();
      emitCenterCoord();
    },
    { passive: false },
  );

  svgHost.addEventListener('click', (e) => {
    if (shouldIgnorePinClick()) return;
    const pinEl = e.target.closest('[data-map-pin]');
    if (!pinEl) return;
    const rawPin = String(pinEl.dataset.mapPin || '');
    const sepIdx = rawPin.indexOf(':');
    if (sepIdx <= 0) return;
    const kind = rawPin.slice(0, sepIdx);
    const id = rawPin.slice(sepIdx + 1);
    onSelectPin?.({ kind, id });
  });

  // ---------- +/- 및 리센터 버튼 ----------
  container.addEventListener('click', (e) => {
    const zoomBtn = e.target.closest('[data-map-zoom]');
    if (zoomBtn) {
      userHasInteracted = true;
      const dir = zoomBtn.dataset.mapZoom;
      if (engine === 'kakao' && kakaoMap) {
        const cur = kakaoMap.getLevel();
        const next = dir === 'in' ? Math.max(1, cur - 1) : Math.min(7, cur + 1);
        const anchor =
          hasExplicitCenter && Number.isFinite(targetCenter?.lat) && Number.isFinite(targetCenter?.lng)
            ? { lat: targetCenter.lat, lng: targetCenter.lng }
            : null;
        // 애니메이션 없는 즉시 확대·축소 + programmaticMove 가드로 직전 좌표 복귀 및 마커 누락 방지
        beginProgrammaticMove(320);
        kakaoMap.setLevel(next);
        if (anchor && kakaoInstance && typeof kakaoMap.setCenter === 'function') {
          kakaoMap.setCenter(new kakaoInstance.maps.LatLng(anchor.lat, anchor.lng));
        }
        syncKakaoOverlaysAfterZoom();
      } else {
        const nextZoom = Math.max(
          SVG_MIN_ZOOM,
          Math.min(SVG_MAX_ZOOM, svgViewport.zoom * (dir === 'in' ? 1.4 : 1 / 1.4)),
        );
        if (hasExplicitCenter && Number.isFinite(targetCenter?.lat) && Number.isFinite(targetCenter?.lng)) {
          svgViewport = createSvgViewport({
            centerLat: targetCenter.lat,
            centerLng: targetCenter.lng,
            zoom: nextZoom,
          });
          renderSvg();
        } else {
          clearProgrammaticMove();
          svgViewport = zoomSvgViewport(svgViewport, dir === 'in' ? 1.4 : 1 / 1.4);
          targetCenter = getSvgCenterCoord(svgViewport);
          renderSvg();
          emitCenterCoord();
        }
      }
      return;
    }

    const recenterBtn = e.target.closest('[data-map-recenter]');
    if (recenterBtn) {
      if (mode === 'parking') {
        const box = getMeasuredBoxSize();
        const fit = computeInitialMapView({
          origin: currentOrigin,
          targets: getAutoFitTargets(),
          mode,
          containerWidth: box.width,
          containerHeight: box.height,
        });
        setCenter(currentOrigin.lat, currentOrigin.lng, {
          kakaoLevel: fit.kakaoLevel,
          svgZoom: fit.svgZoom,
        });
      } else {
        setCenter(currentOrigin.lat, currentOrigin.lng);
      }
      if (typeof onCenterChange === 'function') {
        onCenterChange({ lat: roundCoord5(currentOrigin.lat), lng: roundCoord5(currentOrigin.lng) });
      }
      return;
    }

    const retryBtn = e.target.closest('[data-map-retry]');
    if (retryBtn) {
      tryLoadKakaoMap();
    }
  });

  // ---------- 카카오 지도 길게 누르기 및 마커 끌기/탭 구분 지원 ----------
  let kakaoPressStart = null;
  let kakaoPointerGesture = null;
  let kakaoTouchGesture = null;
  function kakaoPointToCoord(clientX, clientY) {
    if (!kakaoMap || !kakaoInstance) return null;
    const rect = kakaoHost.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const proj = kakaoMap.getProjection();
    if (!proj || typeof proj.coordsFromContainerPoint !== 'function') return null;
    const latLng = proj.coordsFromContainerPoint(new kakaoInstance.maps.Point(x, y));
    return {
      lat: roundCoord5(latLng.getLat()),
      lng: roundCoord5(latLng.getLng()),
    };
  }

  kakaoHost.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      clearPinDragSuppression();
      kakaoPointerGesture =
        Number.isFinite(e.clientX) && Number.isFinite(e.clientY)
          ? { pointerId: e.pointerId, x: e.clientX, y: e.clientY, moved: false }
          : null;
      if (e.target?.closest?.('.kmap-pin')) return;
      kakaoPressStart = { x: e.clientX, y: e.clientY };
      startLongPress(e.clientX, e.clientY, kakaoPointToCoord);
    },
    { capture: true },
  );
  kakaoHost.addEventListener(
    'pointermove',
    (e) => {
      if (
        kakaoPointerGesture &&
        (kakaoPointerGesture.pointerId === undefined || e.pointerId === kakaoPointerGesture.pointerId) &&
        hasExceededDragThreshold(kakaoPointerGesture, e.clientX, e.clientY)
      ) {
        kakaoPointerGesture.moved = true;
        markPinDrag();
      }
      if (!kakaoPressStart) return;
      if (Math.hypot(e.clientX - kakaoPressStart.x, e.clientY - kakaoPressStart.y) > 8) {
        clearLongPress();
        kakaoPressStart = null;
      }
    },
    { capture: true },
  );
  kakaoHost.addEventListener(
    'pointerup',
    (e) => {
      if (
        kakaoPointerGesture &&
        (kakaoPointerGesture.pointerId === undefined || e.pointerId === kakaoPointerGesture.pointerId)
      ) {
        if (kakaoPointerGesture.moved || hasExceededDragThreshold(kakaoPointerGesture, e.clientX, e.clientY)) {
          markPinDrag();
        }
        kakaoPointerGesture = null;
      }
      clearLongPress();
      kakaoPressStart = null;
    },
    { capture: true },
  );
  kakaoHost.addEventListener(
    'pointercancel',
    () => {
      if (kakaoPointerGesture?.moved) {
        markPinDrag();
      }
      kakaoPointerGesture = null;
      clearLongPress();
      kakaoPressStart = null;
    },
    { capture: true },
  );
  kakaoHost.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches && e.touches.length >= 2) {
        kakaoTouchGesture = null;
        markPinDrag();
      } else if (e.touches && e.touches.length === 1) {
        clearPinDragSuppression();
        kakaoTouchGesture = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
          moved: false,
        };
      }
    },
    { capture: true, passive: true },
  );
  kakaoHost.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches && e.touches.length >= 2) {
        markPinDrag();
      } else if (kakaoTouchGesture && e.touches && e.touches.length === 1) {
        if (hasExceededDragThreshold(kakaoTouchGesture, e.touches[0].clientX, e.touches[0].clientY)) {
          kakaoTouchGesture.moved = true;
          markPinDrag();
        }
      }
    },
    { capture: true, passive: true },
  );
  kakaoHost.addEventListener(
    'touchend',
    (e) => {
      if (kakaoTouchGesture) {
        const t = e.changedTouches?.[0];
        if (kakaoTouchGesture.moved || (t && hasExceededDragThreshold(kakaoTouchGesture, t.clientX, t.clientY))) {
          markPinDrag();
        }
        kakaoTouchGesture = null;
      }
    },
    { capture: true, passive: true },
  );
  kakaoHost.addEventListener(
    'touchcancel',
    () => {
      if (kakaoTouchGesture?.moved) {
        markPinDrag();
      }
      kakaoTouchGesture = null;
    },
    { capture: true, passive: true },
  );

  // ---------- 카카오 지도 SDK 로드 & 초기화 ----------
  async function tryLoadKakaoMap() {
    const key = getKakaoJsKey(apiKey);
    if (!key) {
      engine = 'svg';
      fallbackReason = 'no-key';
      kakaoHost.hidden = true;
      svgHost.hidden = false;
      renderStatusBar();
      renderSvg();
      return;
    }

    engine = 'loading';
    fallbackReason = '';
    renderStatusBar();

    try {
      const kakao = await loadKakaoMapSdk({ apiKey: key, requireServices: false });
      if (destroyed) return;

      kakaoHost.hidden = false;
      svgHost.hidden = true;

      const center = getCurrentCenter();
      beginProgrammaticMove(320);
      const map = new kakao.maps.Map(kakaoHost, {
        center: new kakao.maps.LatLng(center.lat, center.lng),
        level: resolvedInitialKakaoLevel,
      });
      if (typeof map.setDraggable === 'function') map.setDraggable(true);
      if (typeof map.setZoomable === 'function') map.setZoomable(true);

      kakaoInstance = kakao;
      kakaoMap = map;
      engine = 'kakao';
      fallbackReason = '';

      if (kakao.maps.event && typeof kakao.maps.event.addListener === 'function') {
        kakao.maps.event.addListener(map, 'dragstart', () => {
          kakaoDragging = true;
          markPinDrag();
          userHasInteracted = true;
          clearProgrammaticMove();
          hasExplicitCenter = false;
        });
        kakao.maps.event.addListener(map, 'drag', () => {
          markPinDrag();
        });
        kakao.maps.event.addListener(map, 'dragend', () => {
          kakaoDragging = false;
          markPinDrag();
        });
        kakao.maps.event.addListener(map, 'zoom_changed', () => {
          if (!programmaticMove) userHasInteracted = true;
          syncKakaoOverlaysAfterZoom();
        });
        kakao.maps.event.addListener(map, 'center_changed', () => {
          emitCenterCoord();
        });
        kakao.maps.event.addListener(map, 'idle', () => {
          syncKakaoOverlaysAfterZoom();
          emitCenterCoord();
        });
        if (mode === 'picker') {
          kakao.maps.event.addListener(map, 'click', (mouseEvent) => {
            if (Date.now() < suppressTapUntil) return;
            if (mouseEvent?.latLng) {
              userHasInteracted = true;
              const lat = roundCoord5(mouseEvent.latLng.getLat());
              const lng = roundCoord5(mouseEvent.latLng.getLng());
              setCenter(lat, lng);
              if (typeof onCenterChange === 'function') {
                onCenterChange({ lat, lng });
              }
            }
          });
        }
      }

      renderStatusBar();
      ensureNearestTargetInKakaoBounds();
      renderKakaoOverlays();
      updateZoomBadge();
      // 컨테이너 표시 직후 타일 크기 보정 (초기 center가 아닌 최신 목표 중심으로 유지)
      setTimeout(() => {
        if (!destroyed && kakaoMap && typeof kakaoMap.relayout === 'function') {
          const latest = getCurrentCenter();
          beginProgrammaticMove(250);
          kakaoMap.relayout();
          kakaoMap.setCenter(new kakao.maps.LatLng(latest.lat, latest.lng));
          ensureNearestTargetInKakaoBounds();
          syncKakaoOverlaysAfterZoom();
        }
      }, 60);
    } catch (err) {
      if (destroyed) return;
      engine = 'svg';
      fallbackReason = err?.message || 'map-init-failed';
      kakaoHost.hidden = true;
      svgHost.hidden = false;
      renderStatusBar();
      renderSvg();
    }
  }

  function getCurrentCenter() {
    if (hasExplicitCenter && Number.isFinite(targetCenter?.lat) && Number.isFinite(targetCenter?.lng)) {
      return { lat: targetCenter.lat, lng: targetCenter.lng };
    }
    if (engine === 'kakao' && kakaoMap) {
      const c = kakaoMap.getCenter();
      return { lat: roundCoord5(c.getLat()), lng: roundCoord5(c.getLng()) };
    }
    return getSvgCenterCoord(svgViewport);
  }

  function setCenter(lat, lng, { kakaoLevel, svgZoom } = {}) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const nextLat = roundCoord5(lat);
    const nextLng = roundCoord5(lng);
    targetCenter = { lat: nextLat, lng: nextLng };
    hasExplicitCenter = true;
    beginProgrammaticMove(320);

    svgViewport = createSvgViewport({
      centerLat: nextLat,
      centerLng: nextLng,
      zoom: svgZoom ?? Math.max(svgViewport.zoom, mode === 'picker' ? 1.65 : mode === 'parking' ? 1.3 : 1.6),
    });
    if (engine === 'kakao' && kakaoMap && kakaoInstance) {
      const pos = new kakaoInstance.maps.LatLng(nextLat, nextLng);
      // setLevel 먼저 → 애니메이션 없는 setCenter 순서로 호출해 이동 끊김과 옛 좌표 덮어쓰기를 방지한다.
      if (Number.isFinite(kakaoLevel) && typeof kakaoMap.setLevel === 'function') {
        kakaoMap.setLevel(kakaoLevel);
      }
      if (typeof kakaoMap.setCenter === 'function') {
        kakaoMap.setCenter(pos);
      } else if (typeof kakaoMap.panTo === 'function') {
        kakaoMap.panTo(pos);
      }
      syncKakaoOverlaysAfterZoom();
    } else {
      renderSvg();
    }
  }

  function setCrosshairVisible(visible) {
    pickCrosshairVisible = Boolean(visible);
    if (crosshairEl) crosshairEl.hidden = !pickCrosshairVisible;
    if (typeof onCenterChange === 'function') {
      onCenterChange(getCurrentCenter());
    }
  }

  function update({
    origin: nextOrigin,
    publicLots: nextPublicLots,
    privateLots: nextPrivateLots,
    layers: nextLayers,
    selectedPinId: nextSelectedPinId,
    pickupTime: nextPickupTime,
    filterByActiveTime: nextFilterByActiveTime,
  } = {}) {
    if (nextOrigin) currentOrigin = nextOrigin;
    if (Array.isArray(nextPublicLots)) currentPublicLots = nextPublicLots;
    if (Array.isArray(nextPrivateLots)) currentPrivateLots = nextPrivateLots;
    if (nextLayers) currentLayers = { ...nextLayers };
    if (nextSelectedPinId !== undefined) currentSelectedPinId = nextSelectedPinId;
    if (nextPickupTime) currentPickupTime = nextPickupTime;
    if (nextFilterByActiveTime !== undefined) currentFilterByActiveTime = Boolean(nextFilterByActiveTime);
    if (engine === 'kakao' && kakaoMap) {
      renderKakaoOverlays();
    } else {
      renderSvg();
    }
  }

  function destroy() {
    destroyed = true;
    clearProgrammaticMove();
    clearLongPress();
    clearKakaoOverlays();
    kakaoMap = null;
    kakaoInstance = null;
  }

  // 즉시 예비 SVG 지도를 먼저 렌더링해 빈 화면을 절대 방지한다.
  renderSvg();
  tryLoadKakaoMap();

  return {
    getEngine: () => engine,
    getFallbackReason: () => fallbackReason,
    getCenter: getCurrentCenter,
    getViewport: () => ({ ...svgViewport }),
    getKakaoLevel: () => (engine === 'kakao' && kakaoMap ? kakaoMap.getLevel() : null),
    setCenter,
    suppressNextTap,
    isProgrammaticMoving: () => programmaticMove,
    setCrosshairVisible,
    update,
    destroy,
  };
}
