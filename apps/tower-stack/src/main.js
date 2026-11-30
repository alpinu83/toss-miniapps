import './game.css';
import {
  loadJSON,
  saveJSON,
  ensureUserKey,
  haptic,
  tone,
  setSoundOn,
  isSoundOn,
  startAds,
  adReady,
  showAd,
  onAdReadyChange,
  submitScore,
  leaderboardSupported,
  openLeaderboard,
} from './game-platform.js';

// ── 서울 탑 쌓기: 1층 = 3m. 실제 랜드마크 높이를 돌파하며 도감을 모으는 탑 쌓기 ──
const KEY = 'tower-stack:v1';
const FLOOR_M = 3;
const LANDMARKS = [
  { f: 25, name: '아파트 25층', m: 75 },
  { f: 79, name: 'N서울타워', m: 237 },
  { f: 84, name: '63빌딩', m: 250 },
  { f: 185, name: '롯데월드타워', m: 555 },
  { f: 276, name: '부르즈 할리파', m: 828 },
  { f: 649, name: '한라산 정상', m: 1947 },
];
const DAILY_TRIES = 3;

const canvas = document.getElementById('game');
const g = canvas.getContext('2d');
const $ = (id) => document.getElementById(id);

let save = { best: 0, games: 0, sound: true, badges: [], daily: { date: '', tries: 0, best: 0, bonus: 0 } };
let W = 0; // 게임판 폭(넓은 화면에서는 가운데 세로 영역만 사용)
let FW = 0; // 전체 화면 폭
let OX = 0; // 게임판 왼쪽 여백
let H = 0;
let DPR = 1;
let BH = 30;
const PERFECT = 5;

