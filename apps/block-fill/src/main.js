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

const KEY = 'block-fill:v1';
const N = 8;
const canvas = document.getElementById('game');
const g = canvas.getContext('2d');
const $ = (id) => document.getElementById(id);

const SHAPES = [
  [[0, 0]],
  [[0, 0], [1, 0]],
  [[0, 0], [0, 1]],
  [[0, 0], [1, 0], [2, 0]],
  [[0, 0], [0, 1], [0, 2]],
  [[0, 0], [1, 0], [2, 0], [3, 0]],
  [[0, 0], [0, 1], [0, 2], [0, 3]],
  [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]],
  [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4]],
  [[0, 0], [1, 0], [0, 1], [1, 1]],
  [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1], [0, 2], [1, 2], [2, 2]],
  [[0, 0], [0, 1], [1, 1]],
  [[1, 0], [0, 1], [1, 1]],
  [[0, 0], [1, 0], [0, 1]],
  [[0, 0], [1, 0], [1, 1]],
  [[0, 0], [0, 1], [0, 2], [1, 2]],
  [[1, 0], [1, 1], [1, 2], [0, 2]],
  [[0, 0], [1, 0], [2, 0], [0, 1]],
  [[0, 0], [1, 0], [2, 0], [1, 1]],
  [[1, 0], [0, 1], [1, 1], [2, 1]],
  [[1, 0], [2, 0], [0, 1], [1, 1]],
  [[0, 0], [1, 0], [1, 1], [2, 1]],
  [[0, 0], [0, 1], [0, 2], [1, 0], [2, 0]],
];
const COLORS = ['#ff6b6b', '#ffa94d', '#ffd43b', '#69db7c', '#38d9a9', '#4dabf7', '#748ffc', '#da77f2', '#f783ac'];

let save = { best: 0, games: 0, sound: true };
let W = 0;
let H = 0;
let DPR = 1;
let cell = 36;
let bx = 0;
let by = 0;
let trayY = 0;

let grid = [];
let tray = [];
let drag = null;
let flashes = [];
let pops = [];
let score = 0;
let shown = 0;
let combo = 0;
let state = 'menu';
let continued = false;
let sinceAd = 0;

function resize() {
  DPR = Math.min(2, window.devicePixelRatio || 1);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.floor(W * DPR);
  canvas.height = Math.floor(H * DPR);
  g.setTransform(DPR, 0, 0, DPR, 0, 0);
  const top = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--top')) || 56;
  cell = Math.floor(Math.min((W - 28) / N, (H * 0.5) / N));
  bx = Math.round((W - cell * N) / 2);
  by = Math.round(Math.max(top + 92, H * 0.2));
  trayY = by + cell * N + Math.max(28, cell * 0.9);
}
window.addEventListener('resize', resize);

const rnd = (n) => Math.floor(Math.random() * n);
const bounds = (cells) => ({ w: Math.max(...cells.map((c) => c[0])) + 1, h: Math.max(...cells.map((c) => c[1])) + 1 });
function fits(cells, gx, gy) {
  return cells.every(([x, y]) => {
    const X = gx + x;
    const Y = gy + y;
    return X >= 0 && Y >= 0 && X < N && Y < N && !grid[Y][X];
  });
}
function fitsAnywhere(cells) {
  for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1) if (fits(cells, x, y)) return true;
  return false;
}
function makePiece(pool = SHAPES) {
  const cells = pool[rnd(pool.length)];
  return { cells, color: COLORS[rnd(COLORS.length)], ...bounds(cells) };
}
function refill(pool) {
  for (let t = 0; t < 30; t += 1) {
    tray = [makePiece(pool), makePiece(pool), makePiece(pool)];
    if (tray.some((p) => fitsAnywhere(p.cells))) return;
  }
}

function reset() {
  grid = Array.from({ length: N }, () => Array(N).fill(null));
  score = 0;
  shown = 0;
  combo = 0;
  continued = false;
  flashes = [];
  pops = [];
  refill();
}

function slotRect(i) {
  const sw = W / 3;
  return { x: sw * i, y: trayY, w: sw, h: Math.max(cell * 3, 110) };
}
const miniCell = () => Math.min(cell * 0.55, 24);

function pieceAt(px, py) {
  for (let i = 0; i < 3; i += 1) {
    const r = slotRect(i);
    if (tray[i] && px >= r.x && px < r.x + r.w && py >= r.y - 20 && py < r.y + r.h) return i;
  }
  return -1;
}

