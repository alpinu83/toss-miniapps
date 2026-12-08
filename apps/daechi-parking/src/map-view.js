// 대치동 학원가 인터랙티브 SVG 지도 (외부 지도 키 없이도 100% 즉시 렌더링)
// 공영주차장(P), 단속 CCTV(24시간/일반 + 100m 반경), 길가 허용 구역, 내 학원 위치를 위경도 투영으로 표시한다.
import { escapeHtml } from './platform.js';
import { evaluateCctvStatus } from './parking-logic.js';

const BOUNDS = {
  minLat: 37.4928,
  maxLat: 37.5052,
  minLng: 127.0508,
  maxLng: 127.0752,
};

const W = 400;
const H = 290;

export function projectCoord(lat, lng) {
  const x = ((lng - BOUNDS.minLng) / (BOUNDS.maxLng - BOUNDS.minLng)) * W;
  const y = ((BOUNDS.maxLat - lat) / (BOUNDS.maxLat - BOUNDS.minLat)) * H;
  return {
    x: Math.max(14, Math.min(W - 14, Math.round(x * 10) / 10)),
    y: Math.max(14, Math.min(H - 14, Math.round(y * 10) / 10)),
  };
}

// 100m를 대치동 위도(37.5도) 기준 SVG 픽셀 반경으로 근사 변환
function metersToSvgRadius(meters) {
  const latSpanMeters = (BOUNDS.maxLat - BOUNDS.minLat) * 111000;
  return Math.max(8, Math.round((meters / latSpanMeters) * H * 10) / 10);
}

const ROADS = [
  // 도곡로 (한티역 -> 은마사거리 -> 학여울 방면)
  { name: '도곡로', points: [[37.4960, 127.0510], [37.4981, 127.0626], [37.4995, 127.0745]] },
  // 남부순환로 (대치역 -> 학여울역)
  { name: '남부순환로', points: [[37.4936, 127.0515], [37.4946, 127.0636], [37.4967, 127.0748]] },
  // 선릉로 (한티역 남북)
  { name: '선릉로', points: [[37.5048, 127.0515], [37.4962, 127.0529], [37.4930, 127.0537]] },
  // 삼성로 (대치사거리 -> 은마사거리 -> 대치역)
  { name: '삼성로', points: [[37.5048, 127.0598], [37.4981, 127.0626], [37.4932, 127.0642]] },
  // 영동대로 (동측 남북)
  { name: '영동대로', points: [[37.5048, 127.0690], [37.4967, 127.0706], [37.4930, 127.0718]] },
];

const LANDMARKS = [
  { label: '한티역', lat: 37.4962, lng: 127.0529 },
  { label: '은마사거리', lat: 37.4981, lng: 127.0626 },
  { label: '대치역', lat: 37.4946, lng: 127.0636 },
  { label: '대치사거리', lat: 37.5038, lng: 127.0604 },
  { label: '학여울역', lat: 37.4967, lng: 127.0706 },
];