let state = 'menu';
let mode = 'free'; // free | daily
let rng = Math.random;
let stack = [];
let cur = null;
let falling = [];
let sparks = [];
let pops = [];
let stars = [];
let camY = 0;
let combo = 0;
let score = 0;
let continued = false;
let sinceAd = 0;
let hue0 = 200;
let nextGolden = 12;

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
// 오늘의 도전: 날짜로 정해지는 난수 → 모두 같은 패턴
function seeded(seedStr) {
  let h = 2166136261;
  for (const ch of seedStr) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

function resize() {
  DPR = Math.min(2, window.devicePixelRatio || 1);
  FW = window.innerWidth;
  W = Math.min(FW, 540);
  OX = Math.round((FW - W) / 2);
  H = window.innerHeight;
  canvas.width = Math.floor(FW * DPR);
  canvas.height = Math.floor(H * DPR);
  g.setTransform(DPR, 0, 0, DPR, 0, 0);
  BH = Math.max(24, Math.min(36, Math.round(H / 26)));
  stars = Array.from({ length: 80 }, () => ({ x: Math.random(), y: Math.random(), r: Math.random() * 1.4 + 0.3 }));
}
window.addEventListener('resize', resize);

const baseW = () => Math.round(W * 0.62);
const blockColor = (i, l = 58) => `hsl(${(hue0 + i * 6) % 360} 70% ${l}%)`;
const groundY = () => H - Math.max(110, H * 0.16);
const yOf = (i) => groundY() - (i + 1) * BH;
const nextLandmark = (floors) => LANDMARKS.find((l) => l.f > floors) || null;

function speedFor(n) {
  const base = Math.min(W * 0.0105, W * 0.0042 + n * W * 0.00016);
  // 롯데월드타워(185층) 위로는 바람: 속도가 조금씩 흔들림
  return n > 185 ? base * (1 + Math.sin(performance.now() / 400) * 0.18) : base;
}

function newBlock() {
  const top = stack[stack.length - 1];
  const fromLeft = rng() < 0.5;
  const i = stack.length;
  const golden = i === nextGolden;
  if (golden) nextGolden = i + 12 + Math.floor(rng() * 8);
  cur = { w: top.w, x: fromLeft ? -top.w : W, dir: fromLeft ? 1 : -1, i, golden };
}

function reset() {
  rng = mode === 'daily' ? seeded(`daily-${today()}`) : Math.random;
  hue0 = Math.floor(rng() * 360);
  stack = [{ x: (W - baseW()) / 2, w: baseW(), i: 0 }];
  falling = [];
  sparks = [];
  pops = [];
  camY = 0;
  combo = 0;
  score = 0;
  continued = false;
  nextGolden = 10 + Math.floor(rng() * 6);
  newBlock();
  updateHud();
}

function pop(text, sub = '', color = '#fff') {
  pops.push({ text, sub, color, t: 1 });
}

function place() {
  if (state !== 'play' || !cur) return;
  const top = stack[stack.length - 1];
  const delta = cur.x - top.x;
  if (Math.abs(delta) <= PERFECT) {
    combo += 1;
    let w = top.w;
    if (cur.golden) {
      w = baseW(); // 황금 블록을 완벽하게 얹으면 폭이 처음처럼 회복
      pop('황금 복구!', '블록 폭이 처음처럼 넓어졌어요', '#ffd43b');
      haptic('confetti');
    } else if (combo >= 3) w = Math.min(baseW(), w + 6);
    const x = top.x - (w - top.w) / 2;
    stack.push({ x, w, i: cur.i, golden: cur.golden });
    for (let k = 0; k < 14; k += 1) sparks.push({ x: x + Math.random() * w, y: yOf(cur.i), vx: (Math.random() - 0.5) * 3, vy: -Math.random() * 3 - 1, life: 1, c: cur.golden ? '#ffd43b' : '#fff' });
    tone(520 + Math.min(combo, 12) * 60, 0.12, 'triangle', 0.14);
    if (!cur.golden) haptic(combo >= 3 ? 'success' : 'tickMedium');
  } else {
    const overlap = top.w - Math.abs(delta);
    if (overlap <= 0) {
      falling.push({ x: cur.x, w: cur.w, y: yOf(cur.i), vy: 0, i: cur.i });
      cur = null;
      gameOver();
      return;
    }
    combo = 0;
    const x = Math.max(cur.x, top.x);
    stack.push({ x, w: overlap, i: cur.i });
    const cutX = delta > 0 ? x + overlap : cur.x;
    falling.push({ x: cutX, w: cur.w - overlap, y: yOf(cur.i), vy: 0, i: cur.i });
    tone(330 + Math.min(stack.length, 40) * 4, 0.08, 'square', 0.08);
    haptic('tickWeak');
  }
  score = stack.length - 1;
  const passed = LANDMARKS.find((l) => l.f === score);
  if (passed) {
    pop(`${passed.name} 돌파!`, `${passed.m}m`, '#69db7c');
    [0, 1, 2].forEach((k) => setTimeout(() => tone(700 + k * 200, 0.12, 'triangle', 0.15), k * 90));
    haptic('success');
    if (!save.badges.includes(passed.name)) {
      save.badges.push(passed.name);
      saveJSON(KEY, save);
    }
  }
  updateHud();
  newBlock();
}

function updateHud() {
  $('score').textContent = `${score * FLOOR_M}m`;
  const nl = nextLandmark(score);
  $('sub').textContent = nl ? `${score}층 · ${nl.name}까지 ${nl.f - score}층` : `${score}층 · 모든 랜드마크 돌파!`;
}

function gameOver() {
  state = 'over';
  document.body.classList.remove('playing');
  tone(140, 0.35, 'sawtooth', 0.12);
  haptic('error');
  save.games += 1;
  sinceAd += 1;
  let newBest = false;
  if (mode === 'daily') {
    if (score > save.daily.best) {
      save.daily.best = score;
      newBest = true;
    }
  } else if (score > save.best) {
    save.best = score;
    newBest = true;
  }
  if (newBest) submitScore(score * FLOOR_M);
  saveJSON(KEY, save);
  setTimeout(() => showOver(newBest), 450);
}

// ---------- 화면 ----------
function dailyLeft() {
  if (save.daily.date !== today()) save.daily = { date: today(), tries: 0, best: 0, bonus: 0 };
  return DAILY_TRIES + save.daily.bonus - save.daily.tries;
}
function showMenu() {
  state = 'menu';
  document.body.classList.remove('playing');
  $('menu').hidden = false;
  $('over').hidden = true;
  $('menuBest').textContent = save.best ? `최고 기록 ${save.best * FLOOR_M}m (${save.best}층)` : '블록이 겹치는 순간 탭해서 서울 하늘 위로!';
  $('badges').textContent = `랜드마크 도감 ${save.badges.length}/${LANDMARKS.length}${save.badges.length ? ` · ${save.badges.join(', ')}` : ''}`;
  updateDailyButtons();
}
function updateDailyButtons() {
  const left = dailyLeft();
  $('dailyBtn').disabled = left <= 0;
  $('dailyBtn').textContent = left > 0 ? `오늘의 도전 (남은 기회 ${left}번)` : '오늘의 도전 (기회 모두 사용)';
  $('dailyInfo').textContent = `오늘은 모두 같은 블록 패턴이에요.${save.daily.best ? ` 오늘 내 기록 ${save.daily.best * FLOOR_M}m` : ''}`;
  $('moreTry').hidden = !(left <= 0 && adReady('rewarded') && save.daily.bonus < 2);
}
function showOver(newBest) {
  $('over').hidden = false;
  $('overTitle').textContent = mode === 'daily' ? '오늘의 도전 기록' : '이번 기록';
  $('overScore').textContent = `${score * FLOOR_M}m`;
  const nl = nextLandmark(score);
  $('overBest').textContent = newBest ? '새 최고 기록!' : mode === 'daily' ? `오늘 최고 ${save.daily.best * FLOOR_M}m` : `최고 기록 ${save.best * FLOOR_M}m`;
  $('overNext').textContent = nl ? `다음 목표: ${nl.name}(${nl.m}m)까지 ${nl.f - score}층` : '모든 랜드마크를 넘었어요!';
  updateOverButtons();
}
function updateOverButtons() {
  if (state === 'menu') return updateDailyButtons();
  if (state !== 'over') return;
  $('revive').hidden = !(!continued && adReady('rewarded') && score > 0);
  const adNext = sinceAd >= 3 && adReady('interstitial');
  $('retry').dataset.ad = adNext ? '1' : '0';
  const label = mode === 'daily' ? (dailyLeft() > 0 ? `다시 도전 (남은 ${dailyLeft()}번)` : '처음으로') : '다시 하기';
  $('retry').innerHTML = adNext && !(mode === 'daily' && dailyLeft() <= 0) ? `<span class="ad-badge">AD</span>광고 보고 ${label}` : label;
  $('retryHint').textContent = adNext ? '버튼을 누르면 짧은 광고가 나온 뒤 새 게임이 시작돼요.' : '';
  $('rank').hidden = !leaderboardSupported();
}
onAdReadyChange(updateOverButtons);

function start(m = mode) {
  mode = m;
  if (mode === 'daily') {
    if (dailyLeft() <= 0) return showMenu();
    save.daily.tries += 1;
    saveJSON(KEY, save);
  }
  $('menu').hidden = true;
  $('over').hidden = true;
  reset();
  state = 'play';
  document.body.classList.add('playing');
}
function revive() {
  showAd('rewarded', {
    onReward: () => {
      continued = true;
      $('over').hidden = true;
      falling = [];
      newBlock();
      state = 'play';
      document.body.classList.add('playing');
    },
  });
}
function retry() {
  if (mode === 'daily' && dailyLeft() <= 0) return showMenu();
  if ($('retry').dataset.ad === '1') {
    sinceAd = 0;
    showAd('interstitial', { onDone: () => start(mode) });
  } else start(mode);
}
function moreTry() {
  showAd('rewarded', {
    onReward: () => {
      save.daily.bonus += 1;
      saveJSON(KEY, save);
      updateDailyButtons();
    },
  });
}

// ---------- 입력 ----------
canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (state === 'play') place();
});
$('startBtn').addEventListener('click', () => start('free'));
$('dailyBtn').addEventListener('click', () => start('daily'));
$('moreTry').addEventListener('click', moreTry);
$('retry').addEventListener('click', retry);
$('revive').addEventListener('click', revive);
$('rank').addEventListener('click', openLeaderboard);
$('home').addEventListener('click', showMenu);
$('sound').addEventListener('click', () => {
  save.sound = !isSoundOn();
  setSoundOn(save.sound);
  $('sound').textContent = save.sound ? '소리 켬' : '소리 끔';
  saveJSON(KEY, save);
  tone(660, 0.06);
});

