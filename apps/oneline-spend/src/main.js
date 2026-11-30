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
import { pickReceiptImage, readReceipt } from './receipt.js';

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

function addItem(text, amount) {
  const now = new Date();
  state.items.push({
    id: `s${now.getTime().toString(36)}`,
    day: dayKey(now),
    text: String(text || '지출').trim().slice(0, 30) || '지출',
    amount: Math.round(amount),
    at: now.getTime(),
  });
  const cutoff = dayKey(addDays(now, -KEEP_DAYS));
  state.items = state.items.filter((x) => x.day >= cutoff);
  save();
}

// ── 확인 시트: 영수증·자주 쓴 항목으로 채운 항목명·금액을 확인하고 틀린 부분만 고쳐 저장 ──
let sheetOpen = false;
function openSheet({ text = '', amount = '', note = '' } = {}) {
  closeSheet(true);
  sheetOpen = true;
  const el = document.createElement('div');
  el.id = 'sheet';
  el.className = 'sheet-backdrop';
  el.innerHTML = `
    <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheetTitle">
      <h2 id="sheetTitle">이대로 기록할까요?</h2>
      ${note ? `<p class="hint">${escapeHtml(note)}</p>` : ''}
      <label class="field"><span>항목명</span><input id="sheetText" maxlength="30" value="${escapeHtml(text)}" placeholder="예) 점심" autocomplete="off" /></label>
      <label class="field"><span>금액(원)</span><input id="sheetAmount" inputmode="numeric" maxlength="12" value="${amount ? Number(amount).toLocaleString('ko-KR') : ''}" placeholder="예) 9,000" autocomplete="off" /></label>
      <p class="error" id="sheetError"></p>
      <div class="sheet-actions">
        <button type="button" class="tonal" data-sheet="cancel">취소</button>
        <button type="button" class="primary" data-sheet="save">저장</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  // 시트가 열려 있을 때 뒤로가기는 시트만 닫음
  setBackHandler(() => closeSheet());
  const focusEl = document.getElementById(amount ? 'sheetText' : 'sheetAmount');
  if (focusEl && !amount) focusEl.focus();
}
function closeSheet(silent) {
  const el = document.getElementById('sheet');
  if (el) el.remove();
  if (!sheetOpen) return;
  sheetOpen = false;
  if (!silent) setBackHandler(screen === 'month' ? goHome : null);
}
function saveSheet() {
  const text = (document.getElementById('sheetText')?.value || '').trim();
  const amount = Number(String(document.getElementById('sheetAmount')?.value || '').replace(/[^\d]/g, ''));
  const err = document.getElementById('sheetError');
  if (!amount) {
    if (err) err.textContent = '금액을 적어 주세요.';
    return;
  }
  if (amount > 100000000) {
    if (err) err.textContent = '금액이 너무 커요. 다시 확인해 주세요.';
    return;
  }
  addItem(text || '지출', amount);
  closeSheet();
  message = '';
  render();
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-sheet]');
  if (b) {
    if (b.dataset.sheet === 'save') saveSheet();
    else closeSheet();
    return;
  }
  if (e.target.id === 'sheet') closeSheet();
});
document.addEventListener('input', (e) => {
  if (e.target.id !== 'sheetAmount') return;
  const digits = e.target.value.replace(/[^\d]/g, '');
  e.target.value = digits ? Number(digits).toLocaleString('ko-KR') : '';
});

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
  addItem(parsed.text, parsed.amount);
  message = '';
  render();
  return true;
}

function removeItem(id) {
  state.items = state.items.filter((x) => x.id !== id);
  save();
  render();
}

// 자주 쓴 내용을 마지막 금액과 함께 돌려준다. 누르면 내용·금액이 한 번에 채워진다.
function recentItems() {
  const count = new Map();
  for (const x of state.items) count.set(x.text, (count.get(x.text) || 0) + 1);
  const seen = new Set();
  const out = [];
  for (let i = state.items.length - 1; i >= 0; i -= 1) {
    const x = state.items[i];
    if (seen.has(x.text)) continue;
    seen.add(x.text);
    out.push({ text: x.text, amount: x.amount, n: count.get(x.text) || 0, last: i });
  }
  return out.sort((a, b) => b.n - a.n || b.last - a.last).slice(0, 6);
}

function setOcrStatus(text) {
  const el = document.getElementById('ocrStatus');
  if (el) el.textContent = text || '';
}

let ocrBusy = false;
async function fillFromReceipt(source) {
  if (ocrBusy) return;
  ocrBusy = true;
  message = '';
  try {
    const uri = await pickReceiptImage(source);
    if (!uri) return; // 사용자가 취소
    setOcrStatus('영수증을 읽고 있어요. 처음에는 조금 걸려요.');
    const r = await readReceipt(uri, (p) => setOcrStatus(`영수증을 읽고 있어요. ${Math.round(p * 100)}%`));
    setOcrStatus('');
    if (!r.amount) {
      openSheet({ text: r.store !== '영수증' ? r.store : '', note: '금액을 찾지 못했어요. 금액만 적어 주세요.' });
      return;
    }
    openSheet({ text: r.store !== '영수증' ? r.store : '', amount: r.amount, note: '영수증에서 읽었어요. 맞는지 확인하고 틀린 부분만 고쳐 주세요.' });
  } catch (e) {
    setOcrStatus(
      e && e.denied
        ? '권한을 허용하지 않아 사진을 불러오지 못했어요. 직접 입력해도 돼요.'
        : '영수증을 읽지 못했어요. 직접 입력하거나 다시 찍어 주세요.',
    );
  } finally {
    ocrBusy = false;
  }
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

  const chips = recentItems()
    .map(
      (x) =>
        `<button class="chip" data-quick-text="${escapeHtml(x.text)}" data-quick-amount="${x.amount}">${escapeHtml(x.text)} ${won(x.amount)}</button>`,
    )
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
      <h2>입력 없이 기록하기</h2>
      <p class="hint">영수증 사진을 고르면 항목명과 금액을 채워 드려요. 확인하고 저장만 누르면 돼요.</p>
      <div class="receipt">
        <button type="button" class="primary receipt-main" data-receipt="album">영수증 사진 불러오기</button>
        <button type="button" class="tonal" data-receipt="camera">지금 찍기</button>
      </div>
      <p class="hint" id="ocrStatus">사진은 휴대폰 안에서만 읽고 밖으로 보내지 않아요.</p>
      ${chips ? `<p class="sub-label">자주 쓴 항목 (누르면 항목명·금액이 채워져요)</p><div class="chips">${chips}</div>` : ''}
    </section>

    <section class="card">
      <h2>직접 한 줄로 적기</h2>
      <form class="add" id="add">
        <input id="line" maxlength="40" placeholder="예) 점심 9000" autocomplete="off" enterkeyhint="done" />
        <button type="submit" class="primary small">기록</button>
      </form>
      ${message ? `<p class="error">${escapeHtml(message)}</p>` : '<p class="hint">내용과 금액을 한 줄로 적어요. 예) 커피 4,500원, 택시 1만2천</p>'}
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
  else if (t.dataset.quickText !== undefined) {
    openSheet({ text: t.dataset.quickText, amount: Number(t.dataset.quickAmount) || '', note: '자주 쓴 항목으로 채웠어요. 금액이 다르면 고쳐 주세요.' });
  } else if (t.dataset.receipt) {
    fillFromReceipt(t.dataset.receipt);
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