function gridPosFor(p, px, py) {
  // 손가락 위쪽에 블록이 보이도록 띄워서 끌기
  const left = px - (p.w * cell) / 2;
  const topY = py - p.h * cell - cell * 1.2;
  return { gx: Math.round((left - bx) / cell), gy: Math.round((topY - by) / cell), left, topY };
}

function place(i, gx, gy) {
  const p = tray[i];
  for (const [x, y] of p.cells) grid[gy + y][gx + x] = p.color;
  tray[i] = null;
  score += p.cells.length;
  const rows = [];
  const cols = [];
  for (let y = 0; y < N; y += 1) if (grid[y].every(Boolean)) rows.push(y);
  for (let x = 0; x < N; x += 1) if (grid.every((r) => r[x])) cols.push(x);
  const lines = rows.length + cols.length;
  if (lines) {
    combo += 1;
    const gain = lines * 10 * lines * Math.min(combo, 8);
    score += gain;
    for (const y of rows) for (let x = 0; x < N; x += 1) flashes.push({ x, y, c: grid[y][x], t: 1 });
    for (const x of cols) for (let y = 0; y < N; y += 1) flashes.push({ x, y, c: grid[y][x], t: 1 });
    for (const y of rows) grid[y] = Array(N).fill(null);
    for (const x of cols) for (let y = 0; y < N; y += 1) grid[y][x] = null;
    pops.push({ text: combo > 1 ? `${lines}줄! 콤보 x${combo}` : `${lines}줄!`, sub: `+${gain}`, t: 1 });
    [0, 1, 2].slice(0, Math.min(3, lines)).forEach((k) => setTimeout(() => tone(660 + k * 180 + combo * 40, 0.12, 'triangle', 0.14), k * 70));
    haptic(lines >= 2 ? 'success' : 'tickMedium');
  } else {
    combo = 0;
    tone(300, 0.05, 'square', 0.07);
    haptic('tickWeak');
  }
  if (tray.every((t) => !t)) refill();
  if (!tray.some((t) => t && fitsAnywhere(t.cells))) setTimeout(gameOver, 500);
}

function gameOver() {
  if (state !== 'play') return;
  state = 'over';
  document.body.classList.remove('playing');
  tone(150, 0.35, 'sawtooth', 0.12);
  haptic('error');
  save.games += 1;
  sinceAd += 1;
  const newBest = score > save.best;
  if (newBest) {
    save.best = score;
    submitScore(score);
  }
  saveJSON(KEY, save);
  $('over').hidden = false;
  $('overScore').textContent = score;
  $('overBest').textContent = newBest ? '새 최고 기록!' : `최고 기록 ${save.best.toLocaleString()}점`;
  updateOverButtons();
}

function updateOverButtons() {
  if (state !== 'over') return;
  $('revive').hidden = !(!continued && adReady('rewarded') && score > 0);
  const adNext = sinceAd >= 3 && adReady('interstitial');
  $('retry').dataset.ad = adNext ? '1' : '0';
  $('retry').innerHTML = adNext ? '<span class="ad-badge">AD</span>광고 보고 다시 하기' : '다시 하기';
  $('retryHint').textContent = adNext ? '버튼을 누르면 짧은 광고가 나온 뒤 새 게임이 시작돼요.' : '';
  $('rank').hidden = !leaderboardSupported();
}
onAdReadyChange(updateOverButtons);

