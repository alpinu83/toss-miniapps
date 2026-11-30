// 앱인토스 연동 공통 모듈: 저장소, 광고(배너·전면형), 뒤로가기.
// 토스 앱 밖(일반 브라우저)에서도 화면이 깨지지 않도록 모든 호출을 안전하게 감싼다.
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

// ---------- 저장소 ----------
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
// 첫 화면에서는 구독하지 않아 기본 동작(미니앱 종료)을 따른다.
// 하위 화면이나 시트가 열렸을 때만 구독해서 한 단계 뒤로 간다.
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

// ---------- 배너 광고 ----------
let bannerInitStarted = false;
export function mountBanner(container) {
  if (!container) return;
  const hide = () => {
    container.hidden = true;
  };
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

// ---------- 전면형 광고 ----------
const COOLDOWN_MS = 3 * 60 * 1000; // 너무 자주 나오지 않도록 3분에 한 번까지만
let interLoaded = false;
let interLoading = false;
let lastShownAt = 0;
let readyListener = null;

// 지금 버튼을 누르면 광고가 나오는 상태인지. 버튼 문구에 미리 표시하는 데 쓴다.
export function interstitialReady() {
  return interLoaded && Date.now() - lastShownAt >= COOLDOWN_MS;
}

// 광고 준비 상태가 바뀔 때(불러옴, 보여 줌, 쿨다운 끝) 호출할 함수를 등록한다.
export function onInterstitialChange(fn) {
  readyListener = fn;
}
function notifyReady() {
  if (readyListener) safe(() => readyListener(interstitialReady()));
}

function interSupported() {
  return safe(() => loadFullScreenAd.isSupported() && showFullScreenAd.isSupported(), false);
}

// 광고를 미리 불러온다. done은 성공·실패와 관계없이 한 번 호출된다.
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
          // 쿨다운 중에 불러왔다면 쿨다운이 끝날 때 다시 알린다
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

// 화면 전환 시점에만 호출한다. allowAd는 버튼에 '광고 보고' 문구가 표시돼 있었는지.
// 문구로 미리 알리지 않은 경우에는 광고를 띄우지 않는다.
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
            go(); // 광고 뒤에서 다음 화면을 미리 띄워 둔다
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

// 앱 시작 시: 전면형을 먼저 불러온 뒤 배너를 붙인다(동시 로드 시 일부 안드로이드 버전 이슈 회피).
export function startAds(bannerContainer) {
  preloadInterstitial(() => mountBanner(bannerContainer));
}

// ---------- 날짜 ----------
export function dayKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDays(d, n) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() + n);
  return x;
}

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
export function dateLabel(d = new Date()) {
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${WEEK[d.getDay()]}요일`;
}
export function weekdayShort(d) {
  return WEEK[d.getDay()];
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