// ---------- 그리기 ----------
function sky(floors) {
  // 낮(파랑) → 노을(주황) → 밤 → 우주
  const stops = [
    [0, [205, 70, 62], [200, 60, 82]],
    [80, [25, 75, 55], [270, 45, 35]],
    [185, [230, 55, 16], [250, 50, 8]],
    [276, [250, 60, 6], [270, 70, 3]],
  ];
  let a = stops[0];
  let b = stops[0];
  for (let k = 0; k < stops.length; k += 1) if (floors >= stops[k][0]) {
    a = stops[k];
    b = stops[k + 1] || stops[k];
  }
  const t = b === a ? 0 : Math.min(1, (floors - a[0]) / (b[0] - a[0]));
  const mix = (p, q) => p.map((v, i) => v + (q[i] - v) * t);
  const top = mix(a[1], b[1]);
  const bot = mix(a[2], b[2]);
  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, `hsl(${top[0]} ${top[1]}% ${top[2]}%)`);
  grad.addColorStop(1, `hsl(${bot[0]} ${bot[1]}% ${bot[2]}%)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, FW, H);
  const night = Math.max(0, Math.min(1, (floors - 150) / 60));
  if (night > 0) {
    g.fillStyle = `rgba(255,255,255,${0.8 * night})`;
    for (const s of stars) g.fillRect(s.x * FW, s.y * H, s.r, s.r);
  }
}

function drawBlock(x, y, w, i, alpha = 1, golden = false) {
  g.globalAlpha = alpha;
  g.fillStyle = golden ? '#f5b70a' : blockColor(i);
  g.fillRect(x, y, w, BH);
  g.fillStyle = golden ? '#ffe58a' : blockColor(i, 70);
  g.fillRect(x, y, w, 5);
  g.fillStyle = 'rgba(0,0,0,0.18)';
  g.fillRect(x, y + BH - 4, w, 4);
  // 창문 무늬로 "건물" 느낌
  if (w > 18 && !golden) {
    g.fillStyle = 'rgba(255,255,255,0.22)';
    for (let wx = x + 6; wx < x + w - 8; wx += 14) g.fillRect(wx, y + 10, 6, BH - 18);
  }
  g.globalAlpha = 1;
}

function frame() {
  const top = stack.length - 1;
  const targetCam = Math.max(0, (top + 1) * BH - (groundY() - H * 0.42));
  camY += (targetCam - camY) * 0.12;
  sky(top);

  g.save();
  g.translate(OX, 0);
  g.save();
  g.translate(0, camY);
  g.fillStyle = 'rgba(0,0,0,0.18)';
  g.fillRect(-OX, groundY(), FW, H);
  // 랜드마크 높이 표시선
  g.font = '600 12px sans-serif';
  for (const l of LANDMARKS) {
    const ly = yOf(l.f - 1);
    if (ly + camY < -20 || ly + camY > H + 20) continue;
    const done = top >= l.f;
    g.strokeStyle = done ? 'rgba(105,219,124,0.8)' : 'rgba(255,255,255,0.45)';
    g.setLineDash([6, 6]);
    g.beginPath();
    g.moveTo(0, ly);
    g.lineTo(W, ly);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = done ? '#69db7c' : 'rgba(255,255,255,0.85)';
    g.textAlign = 'right';
    g.fillText(`${l.name} ${l.m}m`, W - 10, ly - 6);
  }
  for (const b of stack) if (yOf(b.i) + camY < H + BH) drawBlock(b.x, yOf(b.i), b.w, b.i, 1, b.golden);
  if (cur && state === 'play') {
    cur.x += cur.dir * speedFor(cur.i);
    if (cur.x + cur.w > W + cur.w * 0.15 && cur.dir > 0) cur.dir = -1;
    if (cur.x < -cur.w * 0.15 && cur.dir < 0) cur.dir = 1;
    drawBlock(cur.x, yOf(cur.i), cur.w, cur.i, 1, cur.golden);
  }
  falling = falling.filter((f) => f.y < -camY + H + 200);
  for (const f of falling) {
    f.vy += 0.6;
    f.y += f.vy;
    drawBlock(f.x, f.y, f.w, f.i, 0.85);
  }
  sparks = sparks.filter((s) => s.life > 0);
  for (const s of sparks) {
    s.x += s.vx;
    s.y += s.vy;
    s.vy += 0.12;
    s.life -= 0.03;
    g.globalAlpha = Math.max(0, s.life);
    g.fillStyle = s.c;
    g.fillRect(s.x, s.y, 3, 3);
  }
  g.globalAlpha = 1;
  g.restore();

  g.textAlign = 'center';
  if (combo >= 2 && state === 'play') {
    g.fillStyle = 'rgba(255,255,255,0.9)';
    g.font = '700 18px sans-serif';
    g.fillText(`완벽 x${combo}`, W / 2, H * 0.3);
  }
  pops = pops.filter((p) => p.t > 0);
  for (const p of pops) {
    p.t -= 0.012;
    g.globalAlpha = Math.min(1, p.t * 2);
    g.fillStyle = p.color;
    g.font = '800 28px sans-serif';
    g.fillText(p.text, W / 2, H * 0.38 - (1 - p.t) * 24);
    if (p.sub) {
      g.fillStyle = '#fff';
      g.font = '600 15px sans-serif';
      g.fillText(p.sub, W / 2, H * 0.38 + 24 - (1 - p.t) * 24);
    }
    g.globalAlpha = 1;
  }
  g.restore();
  requestAnimationFrame(frame);
}

// ---------- 시작 ----------
(async () => {
  resize();
  const loaded = await loadJSON(KEY, {});
  save = { ...save, ...loaded, badges: Array.isArray(loaded.badges) ? loaded.badges : [], daily: loaded.daily && typeof loaded.daily === 'object' ? loaded.daily : save.daily };
  setSoundOn(save.sound !== false);
  $('sound').textContent = save.sound !== false ? '소리 켬' : '소리 끔';
  await ensureUserKey(`${KEY}:user`);
  reset();
  showMenu();
  requestAnimationFrame(frame);
  startAds($('ad-banner'));
})();