export function renderDaechiMap({
  origin,
  publicLots = [],
  cctvs = [],
  roadsideZones = [],
  pickupTime = '21:50',
  layers = { cctv: true, parking: true, roadside: true },
  selectedPinId = null,
}) {
  const r100 = metersToSvgRadius(100);

  const roadLines = ROADS.map((road) => {
    const pts = road.points.map(([lat, lng]) => {
      const p = projectCoord(lat, lng);
      return `${p.x},${p.y}`;
    });
    const mid = projectCoord(road.points[1][0], road.points[1][1]);
    return `<polyline points="${pts.join(' ')}" fill="none" stroke="#dce3ec" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" />
      <text x="${mid.x}" y="${mid.y - 6}" class="map-road-label">${escapeHtml(road.name)}</text>`;
  }).join('');

  const landmarkMarks = LANDMARKS.map((lm) => {
    const p = projectCoord(lm.lat, lm.lng);
    return `<g class="map-landmark">
      <circle cx="${p.x}" cy="${p.y}" r="2.5" fill="#8b95a1" />
      <text x="${p.x}" y="${p.y + 12}" text-anchor="middle">${escapeHtml(lm.label)}</text>
    </g>`;
  }).join('');

  const roadsidePins = layers.roadside
    ? roadsideZones
        .map((z) => {
          const p = projectCoord(z.lat, z.lng);
          const sel = selectedPinId === z.id;
          return `<g class="map-pin" data-map-pin="roadside:${escapeHtml(z.id)}" tabindex="0" role="button" aria-label="${escapeHtml(z.name)}">
            <rect x="${p.x - 10}" y="${p.y - 10}" width="20" height="20" rx="6" fill="#03b26c" stroke="${sel ? '#191f28' : '#ffffff'}" stroke-width="${sel ? 2.5 : 1.5}" />
            <text x="${p.x}" y="${p.y + 4}" text-anchor="middle" fill="#ffffff" font-size="10" font-weight="700">허</text>
          </g>`;
        })
        .join('')
    : '';

  const cctvPins = layers.cctv
    ? cctvs
        .map((c) => {
          const p = projectCoord(c.lat, c.lng);
          const st = evaluateCctvStatus(c, pickupTime);
          const sel = selectedPinId === c.id;
          const color = c.is24h ? '#e11d48' : st.active ? '#f59e0b' : '#94a3b8';
          const fillAlpha = c.is24h ? 'rgba(225,29,72,0.16)' : st.active ? 'rgba(245,158,11,0.14)' : 'rgba(148,163,184,0.12)';
          return `<g class="map-pin" data-map-pin="cctv:${escapeHtml(c.id)}" tabindex="0" role="button" aria-label="${escapeHtml(c.location)}">
            <circle cx="${p.x}" cy="${p.y}" r="${r100}" fill="${fillAlpha}" stroke="${color}" stroke-width="${sel ? 1.8 : 0.8}" stroke-dasharray="${sel ? 'none' : '3 2'}" />
            <circle cx="${p.x}" cy="${p.y}" r="9" fill="${color}" stroke="${sel ? '#191f28' : '#ffffff'}" stroke-width="${sel ? 2.5 : 1.5}" />
            <text x="${p.x}" y="${p.y + 3.5}" text-anchor="middle" fill="#ffffff" font-size="8.5" font-weight="800">${c.is24h ? '24' : 'C'}</text>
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
            <circle cx="${p.x}" cy="${p.y}" r="10.5" fill="${fill}" stroke="${sel ? '#191f28' : '#ffffff'}" stroke-width="${sel ? 2.5 : 1.8}" />
            <text x="${p.x}" y="${p.y + 4}" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="800">P</text>
          </g>`;
        })
        .join('')
    : '';

  const originPin = origin
    ? (() => {
        const p = projectCoord(origin.lat, origin.lng);
        return `<g class="map-origin" aria-label="내 학원 기준 위치">
          <circle cx="${p.x}" cy="${p.y}" r="13" fill="rgba(49,130,246,0.18)" />
          <circle cx="${p.x}" cy="${p.y}" r="6" fill="#191f28" stroke="#ffffff" stroke-width="2" />
        </g>`;
      })()
    : '';

  return `
    <div class="map-frame">
      <svg viewBox="0 0 ${W} ${H}" class="daechi-svg" role="img" aria-label="대치동 학원가 단속 CCTV 및 공영주차장 지도">
        <rect x="0" y="0" width="${W}" height="${H}" rx="14" fill="#f6f8fb" />
        <g opacity="0.5">
          <line x1="0" y1="72" x2="${W}" y2="72" stroke="#edf1f5" stroke-width="1" />
          <line x1="0" y1="145" x2="${W}" y2="145" stroke="#edf1f5" stroke-width="1" />
          <line x1="0" y1="218" x2="${W}" y2="218" stroke="#edf1f5" stroke-width="1" />
          <line x1="100" y1="0" x2="100" y2="${H}" stroke="#edf1f5" stroke-width="1" />
          <line x1="200" y1="0" x2="200" y2="${H}" stroke="#edf1f5" stroke-width="1" />
          <line x1="300" y1="0" x2="300" y2="${H}" stroke="#edf1f5" stroke-width="1" />
        </g>
        ${roadLines}
        ${landmarkMarks}
        ${roadsidePins}
        ${cctvPins}
        ${parkingPins}
        ${originPin}
      </svg>
      <div class="map-legend">
        <span><i class="dot blue"></i>공영주차장</span>
        <span><i class="dot red"></i>24시간 CCTV (반경 100m)</span>
        <span><i class="dot amber"></i>일반 CCTV</span>
        <span><i class="dot green"></i>길가 허용</span>
        <span><i class="dot dark"></i>내 학원</span>
      </div>
    </div>
  `;
}
