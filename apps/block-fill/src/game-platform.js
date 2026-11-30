// 앱인토스 게임 공통 모듈: 저장소 · 사용자 식별키 · 종료 확인 · 사운드 · 햅틱 · 광고(배너/전면/보상형) · 리더보드.
// 토스 앱 밖(미리보기 브라우저)에서도 게임이 돌아가도록 모든 호출을 안전하게 감싼다.
import {
  Storage,
  TossAds,
  loadFullScreenAd,
  showFullScreenAd,
  graniteEvent,
  closeView,
  getUserKeyForGame,
  generateHapticFeedback,
  submitGameCenterLeaderBoardScore,
  openGameCenterLeaderboard,
  isMinVersionSupported,
} from '@apps-in-toss/web-framework';
import { AD_IDS } from './ad-ids.js';

const LIVE = import.meta.env.VITE_AD_MODE === 'live';
// 개발·QR 테스트는 반드시 테스트 ID (운영 ID로 테스트하면 제재 대상)
export const ADS = LIVE
  ? AD_IDS
  : { banner: 'ait-ad-test-banner-id', interstitial: 'ait-ad-test-interstitial-id', rewarded: 'ait-ad-test-rewarded-id' };

const safe = (fn, fb) => {
  try {
    return fn();
  } catch {
    return fb;
  }
};

