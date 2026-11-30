import './style.css';
import {
  loadJSON,
  saveJSON,
  setBackHandler,
  startAds,
  showInterstitialThen,
  interstitialReady,
  onInterstitialChange,
  dayKey,
  addDays,
  dateLabel,
  escapeHtml,
} from './platform.js';

const KEY = 'oneline-spend:v1';
const KEEP_DAYS = 400; // 1년 남짓만 보관

let state = { items: [] };
let screen = 'home';
let message = '';

const view = document.getElementById('view');

const won = (n) => `${Math.round(n).toLocaleString('ko-KR')}원`;

function save() {
  saveJSON(KEY, state);
}

// "점심 9000", "커피 4,500원", "택시 1만 2천원", "12000 장보기" 같은 한 줄을 내용과 금액으로 나눈다.
export function parseLine(raw) {
  const line = raw.trim().replace(/\s+/g, ' ');
  if (!line) return null;
  const amountRe = /(\d[\d,]*(?:\.\d+)?\s*만)?\s*(\d[\d,]*(?:\.\d+)?\s*천)?\s*(\d[\d,]*)?\s*원?/;
  const toNum = (s) => Number(String(s).replace(/[^\d.]/g, '')) || 0;
  const read = (m) => {
    if (!m) return 0;
    let v = 0;
    if (m[1]) v += toNum(m[1]) * 10000;
    if (m[2]) v += toNum(m[2]) * 1000;
    if (m[3]) v += toNum(m[3]);
    return v;
  };
  // 끝에 금액이 오는 경우
  const tail = line.match(new RegExp(`^(.*?)\\s*(${amountRe.source})$`));
  if (tail) {
    const v = read(tail[2].match(amountRe));
    if (v > 0) return { text: tail[1].trim() || '지출', amount: Math.round(v) };
  }
  // 앞에 금액이 오는 경우
  const head = line.match(new RegExp(`^(${amountRe.source})\\s+(.+)$`));
  if (head) {
    const v = read(head[1].match(amountRe));
    if (v > 0) return { text: head[head.length - 1].trim() || '지출', amount: Math.round(v) };
  }
  return null;
}

function itemsOn(key) {
  return state.items.filter((x) => x.day === key);
}
function sumOf(list) {
  return list.reduce((a, x) => a + x.amount, 0);
}

function addLine(raw) {
  const parsed = parseLine(raw);
  if (!parsed) {
    message = '금액을 함께 적어 주세요. 예) 점심 9000';
    render();
    return false;
  }
  if (parsed.amount > 100000000) {
    message = '금액이 너무 커요. 다시 확인해 주세요.';
    render();
    return false;
  }
  const now = new Date();
  state.items.push({
    id: `s${now.getTime().toString(36)}`,
    day: dayKey(now),
    text: parsed.text.slice(0, 30),
    amount: parsed.amount,
    at: now.getTime(),
  });
  const cutoff = dayKey(addDays(now, -KEEP_DAYS));
  state.items = state.items.filter((x) => x.day >= cutoff);
  message = '';
  save();
  render();
  return true;
}

function removeItem(id) {
  state.items = state.items.filter((x) => x.id !== id);
  save();
  render();
}

