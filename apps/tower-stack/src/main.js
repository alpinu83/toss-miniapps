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

const KEY = 'tower-stack:v1';
const canvas = document.getElementById('game');
const g = canvas.getContext('2d');
const $ = (id) => document.getElementById(id);

let save = { best: 0, games: 0, sound: true };
let W = 0;
let H = 0;
let DPR = 1;
let BH = 30; // 블록 높이
const PERFECT = 5; // 이 픽셀 이내면 "완벽"

let state = 'menu';
let stack = [];
let cur = null;
let falling = [];
let sparks = [];
let camY = 0;
let combo = 0;
let score = 0;
let continued = false;
let sinceAd = 0;
let hue0 = Math.floor(Math.random() * 360);

function resize() {
  DPR = Math.min(2, window.devicePixelRatio || 1);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.floor(W * DPR);
  canvas.height = Math.floor(H * DPR);
  g.setTransform(DPR, 0, 0, DPR, 0, 0);
  BH = Math.max(24, Math.min(36, Math.round(H / 26)));
}
window.addEventListener('resize', resize);

const baseW = () => Math.round(W * 0.62);
const blockColor = (i, l = 58) => `hsl(${(hue0 + i * 6) % 360} 70% ${l}%)`;
const groundY = () => H - Math.max(110, H * 0.16);
const yOf = (i) => groundY() - (i + 1) * BH;

function speedFor(n) {
  return Math.min(W * 0.0105, W * 0.0042 + n * W * 0.00016); // 층이 오를수록 빨라짐
}

function newBlock() {
  const top = stack[stack.length - 1];
  const fromLeft = stack.length % 2 === 0;
  cur = { w: top.w, x: fromLeft ? -top.w : W, dir: fromLeft ? 1 : -1, i: stack.length };
}

function reset() {
  stack = [{ x: (W - baseW()) / 2, w: baseW(), i: 0 }];
  falling = [];
  sparks = [];
  camY = 0;
  combo = 0;
  score = 0;
  continued = false;
  hue0 = Math.floor(Math.random() * 360);
  newBlock();
}

function place() {
  if (state !== 'play' || !cur) return;
  const top = stack[stack.length - 1];
  const delta = cur.x - top.x;
  if (Math.abs(delta) <= PERFECT) {
    combo += 1;
    let w = top.w;
    if (combo >= 3) w = Math.min(baseW(), w + 6); // 연속 완벽이면 조금씩 다시 넓어짐
    const x = top.x - (w - top.w) / 2;
    stack.push({ x, w, i: cur.i });
    for (let k = 0; k < 14; k += 1) sparks.push({ x: x + Math.random() * w, y: yOf(cur.i), vx: (Math.random() - 0.5) * 3, vy: -Math.random() * 3 - 1, life: 1 });
    tone(520 + Math.min(combo, 12) * 60, 0.12, 'triangle', 0.14);
    haptic(combo >= 3 ? 'success' : 'tickMedium');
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
  $('score').textContent = score;
  newBlock();
}

function gameOver() {
  state = 'over';
  document.body.classList.remove('playing');
  tone(140, 0.35, 'sawtooth', 0.12);
  haptic('error');
  save.games += 1;
  sinceAd += 1;
  const newBest = score > save.best;
  if (newBest) {
    save.best = score;
    submitScore(score);
  }
  saveJSON(KEY, save);
  setTimeout(() => showOver(newBest), 450);
}

// ---------- 화면 ----------
function showMenu() {
  state = 'menu';
  document.body.classList.remove('playing');
  $('menu').hidden = false;
  $('over').hidden = true;
  $('menuBest').textContent = save.best ? `최고 기록 ${save.best}층` : '블록이 겹치는 순간 탭하세요';
  $('ad-banner').dataset.show = '1';
}
function showOver(newBest) {
  $('over').hidden = false;
  $('overScore').textContent = score;
  $('overBest').textContent = newBest ? '새 최고 기록!' : `최고 기록 ${save.best}층`;
  updateOverButtons();
}
function updateOverButtons() {
  if (state !== 'over') return;
  const canRevive = !continued && adReady('rewarded') && score > 0;
  $('revive').hidden = !canRevive;
  const adNext = sinceAd >= 3 && adReady('interstitial');
  $('retry').dataset.ad = adNext ? '1' : '0';
  $('retry').innerHTML = adNext ? '<span class="ad-badge">AD</span>광고 보고 다시 하기' : '다시 하기';
  $('retryHint').textContent = adNext ? '버튼을 누르면 짧은 광고가 나온 뒤 새 게임이 시작돼요.' : '';
  $('rank').hidden = !leaderboardSupported();
}
onAdReadyChange(updateOverButtons);

function start() {
  $('menu').hidden = true;
  $('over').hidden = true;
  reset();
  $('score').textContent = '0';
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
  if ($('retry').dataset.ad === '1') {
    sinceAd = 0;
    showAd('interstitial', { onDone: start });
  } else start();
}

// ---------- 입력 ----------
canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (state === 'play') place();
});
$('menu').addEventListener('pointerdown', (e) => {
  if (e.target.closest('button')) return;
  start();
});
$('startBtn').addEventListener('click', start);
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
function drawBlock(x, y, w, i, alpha = 1) {
  g.globalAlpha = alpha;
  g.fillStyle = blockColor(i);
  g.fillRect(x, y, w, BH);
  g.fillStyle = blockColor(i, 70);
  g.fillRect(x, y, w, 5);
  g.fillStyle = 'rgba(0,0,0,0.18)';
  g.fillRect(x, y + BH - 4, w, 4);
  g.globalAlpha = 1;
}

function frame() {
  const top = stack.length - 1;
  const targetCam = Math.max(0, (top + 1) * BH - (groundY() - H * 0.42));
  camY += (targetCam - camY) * 0.12;

  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, `hsl(${(hue0 + top * 6 + 180) % 360} 45% 18%)`);
  grad.addColorStop(1, `hsl(${(hue0 + top * 6 + 200) % 360} 50% 8%)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);

  g.save();
  g.translate(0, camY);
  g.fillStyle = 'rgba(255,255,255,0.06)';
  g.fillRect(0, groundY(), W, H);
  for (const b of stack) if (yOf(b.i) + camY < H + BH) drawBlock(b.x, yOf(b.i), b.w, b.i);
  if (cur && state === 'play') {
    cur.x += cur.dir * speedFor(cur.i);
    if (cur.x + cur.w > W + cur.w * 0.15 && cur.dir > 0) cur.dir = -1;
    if (cur.x < -cur.w * 0.15 && cur.dir < 0) cur.dir = 1;
    drawBlock(cur.x, yOf(cur.i), cur.w, cur.i);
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
    g.fillStyle = '#fff';
    g.fillRect(s.x, s.y, 3, 3);
  }
  g.globalAlpha = 1;
  g.restore();

  if (combo >= 2 && state === 'play') {
    g.fillStyle = 'rgba(255,255,255,0.9)';
    g.font = '700 18px sans-serif';
    g.textAlign = 'center';
    g.fillText(`완벽 x${combo}`, W / 2, H * 0.3);
  }
  requestAnimationFrame(frame);
}

// ---------- 시작 ----------
(async () => {
  resize();
  save = { ...save, ...(await loadJSON(KEY, {})) };
  setSoundOn(save.sound !== false);
  $('sound').textContent = save.sound !== false ? '소리 켬' : '소리 끔';
  await ensureUserKey(`${KEY}:user`);
  reset();
  showMenu();
  requestAnimationFrame(frame);
  startAds($('ad-banner'));
})();
