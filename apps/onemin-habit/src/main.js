import './style.css';
import {
  loadJSON,
  saveJSON,
  setBackHandler,
  startAds,
  showInterstitialThen,
  dayKey,
  addDays,
  dateLabel,
  weekdayShort,
  escapeHtml,
} from './platform.js';

const KEY = 'onemin-habit:v1';
const MAX_HABITS = 6;
const SUGGESTIONS = ['물 한 잔 마시기', '스트레칭 1분', '책 한 쪽 읽기', '감사한 일 1개 떠올리기', '심호흡 5번'];

let state = { habits: [], log: {} };
let editing = false;
let screen = 'home';

const view = document.getElementById('view');

function save() {
  saveJSON(KEY, state);
}

function todayDone() {
  return new Set(state.log[dayKey()] || []);
}

function streak() {
  let d = new Date();
  if (!(state.log[dayKey(d)] || []).length) d = addDays(d, -1);
  let n = 0;
  while ((state.log[dayKey(d)] || []).length) {
    n += 1;
    d = addDays(d, -1);
  }
  return n;
}

function toggle(id) {
  const k = dayKey();
  const set = new Set(state.log[k] || []);
  if (set.has(id)) set.delete(id);
  else set.add(id);
  state.log[k] = [...set];
  save();
  render();
}

function addHabit(name) {
  const clean = name.trim().slice(0, 20);
  if (!clean || state.habits.length >= MAX_HABITS) return;
  if (state.habits.some((h) => h.name === clean)) return;
  state.habits.push({ id: `h${Date.now().toString(36)}`, name: clean });
  save();
  render();
}

function removeHabit(id) {
  state.habits = state.habits.filter((h) => h.id !== id);
  save();
  render();
}

function renderHome() {
  const done = todayDone();
  const total = state.habits.length;
  const count = state.habits.filter((h) => done.has(h.id)).length;
  const pct = total ? Math.round((count / total) * 100) : 0;
  const allDone = total > 0 && count === total;
  const s = streak();

  const list = state.habits
    .map((h) => {
      const on = done.has(h.id);
      return `<li class="habit-row">
        <button class="habit ${on ? 'done' : ''}" data-toggle="${h.id}" aria-pressed="${on}">
          <span class="check" aria-hidden="true"></span>
          <span class="name">${escapeHtml(h.name)}</span>
        </button>
        ${editing ? `<button class="remove" data-remove="${h.id}" aria-label="${escapeHtml(h.name)} 삭제">삭제</button>` : ''}
      </li>`;
    })
    .join('');

  const chips =
    total < MAX_HABITS
      ? SUGGESTIONS.filter((x) => !state.habits.some((h) => h.name === x))
          .slice(0, 4)
          .map((x) => `<button class="chip" data-suggest="${escapeHtml(x)}">+ ${escapeHtml(x)}</button>`)
          .join('')
      : '';

  view.innerHTML = `
    <header class="top">
      <p class="date">${dateLabel()}</p>
      <h1>오늘의 1분 습관</h1>
    </header>

    <section class="card summary">
      <div class="summary-row">
        <span class="big">${total ? `${count}/${total}` : '0'}</span>
        <span class="sub">${total ? '오늘 완료' : '습관을 추가해 보세요'}</span>
        <span class="streak">${s ? `연속 ${s}일` : ''}</span>
      </div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      ${allDone ? '<p class="cheer">오늘 습관을 모두 끝냈어요. 내일도 1분만 써 볼까요?</p>' : ''}
    </section>

    <section class="card">
      <div class="list-head">
        <h2>내 습관</h2>
        ${total ? `<button class="text-btn" id="edit">${editing ? '완료' : '편집'}</button>` : ''}
      </div>
      ${total ? `<ul class="habits">${list}</ul>` : '<p class="empty">하루 1분이면 끝나는 작은 습관을 골라 보세요.</p>'}
      ${
        total < MAX_HABITS
          ? `<form class="add" id="add">
              <input id="newHabit" maxlength="20" placeholder="새 습관 (예: 스트레칭 1분)" autocomplete="off" />
              <button type="submit" class="primary small">추가</button>
            </form>
            <div class="chips">${chips}</div>`
          : `<p class="hint">습관은 ${MAX_HABITS}개까지 만들 수 있어요.</p>`
      }
    </section>

    <section class="more">
      <button class="secondary" id="toWeek">이번 주 기록 보기</button>
      <p class="hint">기록 화면으로 넘어갈 때 광고가 나올 수 있어요.</p>
    </section>
  `;
}

function renderWeek() {
  const today = new Date();
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  let checks = 0;
  const rows = state.habits
    .map((h) => {
      const cells = days
        .map((d) => {
          const on = (state.log[dayKey(d)] || []).includes(h.id);
          if (on) checks += 1;
          return `<td><span class="dot ${on ? 'on' : ''}" aria-label="${on ? '완료' : '미완료'}"></span></td>`;
        })
        .join('');
      return `<tr><th scope="row">${escapeHtml(h.name)}</th>${cells}</tr>`;
    })
    .join('');
  const head = days
    .map((d) => `<th scope="col" class="${dayKey(d) === dayKey(today) ? 'today' : ''}">${weekdayShort(d)}<br /><small>${d.getDate()}</small></th>`)
    .join('');
  const activeDays = days.filter((d) => (state.log[dayKey(d)] || []).length).length;

  view.innerHTML = `
    <header class="top">
      <p class="date">최근 7일</p>
      <h1>이번 주 기록</h1>
    </header>
    <section class="card summary">
      <div class="stats">
        <div><span class="big">${activeDays}</span><span class="sub">일 실천</span></div>
        <div><span class="big">${checks}</span><span class="sub">번 체크</span></div>
        <div><span class="big">${streak()}</span><span class="sub">일 연속</span></div>
      </div>
    </section>
    <section class="card">
      ${
        state.habits.length
          ? `<div class="grid-wrap"><table class="grid"><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table></div>`
          : '<p class="empty">아직 습관이 없어요. 첫 화면에서 추가해 보세요.</p>'
      }
    </section>
  `;
}

function render() {
  if (screen === 'week') renderWeek();
  else renderHome();
}

function goHome() {
  screen = 'home';
  setBackHandler(null);
  render();
  window.scrollTo(0, 0);
}

function goWeek() {
  screen = 'week';
  editing = false;
  setBackHandler(goHome);
  render();
  window.scrollTo(0, 0);
}

view.addEventListener('click', (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  if (t.dataset.toggle) toggle(t.dataset.toggle);
  else if (t.dataset.remove) removeHabit(t.dataset.remove);
  else if (t.dataset.suggest) addHabit(t.dataset.suggest);
  else if (t.id === 'edit') {
    editing = !editing;
    render();
  } else if (t.id === 'toWeek') showInterstitialThen(goWeek);
});

view.addEventListener('submit', (e) => {
  e.preventDefault();
  const input = document.getElementById('newHabit');
  if (input) addHabit(input.value);
});

(async () => {
  state = await loadJSON(KEY, { habits: [], log: {} });
  if (!Array.isArray(state.habits)) state.habits = [];
  if (!state.log || typeof state.log !== 'object') state.log = {};
  render();
  startAds(document.getElementById('ad-banner'));
})();
