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
const COOLDOWN_MS = 3 * 60 * 1000;
let interLoaded = false;
let interLoading = false;
let lastShownAt = 0;
let readyListener = null;

export function interstitialReady() {
  return interLoaded && Date.now() - lastShownAt >= COOLDOWN_MS;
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
  if (!interSupported() || interLoaded || interLoading) return finish();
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
          const wait = COOLDOWN_MS - (Date.now() - lastShownAt);
          if (wait > 0) setTimeout(notifyReady, wait + 50);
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
          lastShownAt = Date.now();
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

export function todayISO(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