function showMenu() {
  state = 'menu';
  document.body.classList.remove('playing');
  $('menu').hidden = false;
  $('over').hidden = true;
  $('menuBest').textContent = save.best ? `최고 기록 ${save.best.toLocaleString()}점` : '블록을 끌어 줄을 채우면 사라져요';
}
function start() {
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
      // 보상: 어디든 들어가는 작은 블록 3개
      refill([SHAPES[0], SHAPES[1], SHAPES[2]]);
      $('over').hidden = true;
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
  if (state !== 'play') return;
  const i = pieceAt(e.clientX, e.clientY);
  if (i < 0) return;
  drag = { i, px: e.clientX, py: e.clientY, id: e.pointerId };
  canvas.setPointerCapture(e.pointerId);
  tone(500, 0.03, 'sine', 0.06);
});
canvas.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  drag.px = e.clientX;
  drag.py = e.clientY;
});
const endDrag = (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const p = tray[drag.i];
  const { gx, gy } = gridPosFor(p, drag.px, drag.py);
  if (fits(p.cells, gx, gy)) place(drag.i, gx, gy);
  drag = null;
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', (e) => {
  if (drag && e.pointerId === drag.id) drag = null;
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
function rr(x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
function tile(x, y, s, color, alpha = 1) {
  g.globalAlpha = alpha;
  g.fillStyle = color;
  rr(x + 1.5, y + 1.5, s - 3, s - 3, Math.max(3, s * 0.18));
  g.fill();
  g.fillStyle = 'rgba(255,255,255,0.22)';
  rr(x + 3, y + 3, s - 6, (s - 6) * 0.35, Math.max(2, s * 0.12));
  g.fill();
  g.globalAlpha = 1;
}

function frame() {
  g.fillStyle = '#0f1530';
  g.fillRect(0, 0, W, H);
  // 점수 (부드럽게 올라감)
  shown += (score - shown) * 0.2;
  if (Math.abs(score - shown) < 0.5) shown = score;
  $('score').textContent = Math.round(shown).toLocaleString();

  // 판
  g.fillStyle = '#1b2448';
  rr(bx - 6, by - 6, cell * N + 12, cell * N + 12, 14);
  g.fill();
  for (let y = 0; y < N; y += 1)
    for (let x = 0; x < N; x += 1) {
      if (grid[y][x]) tile(bx + x * cell, by + y * cell, cell, grid[y][x]);
      else {
        g.fillStyle = 'rgba(255,255,255,0.05)';
        rr(bx + x * cell + 1.5, by + y * cell + 1.5, cell - 3, cell - 3, 5);
        g.fill();
      }
    }

  // 끌고 있는 블록의 자리 미리보기 + 채워질 줄 강조
  if (drag && tray[drag.i]) {
    const p = tray[drag.i];
    const { gx, gy, left, topY } = gridPosFor(p, drag.px, drag.py);
    if (fits(p.cells, gx, gy)) {
      const tmp = grid.map((r) => r.slice());
      for (const [x, y] of p.cells) tmp[gy + y][gx + x] = p.color;
      for (let y = 0; y < N; y += 1)
        if (tmp[y].every(Boolean)) {
          g.fillStyle = 'rgba(255,255,255,0.12)';
          g.fillRect(bx, by + y * cell, cell * N, cell);
        }
      for (let x = 0; x < N; x += 1)
        if (tmp.every((r) => r[x])) {
          g.fillStyle = 'rgba(255,255,255,0.12)';
          g.fillRect(bx + x * cell, by, cell, cell * N);
        }
      for (const [x, y] of p.cells) tile(bx + (gx + x) * cell, by + (gy + y) * cell, cell, p.color, 0.35);
    }
    for (const [x, y] of p.cells) tile(left + x * cell, topY + y * cell, cell, p.color, 0.95);
  }

  // 받침대의 블록 3개
  for (let i = 0; i < 3; i += 1) {
    const p = tray[i];
    if (!p || (drag && drag.i === i)) continue;
    const r = slotRect(i);
    const s = miniCell();
    const ok = state !== 'play' || fitsAnywhere(p.cells);
    const ox = r.x + (r.w - p.w * s) / 2;
    const oy = r.y + (r.h - p.h * s) / 2;
    for (const [x, y] of p.cells) tile(ox + x * s, oy + y * s, s, ok ? p.color : '#555b70', ok ? 1 : 0.6);
  }

  // 줄이 사라지는 효과
  flashes = flashes.filter((f) => f.t > 0);
  for (const f of flashes) {
    f.t -= 0.06;
    const k = 1 + (1 - f.t) * 0.4;
    const s = cell * k;
    tile(bx + f.x * cell - (s - cell) / 2, by + f.y * cell - (s - cell) / 2, s, f.c || '#fff', Math.max(0, f.t));
  }
  pops = pops.filter((p) => p.t > 0);
  for (const p of pops) {
    p.t -= 0.02;
    g.globalAlpha = Math.min(1, p.t * 2);
    g.textAlign = 'center';
    g.fillStyle = '#fff';
    g.font = '800 26px sans-serif';
    g.fillText(p.text, W / 2, by + cell * 3.6 - (1 - p.t) * 30);
    g.fillStyle = '#ffd43b';
    g.font = '700 18px sans-serif';
    g.fillText(p.sub, W / 2, by + cell * 3.6 + 26 - (1 - p.t) * 30);
    g.globalAlpha = 1;
  }
  requestAnimationFrame(frame);
}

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