// ---------- 저장 ----------
export async function loadJSON(key, fallback) {
  let raw = null;
  try {
    raw = await Storage.getItem(key);
  } catch {
    raw = safe(() => localStorage.getItem(key), null);
  }
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
export async function saveJSON(key, value) {
  const raw = JSON.stringify(value);
  try {
    await Storage.setItem(key, raw);
  } catch {
    safe(() => localStorage.setItem(key, raw));
  }
}

// ---------- 사용자 식별키 (게임 출시 필수: 확인·저장 후 시작) ----------
export async function ensureUserKey(storeKey) {
  const saved = await loadJSON(storeKey, null);
  if (saved?.key) return saved.key;
  let key = null;
  try {
    if (getUserKeyForGame.isSupported()) {
      const res = await getUserKeyForGame();
      if (res && typeof res === 'object' && res.hash) key = String(res.hash);
      else if (res && typeof res === 'object') key = String(res.key || res.userKey || res.anonymousKey || '') || null;
    }
  } catch {
    key = null;
  }
  if (!key) key = `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  await saveJSON(storeKey, { key, at: Date.now() });
  return key;
}

// ---------- 햅틱 ----------
export function haptic(type = 'tickWeak') {
  safe(() => generateHapticFeedback({ type }).catch(() => {}));
}

// ---------- 사운드 (WebAudio 합성음, 파일 없음) ----------
let ctx = null;
let soundOn = true;
export function setSoundOn(on) {
  soundOn = on;
  if (!on && ctx) safe(() => ctx.suspend());
  if (on && ctx && document.visibilityState === 'visible') safe(() => ctx.resume());
}
export function isSoundOn() {
  return soundOn;
}
function audio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended' && soundOn && document.visibilityState === 'visible') safe(() => ctx.resume());
  return ctx;
}
export function tone(freq = 440, dur = 0.08, type = 'sine', vol = 0.12) {
  if (!soundOn || document.visibilityState !== 'visible') return;
  const a = audio();
  if (!a) return;
  safe(() => {
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(vol, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur);
    o.connect(g).connect(a.destination);
    o.start();
    o.stop(a.currentTime + dur + 0.02);
  });
}
// 백그라운드로 가면 즉시 소리 정지, 돌아오면 다시 재생 가능 상태로
document.addEventListener('visibilitychange', () => {
  if (!ctx) return;
  if (document.visibilityState === 'hidden') safe(() => ctx.suspend());
  else if (soundOn) safe(() => ctx.resume());
});

// ---------- 종료 확인 모달 (게임 출시 필수) ----------
let exitModalOpen = false;
export function confirmExit(onStay) {
  if (exitModalOpen) return;
  exitModalOpen = true;
  const el = document.createElement('div');
  el.className = 'modal-backdrop';
  el.innerHTML = `<div class="modal" role="dialog" aria-modal="true">
      <h2>게임을 종료할까요?</h2>
      <p>지금 기록은 저장돼요.</p>
      <div class="modal-actions">
        <button type="button" class="btn ghost" data-x="stay">계속하기</button>
        <button type="button" class="btn primary" data-x="exit">종료하기</button>
      </div></div>`;
  document.body.appendChild(el);
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-x]');
    if (!b && e.target !== el) return;
    const exit = b?.dataset.x === 'exit';
    el.remove();
    exitModalOpen = false;
    if (exit) safe(() => closeView().catch(() => window.history.back()), null);
    else if (onStay) onStay();
  });
}
let backHandler = null;
/** 뒤로가기: 열린 화면이 있으면 그걸 닫고(handler가 true 반환), 아니면 종료 확인 모달 */
export function setBackHandler(fn) {
  backHandler = fn;
}
safe(() =>
  graniteEvent.addEventListener('backEvent', {
    onEvent: () => {
      if (exitModalOpen) return;
      if (backHandler && backHandler() === true) return;
      confirmExit();
    },
    onError: () => {},
  }),
);

// ---------- 배너 (상단 또는 하단에만) ----------
let bannerStarted = false;
export function mountBanner(container) {
  if (!container) return;
  const hide = () => {
    container.hidden = true;
  };
  const ok = safe(() => TossAds.initialize.isSupported() && TossAds.attachBanner.isSupported() && isMinVersionSupported({ android: '5.241.0', ios: '5.241.0' }), false);
  if (!ok) return hide();
  const attach = () => {
    container.hidden = false;
    safe(() => TossAds.attachBanner(ADS.banner, container, { theme: 'dark', tone: 'blackAndWhite', variant: 'expanded', callbacks: { onNoFill: hide, onAdFailedToRender: hide } }));
  };
  if (bannerStarted) return attach();
  bannerStarted = true;
  safe(() => TossAds.initialize({ callbacks: { onInitialized: attach, onInitializationFailed: hide } }));
}

// ---------- 전면형 · 보상형 (미리 로드, 순서대로) ----------
const slots = {
  interstitial: { loaded: false, loading: false },
  rewarded: { loaded: false, loading: false },
};
const fullSupported = () => safe(() => loadFullScreenAd.isSupported() && showFullScreenAd.isSupported(), false);
let readyListener = null;
export function onAdReadyChange(fn) {
  readyListener = fn;
}
const notify = () => readyListener && safe(() => readyListener());

export function preload(kind, done) {
  const s = slots[kind];
  let called = false;
  const finish = () => {
    if (!called) {
      called = true;
      if (done) done();
    }
  };
  if (!fullSupported() || s.loaded || s.loading) return finish();
  s.loading = true;
  const timer = setTimeout(finish, 8000);
  safe(() =>
    loadFullScreenAd({
      options: { adGroupId: ADS[kind] },
      onEvent: (e) => {
        if (e.type === 'loaded') {
          s.loaded = true;
          s.loading = false;
          clearTimeout(timer);
          notify();
          finish();
        }
      },
      onError: () => {
        s.loading = false;
        clearTimeout(timer);
        finish();
      },
    }),
  );
}
export function adReady(kind) {
  return slots[kind].loaded;
}

/** 광고 재생: 소리를 멈추고, 끝나면 다시 켬. 보상형은 끝까지 본 경우에만 onReward */
export function showAd(kind, { onReward, onDone } = {}) {
  const s = slots[kind];
  const finish = (() => {
    let d = false;
    return () => {
      if (d) return;
      d = true;
      if (ctx && soundOn) safe(() => ctx.resume());
      if (onDone) onDone();
      preload(kind);
    };
  })();
  if (!s.loaded) return finish();
  s.loaded = false;
  notify();
  if (ctx) safe(() => ctx.suspend());
  try {
    showFullScreenAd({
      options: { adGroupId: ADS[kind] },
      onEvent: (e) => {
        if (e.type === 'userEarnedReward' && onReward) onReward();
        if (e.type === 'dismissed' || e.type === 'failedToShow') finish();
      },
      onError: () => finish(),
    });
  } catch {
    finish();
  }
}

/** 시작 시: 전면형 → 보상형 → 배너 순서로 하나씩 (동시 로드 시 일부 안드로이드 이슈 회피) */
export function startAds(bannerEl) {
  preload('interstitial', () => preload('rewarded', () => mountBanner(bannerEl)));
}

// ---------- 리더보드 (콘솔에서 게임 센터를 켠 경우에만 동작) ----------
export function submitScore(score) {
  safe(() => {
    if (submitGameCenterLeaderBoardScore.isSupported()) submitGameCenterLeaderBoardScore({ score: String(score) }).catch(() => {});
  });
}
export function leaderboardSupported() {
  return safe(() => openGameCenterLeaderboard.isSupported(), false);
}
export function openLeaderboard() {
  safe(() => openGameCenterLeaderboard().catch(() => {}));
}
