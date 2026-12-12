// 앱인토스 연동 공통 모듈: 저장소, 광고(배너·전면형), 뒤로가기.
// 토스 앱 밖(일반 브라우저)에서도 화면이 깨지지 않도록 모든 호출을 안전하게 감싼다.
// 인앱 광고는 앱인토스 공식 SDK(TossAds, loadFullScreenAd/showFullScreenAd)만 사용한다.
import {
  Storage,
  TossAds,
  loadFullScreenAd,
  showFullScreenAd,
  graniteEvent,
  isMinVersionSupported,
  Analytics,
  Share,
  Review,
} from '@apps-in-toss/web-framework';
import { AD_IDS } from './ad-ids.js';

const AD_MODE = import.meta.env.VITE_AD_MODE === 'live' ? 'live' : 'test';
const TEST_IDS = {
  banner: 'ait-ad-test-banner-id',
  interstitial: 'ait-ad-test-interstitial-id',
};
// 개발·QR 테스트 중에는 반드시 테스트 ID를 쓴다(운영 ID로 테스트하면 제재 대상).
export const ADS = AD_MODE === 'live' ? AD_IDS : TEST_IDS;

function safe(fn, fallback) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

// ---------- 저장소 (로그인 없이 기기 내부에만 저장) ----------
export async function loadJSON(key, fallback) {
  let raw = null;
  try {
    raw = await Storage.getItem(key);
  } catch {
    raw = safe(() => window.localStorage.getItem(key), null);
  }
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export async function saveJSON(key, value) {
  const raw = JSON.stringify(value);
  try {
    await Storage.setItem(key, raw);
  } catch {
    safe(() => window.localStorage.setItem(key, raw));
  }
}

// ---------- 뒤로가기 ----------
let backUnsub = null;
export function setBackHandler(handler) {
  if (backUnsub) {
    safe(() => backUnsub());
    backUnsub = null;
  }
  if (!handler) return;
  backUnsub = safe(
    () =>
      graniteEvent.addEventListener('backEvent', {
        onEvent: handler,
        onError: () => {},
      }),
    null,
  );
}

// ---------- 배너 광고 (앱인토스 전용) ----------
let bannerInitStarted = false;
export function mountBanner(container) {
  if (!container) return;
  const hide = () => {
    container.hidden = true;
  };
  if (!ADS.banner) return hide();
  const supported = safe(
    () =>
      TossAds.initialize.isSupported() &&
      TossAds.attachBanner.isSupported() &&
      isMinVersionSupported({ android: '5.241.0', ios: '5.241.0' }),
    false,
  );
  if (!supported) return hide();
  const attach = () => {
    container.hidden = false;
    safe(() =>
      TossAds.attachBanner(ADS.banner, container, {
        theme: 'light',
        tone: 'blackAndWhite',
        variant: 'expanded',
        callbacks: {
          onNoFill: hide,
          onAdFailedToRender: hide,
        },
      }),
    );
  };
  if (bannerInitStarted) return attach();
  bannerInitStarted = true;
  safe(() =>
    TossAds.initialize({
      callbacks: {
        onInitialized: attach,
        onInitializationFailed: hide,
      },
    }),
  );
}

// ---------- 전면형 광고 (앱인토스 전용) ----------
// 전면 광고는 앱을 한 번 열 때(실행 1회) 최대 1번만 보여 준다(추천 미니앱 기준, 12/11).
const MAX_INTERSTITIALS_PER_RUN = 1;
let interLoaded = false;
let interLoading = false;
let shownCount = 0;
let readyListener = null;

export function interstitialReady() {
  return interLoaded && shownCount < MAX_INTERSTITIALS_PER_RUN;
}

export function onInterstitialChange(fn) {
  readyListener = fn;
}

function notifyReady() {
  if (readyListener) safe(() => readyListener(interstitialReady()));
}

function interSupported() {
  return Boolean(ADS.interstitial) && safe(() => loadFullScreenAd.isSupported() && showFullScreenAd.isSupported(), false);
}

export function preloadInterstitial(done) {
  let called = false;
  const finish = () => {
    if (called) return;
    called = true;
    if (done) done();
  };
  if (!interSupported() || interLoaded || interLoading || shownCount >= MAX_INTERSTITIALS_PER_RUN) return finish();
  interLoading = true;
  const timer = setTimeout(finish, 8000);
  safe(() =>
    loadFullScreenAd({
      options: { adGroupId: ADS.interstitial },
      onEvent: (event) => {
        if (event.type === 'loaded') {
          interLoaded = true;
          interLoading = false;
          clearTimeout(timer);
          notifyReady();
          finish();
        }
      },
      onError: () => {
        interLoading = false;
        clearTimeout(timer);
        finish();
      },
    }),
  );
}

// 화면 전환 시점에만 호출한다. allowAd는 버튼에 'AD' 안내가 표시돼 있었는지 여부.
export function showInterstitialThen(next, allowAd = true) {
  if (!allowAd || !interstitialReady()) {
    next();
    return;
  }
  interLoaded = false;
  notifyReady();
  let moved = false;
  const go = () => {
    if (moved) return;
    moved = true;
    next();
  };
  try {
    showFullScreenAd({
      options: { adGroupId: ADS.interstitial },
      onEvent: (event) => {
        if (event.type === 'show') {
          shownCount += 1;
          go();
        }
        if (event.type === 'dismissed' || event.type === 'failedToShow') {
          go();
          preloadInterstitial();
        }
      },
      onError: () => {
        go();
        preloadInterstitial();
      },
    });
  } catch {
    go();
  }
}

export function startAds(bannerContainer) {
  preloadInterstitial(() => mountBanner(bannerContainer));
}

// ---------- 분석 이벤트 (콘솔 "핵심 지표"용) ----------
// 개인정보·위치는 넣지 않는다. 미지원 버전·일반 브라우저에서는 조용히 무시.
export function logEvent(name, params = {}) {
  safe(() => {
    const p = Analytics.log({ log_name: name, log_type: 'event', params });
    if (p && typeof p.catch === 'function') p.catch(() => {});
  });
}

// ---------- 리뷰 요청 (핵심 행동 직후 한 번만, 호출 여부는 main에서 저장) ----------
export function canRequestReview() {
  return safe(() => Review.request.isSupported(), false);
}

export async function requestReviewOnce() {
  if (!canRequestReview()) return false;
  try {
    await Review.request();
    return true;
  } catch {
    return false;
  }
}

// ---------- 공유 (이 앱의 화면을 여는 링크) ----------
// 링크는 이 앱(daechi-tuition) 자신만 가리킨다. 다른 미니앱 링크는 만들지 않는다.
const SELF_SCHEME = 'intoss://daechi-tuition';

export async function shareScreen(query, message) {
  const qs = new URLSearchParams(query || {}).toString();
  const deepLink = qs ? `${SELF_SCHEME}?${qs}` : SELF_SCHEME;
  let link = '';
  try {
    link = await Share.createLink({ path: deepLink });
  } catch {
    link = '';
  }
  const text = link ? `${message}\n${link}` : message;
  try {
    await Share.sendMessage({ message: text });
    return true;
  } catch {
    // 토스 앱 밖(개발 미리보기): 기기 공유 또는 복사
    try {
      if (navigator.share) {
        await navigator.share({ text });
        return true;
      }
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
}

// 공유 링크로 들어왔을 때 열 화면 정보(예: ?academy=edu-210)
export function readLaunchParams() {
  return safe(() => {
    const out = {};
    const add = (s) => new URLSearchParams(s).forEach((v, k) => (out[k] = v));
    add(window.location.search || '');
    const h = window.location.hash || '';
    if (h.includes('?')) add(h.slice(h.indexOf('?')));
    return out;
  }, {});
}

export function todayISO(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