function recentTexts() {
  const seen = new Set();
  const out = [];
  for (let i = state.items.length - 1; i >= 0 && out.length < 4; i -= 1) {
    const t = state.items[i].text;
    if (!seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

function renderHome() {
  const today = new Date();
  const list = itemsOn(dayKey(today)).sort((a, b) => b.at - a.at);
  const total = sumOf(list);
  const prev = Array.from({ length: 7 }, (_, i) => sumOf(itemsOn(dayKey(addDays(today, -(i + 1))))));
  const prevDays = prev.filter((v) => v > 0).length;
  const avg = prevDays ? prev.reduce((a, b) => a + b, 0) / prevDays : 0;
  let compare = '';
  if (avg > 0 && total > 0) {
    const diff = total - avg;
    compare = Math.abs(diff) < 500 ? '최근 평균과 비슷해요' : diff > 0 ? `최근 평균보다 ${won(diff)} 더 썼어요` : `최근 평균보다 ${won(-diff)} 덜 썼어요`;
  }

  const rows = list
    .map((x) => {
      const t = new Date(x.at);
      const hm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
      return `<li class="spend-row">
        <span class="time">${hm}</span>
        <span class="name">${escapeHtml(x.text)}</span>
        <span class="amount">${won(x.amount)}</span>
        <button class="text-btn del" data-remove="${x.id}" aria-label="${escapeHtml(x.text)} 삭제">삭제</button>
      </li>`;
    })
    .join('');

  const chips = recentTexts()
    .map((t) => `<button class="chip" data-fill="${escapeHtml(t)}">${escapeHtml(t)}</button>`)
    .join('');

  view.innerHTML = `
    <header class="top">
      <p class="date">${dateLabel(today)}</p>
      <h1>오늘 지출 한 줄</h1>
    </header>

    <section class="card summary">
      <p class="sub">오늘 쓴 돈</p>
      <p class="big">${won(total)}</p>
      <p class="sub">${list.length ? `${list.length}건${compare ? ` · ${compare}` : ''}` : '아직 기록이 없어요'}</p>
    </section>

    <section class="card">
      <form class="add" id="add">
        <input id="line" maxlength="40" placeholder="예) 점심 9000" autocomplete="off" enterkeyhint="done" />
        <button type="submit" class="primary small">기록</button>
      </form>
      ${message ? `<p class="error">${escapeHtml(message)}</p>` : '<p class="hint">내용과 금액을 한 줄로 적어요. 예) 커피 4,500원, 택시 1만2천</p>'}
      ${chips ? `<div class="chips">${chips}</div>` : ''}
    </section>

    ${
      list.length
        ? `<section class="card"><div class="list-head"><h2>오늘 기록</h2></div><ul class="spends">${rows}</ul></section>`
        : ''
    }

    <section class="more">
      <button class="secondary" id="toMonth" data-ad="0">이번 달 돌아보기</button>
      <p class="hint" id="toMonthHint"></p>
    </section>
  `;
  updateMonthButton();
}

// 광고가 나올 차례면 버튼 자체에 'AD 광고 보고'를 붙여 누르기 전에 알 수 있게 한다.
function updateMonthButton() {
  const btn = document.getElementById('toMonth');
  const hint = document.getElementById('toMonthHint');
  if (!btn || !hint) return;
  const ad = interstitialReady();
  btn.dataset.ad = ad ? '1' : '0';
  btn.innerHTML = ad ? '<span class="ad-badge">AD</span>광고 보고 이번 달 돌아보기' : '이번 달 돌아보기';
  hint.textContent = ad
    ? '버튼을 누르면 짧은 광고가 먼저 나오고, 닫으면 돌아보기 화면으로 이동해요.'
    : '이번 달 합계와 많이 쓴 항목을 볼 수 있어요.';
}

function renderMonth() {
  const today = new Date();
  const ym = dayKey(today).slice(0, 7);
  const monthItems = state.items.filter((x) => x.day.startsWith(ym));
  const monthTotal = sumOf(monthItems);
  const daysSoFar = today.getDate();
  const avg = monthTotal / daysSoFar;

  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i - 13));
  const sums = days.map((d) => sumOf(itemsOn(dayKey(d))));
  const max = Math.max(1, ...sums);
  const bars = days
    .map((d, i) => {
      const h = Math.round((sums[i] / max) * 100);
      const isToday = dayKey(d) === dayKey(today);
      return `<div class="col${isToday ? ' today' : ''}" title="${d.getMonth() + 1}/${d.getDate()} ${won(sums[i])}">
        <div class="col-bar"><i style="height:${h}%"></i></div>
        <small>${d.getDate()}</small>
      </div>`;
    })
    .join('');

  const groups = new Map();
  for (const x of monthItems) groups.set(x.text, (groups.get(x.text) || 0) + x.amount);
  const top = [...groups.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([t, v]) => `<li class="spend-row"><span class="name">${escapeHtml(t)}</span><span class="amount">${won(v)}</span></li>`)
    .join('');

  view.innerHTML = `
    <header class="top">
      <p class="date">${today.getMonth() + 1}월</p>
      <h1>이번 달 돌아보기</h1>
    </header>
    <section class="card summary">
      <div class="stats">
        <div><span class="big">${won(monthTotal)}</span><span class="sub">이번 달 합계</span></div>
        <div><span class="big">${won(avg)}</span><span class="sub">하루 평균</span></div>
      </div>
    </section>
    <section class="card">
      <div class="list-head"><h2>최근 14일</h2></div>
      <div class="chart">${bars}</div>
    </section>
    <section class="card">
      <div class="list-head"><h2>많이 쓴 항목</h2></div>
      ${top ? `<ul class="spends">${top}</ul>` : '<p class="empty">이번 달 기록이 아직 없어요.</p>'}
    </section>
  `;
}

function render() {
  if (screen === 'month') renderMonth();
  else renderHome();
}

function goHome() {
  screen = 'home';
  setBackHandler(null);
  render();
  window.scrollTo(0, 0);
}

function goMonth() {
  screen = 'month';
  message = '';
  setBackHandler(goHome);
  render();
  window.scrollTo(0, 0);
}

view.addEventListener('click', (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  if (t.dataset.remove) removeItem(t.dataset.remove);
  else if (t.dataset.fill) {
    const input = document.getElementById('line');
    if (input) {
      input.value = `${t.dataset.fill} `;
      input.focus();
    }
  } else if (t.id === 'toMonth') showInterstitialThen(goMonth, t.dataset.ad === '1');
});

view.addEventListener('submit', (e) => {
  e.preventDefault();
  const input = document.getElementById('line');
  if (input && addLine(input.value)) {
    const next = document.getElementById('line');
    if (next) next.value = '';
  }
});

(async () => {
  state = await loadJSON(KEY, { items: [] });
  if (!Array.isArray(state.items)) state.items = [];
  render();
  onInterstitialChange(updateMonthButton);
  startAds(document.getElementById('ad-banner'));
})();
