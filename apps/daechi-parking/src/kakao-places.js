// 카카오 지도 JavaScript SDK services.Places categorySearch('PK6') 실시간 호출 모듈.
//
// 정책 준수 (카카오 DevTalk 12/2 답변):
// 1. 검색 결과(장소명·주소·좌표 등)는 로컬 스토리지·DB에 저장하지 않고 화면 세션 메모리에만 유지한다.
// 2. 즐겨찾기에는 오직 장소 ID(placeId)와 place_url만 저장한다(src/store.js에서 강제).
// 3. KAKAO_JS_KEY 환경변수가 비어 있으면 SDK를 로드하지 않고 조용히 민영 목록만 숨긴다.

/* global __KAKAO_JS_KEY__ */

let sdkPromise = null;
const KAKAO_SDK_TIMEOUT_MS = 10000;

export function getKakaoJsKey(overrideKey) {
  if (typeof overrideKey === 'string') return overrideKey.trim();
  if (typeof __KAKAO_JS_KEY__ === 'string') return __KAKAO_JS_KEY__.trim();
  return '';
}

export function hasKakaoKey(overrideKey) {
  return Boolean(getKakaoJsKey(overrideKey));
}

function loadKakaoSdk(key) {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('no-dom'));
  }
  if (window.kakao?.maps?.services?.Places) {
    return Promise.resolve(window.kakao);
  }
  if (sdkPromise) return sdkPromise;

  sdkPromise = new Promise((resolve, reject) => {
    let settled = false;
    const finishResolve = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };
    const finishReject = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sdkPromise = null;
      reject(err);
    };
    const timer = setTimeout(() => {
      finishReject(new Error('kakao-sdk-timeout'));
    }, KAKAO_SDK_TIMEOUT_MS);

    const script = document.createElement('script');
    script.async = true;
    script.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(key)}&libraries=services&autoload=false`;
    script.onload = () => {
      if (!window.kakao?.maps?.load) {
        finishReject(new Error('kakao-sdk-unavailable'));
        return;
      }
      window.kakao.maps.load(() => {
        if (window.kakao?.maps?.services?.Places) {
          finishResolve(window.kakao);
        } else {
          finishReject(new Error('kakao-services-unavailable'));
        }
      });
    };
    script.onerror = () => {
      finishReject(new Error('kakao-sdk-load-failed'));
    };
    document.head.appendChild(script);
  });

  return sdkPromise;
}

/**
 * 학원 좌표 기준 반경 500m 내 민영 주차장(PK6)을 실시간 조회한다.
 * - 키가 없으면 { status: 'no-key', items: [] }를 반환하며 앱은 정상 동작한다.
 * - 결과는 절대 영구 저장하지 않는다.
 */
export async function searchPrivateParkingKakao({ lat, lng, radius = 500, apiKey } = {}) {
  const key = getKakaoJsKey(apiKey);
  if (!key) {
    return { status: 'no-key', items: [] };
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { status: 'invalid-coords', items: [] };
  }

  try {
    const kakao = await loadKakaoSdk(key);
    const places = new kakao.maps.services.Places();
    return await new Promise((resolve) => {
      places.categorySearch(
        'PK6',
        (data, status) => {
          const OK = kakao.maps.services.Status.OK;
          const ZERO = kakao.maps.services.Status.ZERO_RESULT;
          if (status === OK && Array.isArray(data)) {
            const items = data.map((p) => ({
              placeId: String(p.id || ''),
              name: String(p.place_name || ''),
              address: String(p.address_name || ''),
              roadAddress: String(p.road_address_name || ''),
              phone: String(p.phone || ''),
              placeUrl: String(p.place_url || ''),
              lat: Number(p.y),
              lng: Number(p.x),
              distance: Number(p.distance) || 0,
            }));
            resolve({ status: 'ok', items });
          } else if (status === ZERO) {
            resolve({ status: 'empty', items: [] });
          } else {
            resolve({ status: 'error', items: [] });
          }
        },
        {
          x: lng,
          y: lat,
          radius: Math.min(500, Math.max(100, Number(radius) || 500)),
          sort: kakao.maps.services.SortBy?.DISTANCE,
        },
      );
    });
  } catch {
    return { status: 'error', items: [] };
  }
}
