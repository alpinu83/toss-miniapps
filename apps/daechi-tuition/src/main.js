import './style.css';
import dataset from './data/tuition-data.json';
import {
  loadJSON,
  saveJSON,
  setBackHandler,
  startAds,
  showInterstitialThen,
  interstitialReady,
  onInterstitialChange,
  todayISO,
  escapeHtml,
} from './platform.js';
import {
  SUBJECTS,
  GRADES,
  TYPES,
  subjectLabel,
  gradeLabel,
  typeLabel,
  formatManwon,
  formatWon,
  formatCourseScale,
  getPerMinuteFee,
  getMarketExclusionReason,
  parseFeeInput,
  filterRecords,
  computeDistribution,
  rankConsultFee,
  searchAcademies,
  getAcademyCourses,
} from './stats.js';
import {
  STORAGE_KEY,
  createInitialState,
  normalizeState,
  addChild,
  removeChild,
  upsertSavedAcademy,
  removeSavedAcademy,
  addConsultMemo,
  removeConsultMemo,
  computeSiblingTotals,
} from './store.js';

const view = document.getElementById('view');
const META = dataset.meta;
const ITEMS = dataset.items || [];
const ACADEMY_COURSE_COUNT = new Map();
for (const it of ITEMS) {
  const key = `${it.name}|${it.address || ''}`;
  ACADEMY_COURSE_COUNT.set(key, (ACADEMY_COURSE_COUNT.get(key) || 0) + 1);
}

let state = createInitialState();
let tab = 'market'; // 'market' | 'search' | 'my'
let subject = 'math';
let grade = 'all';
let typeFilter = 'all';
let consultInput = '';
let searchQuery = '';
let searchSubject = 'all';
let searchType = 'all';
let selectedChildFilter = 'all';
let sheetOpen = false;

function persist() {
  saveJSON(STORAGE_KEY, state);
}

function syncBackHandler() {
  if (sheetOpen) {
    setBackHandler(() => closeSheet());
  } else if (tab !== 'market') {
    setBackHandler(() => {
      tab = 'market';
      render();
    });
  } else {
    setBackHandler(null);
  }
}

function switchTab(nextTab, allowAd = false) {
  if (tab === nextTab) return;
  const move = () => {
    tab = nextTab;
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  };
  if (nextTab === 'my') {
    showInterstitialThen(move, allowAd);
  } else {
    move();
  }
}

function closeSheet() {
  const existing = document.getElementById('sheet');
  if (existing) existing.remove();
  sheetOpen = false;
  syncBackHandler();
}

function openSheet(html, onSubmit) {
  closeSheet();
  sheetOpen = true;
  const wrap = document.createElement('div');
  wrap.id = 'sheet';
  wrap.className = 'sheet-backdrop';
  wrap.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(wrap);
  wrap.addEventListener('click', (e) => {
    if (e.target === wrap || e.target.closest('[data-close-sheet]')) closeSheet();
  });
  const form = wrap.querySelector('form');
  if (form && onSubmit) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (onSubmit(form) !== false) {
        closeSheet();
        render();
      }
    });
  }
  syncBackHandler();
  return wrap;
}

function openSaveAcademySheet(prefill = {}) {
  const childOpts = state.children
    .map(
      (c) =>
        `<option value="${escapeHtml(c.id)}" ${prefill.childId === c.id ? 'selected' : ''}>${escapeHtml(c.name)} (${gradeLabel(c.grade)})</option>`,
    )
    .join('');
  const subj = prefill.subject === 'english' ? 'english' : 'math';
  const grd = ['m1', 'm2', 'm3'].includes(prefill.grade) ? prefill.grade : state.children[0]?.grade || 'm2';
  const kind = prefill.type === 'gyoseupso' ? 'gyoseupso' : 'academy';
  const feeVal = prefill.monthlyFee ? String(Math.round(prefill.monthlyFee / 10000)) : '';

  openSheet(
    `<h2>내 학원에 저장</h2>
     <form id="saveAcademyForm">
       <label class="field"><span>자녀 선택</span><select name="childId">${childOpts}</select></label>
       <label class="field"><span>학원·교습소 이름</span><input name="name" maxlength="40" required value="${escapeHtml(prefill.name || '')}" placeholder="예) 대치 ○○수학학원" /></label>
       <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px">
         <label class="field"><span>구분</span><select name="type"><option value="academy" ${kind === 'academy' ? 'selected' : ''}>학원</option><option value="gyoseupso" ${kind === 'gyoseupso' ? 'selected' : ''}>교습소</option></select></label>
         <label class="field"><span>과목</span><select name="subject"><option value="math" ${subj === 'math' ? 'selected' : ''}>수학</option><option value="english" ${subj === 'english' ? 'selected' : ''}>영어</option></select></label>
         <label class="field"><span>학년</span><select name="grade"><option value="m1" ${grd === 'm1' ? 'selected' : ''}>중1</option><option value="m2" ${grd === 'm2' ? 'selected' : ''}>중2</option><option value="m3" ${grd === 'm3' ? 'selected' : ''}>중3</option></select></label>
       </div>
       <label class="field"><span>월 납부/상담 금액 (만원 또는 원)</span><input name="fee" inputmode="decimal" required value="${escapeHtml(feeVal)}" placeholder="예) 48 (48만원) 또는 480000" /></label>
       <label class="field"><span>메모 (선택)</span><input name="memo" maxlength="120" value="${escapeHtml(prefill.memo || '')}" placeholder="예) 주 3회 심화반, 교재비 별도" /></label>
       <p class="disclaimer">로그인 없이 이 기기에만 저장돼요. 교재비·차량비는 별도 확인해 주세요.</p>
       <div class="sheet-actions">
         <button type="button" class="btn ghost" data-close-sheet>취소</button>
         <button type="submit" class="btn primary">저장하기</button>
       </div>
     </form>`,
    (form) => {
      const fd = new FormData(form);
      const parsedFee = parseFeeInput(fd.get('fee'));
      if (!parsedFee) return false;
      state = upsertSavedAcademy(state, {
        id: prefill.id,
        childId: String(fd.get('childId')),
        academyId: prefill.academyId || null,
        name: String(fd.get('name')),
        type: String(fd.get('type')),
        subject: String(fd.get('subject')),
        grade: String(fd.get('grade')),
        monthlyFee: parsedFee,
        sourceFee: prefill.sourceFee || null,
        memo: String(fd.get('memo')),
      });
      persist();
      return true;
    },
  );
}

function openConsultMemoSheet(prefill = {}) {
  const childOpts = state.children
    .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)} (${gradeLabel(c.grade)})</option>`)
    .join('');
  const subj = prefill.subject === 'english' ? 'english' : subject;
  const grd = ['m1', 'm2', 'm3'].includes(prefill.grade) ? prefill.grade : grade === 'all' ? 'm2' : grade;
  const feeVal = prefill.quotedFee ? String(Math.round(prefill.quotedFee / 10000)) : '';

  openSheet(
    `<h2>상담 메모 저장</h2>
     <form id="consultMemoForm">
       <label class="field"><span>자녀</span><select name="childId">${childOpts}</select></label>
       <label class="field"><span>학원·교습소 이름</span><input name="academyName" maxlength="40" required value="${escapeHtml(prefill.academyName || '')}" placeholder="예) 대치 ○○수학학원" /></label>
       <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
         <label class="field"><span>과목</span><select name="subject"><option value="math" ${subj === 'math' ? 'selected' : ''}>수학</option><option value="english" ${subj === 'english' ? 'selected' : ''}>영어</option></select></label>
         <label class="field"><span>학년</span><select name="grade"><option value="m1" ${grd === 'm1' ? 'selected' : ''}>중1</option><option value="m2" ${grd === 'm2' ? 'selected' : ''}>중2</option><option value="m3" ${grd === 'm3' ? 'selected' : ''}>중3</option></select></label>
       </div>
       <label class="field"><span>상담 금액 (만원 또는 원)</span><input name="fee" inputmode="decimal" value="${escapeHtml(feeVal)}" placeholder="예) 52" /></label>
       <label class="field"><span>상담 메모</span><textarea name="note" maxlength="300" placeholder="레벨테스트 일정, 주당 수업시간, 교재비·셔틀 별도 여부 등">${escapeHtml(prefill.note || '')}</textarea></label>
       <div class="sheet-actions">
         <button type="button" class="btn ghost" data-close-sheet>취소</button>
         <button type="submit" class="btn primary">메모 저장</button>
       </div>
     </form>`,
    (form) => {
      const fd = new FormData(form);
      const quotedFee = parseFeeInput(fd.get('fee')) || 0;
      const note = String(fd.get('note') || '').trim();
      if (!quotedFee && !note) return false;
      state = addConsultMemo(state, {
        childId: String(fd.get('childId')),
        academyName: String(fd.get('academyName')),
        subject: String(fd.get('subject')),
        grade: String(fd.get('grade')),
        quotedFee,
        rankOutOf100: prefill.rankOutOf100 || null,
        note,
        date: todayISO(),
      });
      persist();
      return true;
    },
  );
}

function openAddChildSheet() {
  openSheet(
    `<h2>형제·자녀 추가</h2>
     <form id="addChildForm">
       <label class="field"><span>호칭·별명</span><input name="name" maxlength="12" required placeholder="예) 둘째, 민수" /></label>
       <label class="field"><span>학년</span><select name="grade"><option value="m1">중1</option><option value="m2">중2</option><option value="m3">중3</option></select></label>
       <div class="sheet-actions">
         <button type="button" class="btn ghost" data-close-sheet>취소</button>
         <button type="submit" class="btn primary">추가</button>
       </div>
     </form>`,
    (form) => {
      const fd = new FormData(form);
      state = addChild(state, { name: String(fd.get('name')), grade: String(fd.get('grade')) });
      persist();
      return true;
    },
  );
}

function openShortcutGuideSheet() {
  openSheet(
    `<h2>홈 화면에 바로가기 추가</h2>
     <p style="margin:0 0 10px;color:var(--sub);font-size:14px">
       상담 직후 바로 학원비 시세를 확인하려면 휴대폰 홈 화면에 추가해 두세요.
     </p>
     <ol style="margin:0 0 14px;padding-left:18px;font-size:14px;line-height:1.7">
       <li>토스 앱 오른쪽 위 <strong>⋯ (더보기)</strong> 버튼을 눌러 주세요.</li>
       <li>메뉴에서 <strong>홈 화면에 추가</strong>를 선택하세요.</li>
       <li>홈 화면 아이콘으로 로그인 없이 바로 열 수 있어요.</li>
     </ol>
     <button type="button" class="btn primary full" data-close-sheet>확인했어요</button>`,
  );
}

function renderDetailCourseRow(courseItem, excluded) {
  const gradesText = (courseItem.grades || []).map(gradeLabel).join('·');
  const scaleText = formatCourseScale(courseItem.monthlyMinutes);
  const perMinVal = getPerMinuteFee(courseItem);
  const perMin = perMinVal ? `분당 ${perMinVal}원` : '';
  const periodTag = courseItem.rawPeriod ? ` · ${courseItem.period}` : '';
  const reason = excluded ? getMarketExclusionReason(courseItem) : null;
  const reasonNote =
    reason === 'short'
      ? '월 8시간 미만 · 시세 제외'
      : reason === 'outlier'
        ? '분당 100원 미만 이상값 · 시세 제외'
        : '';
  const metaParts = [perMin, periodTag.replace(/^\s*·\s*/, ''), reasonNote].filter(Boolean).join(' · ');

  return `<li class="detail-course ${excluded ? 'is-excluded' : ''}">
    <div class="detail-course-head">
      <span class="detail-course-name">${escapeHtml(courseItem.course)}</span>
      ${excluded ? '<span class="badge short">단기 강좌</span>' : ''}
    </div>
    <div class="academy-price-row">
      <span class="academy-fee">월 ${formatManwon(courseItem.monthlyFee)}</span>
      ${scaleText ? `<span class="academy-scale">${escapeHtml(scaleText)}</span>` : ''}
    </div>
    <div class="badges">
      <span class="badge">${subjectLabel(courseItem.subject)}</span>
      <span class="badge">${escapeHtml(gradesText)}</span>
    </div>
    ${metaParts ? `<p class="academy-meta">${escapeHtml(metaParts)}</p>` : ''}
    <div class="academy-actions">
      <button type="button" class="btn tonal sm" data-save-academy="${escapeHtml(courseItem.id)}">+ 내 학원 저장</button>
      <button type="button" class="btn ghost sm" data-memo-academy="${escapeHtml(courseItem.id)}">상담 메모</button>
    </div>
  </li>`;
}

function openAcademyDetailSheet(item) {
  const { regular, excluded, all } = getAcademyCourses(ITEMS, item);
  const isAca = item.type === 'academy';
  const regularHtml = regular.length
    ? `<h3 class="detail-section-title">정규 강좌 (${regular.length}개 · 시세 반영)</h3>
       <ul class="list">${regular.map((c) => renderDetailCourseRow(c, false)).join('')}</ul>`
    : '';
  const excludedHtml = excluded.length
    ? `<h3 class="detail-section-title">단기 강좌 · 시세 제외 (${excluded.length}개)</h3>
       <ul class="list">${excluded.map((c) => renderDetailCourseRow(c, true)).join('')}</ul>`
    : '';

  const wrap = openSheet(
    `<h2>${escapeHtml(item.name)}</h2>
     <div class="badges" style="margin-top:0;margin-bottom:6px">
       <span class="badge ${isAca ? 'aca' : 'gyo'}">${isAca ? `학원 (${escapeHtml(item.asOf)} 기준)` : `교습소 (${escapeHtml(item.asOf)})`}</span>
       <span class="badge">신고 강좌 ${all.length}개</span>
     </div>
     <p class="academy-meta" style="margin-bottom:8px">${escapeHtml(item.address)}</p>
     <p class="disclaimer" style="margin-top:0;margin-bottom:12px">학원이 신고한 강좌별 교습비, 월 8시간 미만 단기 강좌는 시세에서 제외돼요.</p>
     ${regularHtml}
     ${excludedHtml}
     <div style="margin-top:14px">
       <button type="button" class="btn ghost full" data-close-sheet>닫기</button>
     </div>`,
  );

  wrap.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.saveAcademy) {
      const target = ITEMS.find((x) => x.id === btn.dataset.saveAcademy);
      if (target) {
        openSaveAcademySheet({
          academyId: target.id,
          name: target.name,
          type: target.type,
          subject: target.subject,
          grade: target.grades?.[0] || 'm2',
          monthlyFee: target.monthlyFee,
          sourceFee: target.monthlyFee,
        });
      }
    } else if (btn.dataset.memoAcademy) {
      const target = ITEMS.find((x) => x.id === btn.dataset.memoAcademy);
      if (target) {
        openConsultMemoSheet({
          academyName: target.name,
          subject: target.subject,
          grade: target.grades?.[0] || 'm2',
          quotedFee: target.monthlyFee,
        });
      }
    }
  });
}

function renderMarketTab() {
  const filtered = filterRecords(ITEMS, { subject, grade, type: typeFilter });
  const dist = computeDistribution(filtered);
  const parsedConsult = parseFeeInput(consultInput);
  const rank = parsedConsult ? rankConsultFee(filtered, parsedConsult) : null;

  const span = Math.max(1, dist.max - dist.min);
  const p25Pct = dist.count ? Math.round(((dist.p25 - dist.min) / span) * 100) : 25;
  const medPct = dist.count ? Math.round(((dist.median - dist.min) / span) * 100) : 50;
  const p75Pct = dist.count ? Math.round(((dist.p75 - dist.min) / span) * 100) : 75;

  const subjectPills = SUBJECTS.map(
    (s) => `<button class="pill ${subject === s.id ? 'on' : ''}" data-subject="${s.id}">${s.label}</button>`,
  ).join('');
  const gradePills = GRADES.map(
    (g) => `<button class="pill soft ${grade === g.id ? 'on' : ''}" data-grade="${g.id}">${g.label}</button>`,
  ).join('');
  const typePills = TYPES.map(
    (t) => `<button class="pill soft ${typeFilter === t.id ? 'on' : ''}" data-type="${t.id}">${t.label}</button>`,
  ).join('');

  return `
    <section class="card">
      <div class="seg-row" role="group" aria-label="과목 선택">${subjectPills}</div>
      <div class="seg-row" role="group" aria-label="학년 선택">${gradePills}</div>
      <div class="seg-row" role="group" aria-label="기관 구분">${typePills}</div>
    </section>

    <div class="date-bar" role="status">
      <strong>자료 기준일</strong>
      <span>${escapeHtml(META.dateNotice)}</span>
    </div>

    <section class="card" aria-label="신고 교습비 분포">
      <div class="card-head">
        <h2>${subjectLabel(subject)} · ${gradeLabel(grade)} 신고 교습비</h2>
        <span class="badge">${typeLabel(typeFilter)} ${dist.count}건</span>
      </div>
      ${
        dist.count
          ? `
        <div class="hero-fee">
          <div>
            <span class="label">월 교습비 중앙값</span>
            <span class="num">${formatManwon(dist.median)}</span>
          </div>
          <div class="meta">
            학원 ${dist.academyCount}건 (${escapeHtml(META.sources.academy.asOf)})<br/>
            교습소 ${dist.gyoseupsoCount}건 (${escapeHtml(META.sources.gyoseupso.asOf)})
          </div>
        </div>

        <div class="quartiles">
          <div class="q-box">
            <span class="k">하위 25%</span>
            <span class="v">${formatManwon(dist.p25)}</span>
          </div>
          <div class="q-box mid">
            <span class="k">중앙값</span>
            <span class="v">${formatManwon(dist.median)}</span>
          </div>
          <div class="q-box">
            <span class="k">상위 25%</span>
            <span class="v">${formatManwon(dist.p75)}</span>
          </div>
        </div>

        ${
          dist.perMinuteCount
            ? `<p class="disclaimer" style="margin-top:8px">
                1분당 교습비 중앙값 <strong>${formatWon(dist.medianPerMinute)}/분</strong>
                (하위 25% ${formatWon(dist.p25PerMinute)} ~ 상위 25% ${formatWon(dist.p75PerMinute)}) ·
                강남서초 조정기준 ${subject === 'english' ? '어학 299원/분' : '보습 단과 280원/분'} (논술 302원/분)
              </p>`
            : ''
        }

        <div class="dist-track-wrap">
          ${rank ? `<span class="dist-user-pin" style="left:${Math.max(12, Math.min(88, rank.positionPct))}%">내 상담가 ${formatManwon(rank.amount)}</span>` : ''}
          <div class="dist-track">
            <div class="dist-iqr" style="left:${p25Pct}%;width:${Math.max(4, p75Pct - p25Pct)}%"></div>
            <div class="dist-median-dot" style="left:${medPct}%" title="중앙값"></div>
          </div>
          <div class="dist-axis">
            <span>최저 ${formatManwon(dist.min)}</span>
            <span>중앙 ${formatManwon(dist.median)}</span>
            <span>최고 ${formatManwon(dist.max)}</span>
          </div>
        </div>
      `
          : `<p class="empty">선택한 조건의 신고 교습비 자료가 아직 없어요.</p>`
      }
      <p class="disclaimer">${escapeHtml(META.disclaimer)}</p>
    </section>

    <section class="card" aria-label="상담 금액 위치 계산">
      <div class="card-head">
        <h2>상담받은 금액, 100곳 중 몇 번째?</h2>
      </div>
      <p style="margin:0;font-size:13px;color:var(--sub)">월 교습비를 만원 단위(예: 52) 또는 원 단위(예: 520000)로 입력해 보세요.</p>
      <div class="input-row">
        <input id="consultInput" inputmode="decimal" value="${escapeHtml(consultInput)}" placeholder="예) 52 (52만원)" aria-label="상담 월 교습비 입력" />
        ${consultInput ? `<button type="button" class="btn ghost sm" id="clearConsult">지우기</button>` : ''}
      </div>
      <div class="quick-chips">
        <button type="button" class="quick-chip" data-quick-fee="35">35만원</button>
        <button type="button" class="quick-chip" data-quick-fee="45">45만원</button>
        <button type="button" class="quick-chip" data-quick-fee="55">55만원</button>
        <button type="button" class="quick-chip" data-quick-fee="65">65만원</button>
      </div>

      ${
        rank
          ? `
        <div class="rank-result ${rank.band}">
          <p class="rank-headline">낮은 순으로 <em>100곳 중 ${rank.rankOutOf100}번째</em>예요</p>
          <p class="rank-sub">${escapeHtml(rank.diffText)} · ${escapeHtml(rank.bandLabel)} (표본 ${rank.total}건 기준)</p>
          <p class="rank-sub">신고 교습비 기준 비교이며 교재비·모의고사비·차량비는 제외된 금액이에요.</p>
          <div style="margin-top:10px;display:flex;gap:8px">
            <button type="button" class="btn tonal sm" id="saveConsultAsMemo">이 금액 상담 메모 저장</button>
          </div>
        </div>
      `
          : consultInput
            ? `<p class="rank-sub" style="color:var(--red);margin-top:8px">금액을 숫자로 입력해 주세요 (예: 48 또는 480000).</p>`
            : ''
      }
    </section>

    ${
      !state.shortcutDismissed
        ? `
      <section class="shortcut-card">
        <div>
          <h3>홈 화면에 바로가기 두기</h3>
          <p>학원 상담 갈 때 1초 만에 시세를 다시 열 수 있어요.</p>
          <div style="margin-top:8px;display:flex;gap:6px">
            <button type="button" class="btn tonal sm" id="openShortcutGuide">추가 방법 보기</button>
            <button type="button" class="btn ghost sm" id="dismissShortcut">닫기</button>
          </div>
        </div>
      </section>
    `
        : ''
    }
  `;
}

function renderSearchTab() {
  const hasQuery = Boolean(searchQuery.trim());
  const results = searchAcademies(ITEMS, searchQuery, {
    subject: searchSubject,
    grade: 'all',
    type: searchType,
    includeExcluded: hasQuery,
  });

  const rows = results
    .map((item) => {
      const isAca = item.type === 'academy';
      const gradesText = (item.grades || []).map(gradeLabel).join('·');
      const scaleText = formatCourseScale(item.monthlyMinutes);
      const perMinVal = getPerMinuteFee(item);
      const perMin = perMinVal ? ` · 분당 ${perMinVal}원` : '';
      const periodTag = item.rawPeriod ? ` · ${item.period}` : '';
      const exclusionReason = getMarketExclusionReason(item);
      const excluded = exclusionReason !== null;
      const excludeNote =
        exclusionReason === 'short'
          ? ' · 월 8시간 미만(시세 제외)'
          : exclusionReason === 'outlier'
            ? ' · 분당 100원 미만(시세 제외)'
            : '';
      const totalCourses = ACADEMY_COURSE_COUNT.get(`${item.name}|${item.address || ''}`) || 1;
      return `<li class="academy-item">
        <div class="academy-top">
          <button type="button" class="academy-name-btn" data-detail-academy="${escapeHtml(item.id)}">
            <span class="academy-name">${escapeHtml(item.name)}</span>
            <span class="academy-detail-hint">상세 ›</span>
          </button>
        </div>
        <div class="academy-price-row">
          <span class="academy-fee">월 ${formatManwon(item.monthlyFee)}</span>
          ${scaleText ? `<span class="academy-scale">${escapeHtml(scaleText)}</span>` : ''}
        </div>
        <div class="badges">
          <span class="badge ${isAca ? 'aca' : 'gyo'}">${isAca ? `학원 (${escapeHtml(item.asOf)} 기준)` : `교습소 (${escapeHtml(item.asOf)})`}</span>
          <span class="badge">${subjectLabel(item.subject)}</span>
          <span class="badge">${escapeHtml(gradesText)}</span>
          ${excluded ? '<span class="badge short">단기 강좌</span>' : ''}
        </div>
        <p class="academy-meta">${escapeHtml(item.course)}${escapeHtml(perMin)}${escapeHtml(periodTag)}${escapeHtml(excludeNote)} · ${escapeHtml(item.address)}</p>
        <div class="academy-actions">
          <button type="button" class="btn ghost sm" data-detail-academy="${escapeHtml(item.id)}">학원 상세${totalCourses > 1 ? ` (${totalCourses})` : ''}</button>
          <button type="button" class="btn tonal sm" data-save-academy="${escapeHtml(item.id)}">+ 내 학원 저장</button>
          <button type="button" class="btn ghost sm" data-memo-academy="${escapeHtml(item.id)}">상담 메모</button>
        </div>
      </li>`;
    })
    .join('');

  return `
    <section class="card">
      <div class="card-head">
        <h2>대치동 학원·교습소 검색</h2>
        <span class="badge">${results.length}건</span>
      </div>
      <input id="searchInput" type="search" value="${escapeHtml(searchQuery)}" placeholder="학원·교습소 이름, 과정, 도로명 검색" aria-label="학원 이름 검색" />
      <div class="seg-row" style="margin-top:8px">
        <button class="pill soft ${searchSubject === 'all' ? 'on' : ''}" data-s-subj="all">수학·영어</button>
        <button class="pill soft ${searchSubject === 'math' ? 'on' : ''}" data-s-subj="math">수학</button>
        <button class="pill soft ${searchSubject === 'english' ? 'on' : ''}" data-s-subj="english">영어</button>
        <button class="pill soft ${searchType === 'academy' ? 'on' : ''}" data-s-type="${searchType === 'academy' ? 'all' : 'academy'}">학원만</button>
        <button class="pill soft ${searchType === 'gyoseupso' ? 'on' : ''}" data-s-type="${searchType === 'gyoseupso' ? 'all' : 'gyoseupso'}">교습소만</button>
      </div>
      <p class="disclaimer">학원이 신고한 강좌별 교습비, 월 8시간 미만 단기 강좌는 시세에서 제외 · 단기 강좌는 학원 상세 또는 검색 시 확인할 수 있어요.</p>
    </section>

    <section class="card">
      ${results.length ? `<ul class="list">${rows}</ul>` : '<p class="empty">검색 조건에 맞는 대치동 학원·교습소가 없어요.</p>'}
    </section>
  `;
}

function renderMyTab() {
  const totals = computeSiblingTotals(state);
  const childMap = Object.fromEntries(state.children.map((c) => [c.id, c]));

  const siblingRows = totals.byChild
    .map(
      (row) => `
      <div class="sibling-row">
        <div>
          <div class="sibling-name">${escapeHtml(row.child.name)} <span class="badge">${gradeLabel(row.child.grade)}</span></div>
          <div class="sibling-sub">저장된 학원 ${row.count}곳</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <span class="sibling-amt">${formatWon(row.total)}</span>
          ${state.children.length > 1 ? `<button type="button" class="btn danger sm" data-remove-child="${escapeHtml(row.child.id)}">삭제</button>` : ''}
        </div>
      </div>`,
    )
    .join('');

  const filteredAcademies =
    selectedChildFilter === 'all'
      ? state.savedAcademies
      : state.savedAcademies.filter((a) => a.childId === selectedChildFilter);

  const savedRows = filteredAcademies
    .map((a) => {
      const child = childMap[a.childId];
      const diffNote = a.sourceFee ? ` (신고 ${formatManwon(a.sourceFee)})` : '';
      return `<li class="academy-item">
        <div class="academy-top">
          <p class="academy-name">${escapeHtml(a.name)}</p>
          <span class="academy-fee">월 ${formatWon(a.monthlyFee)}</span>
        </div>
        <div class="badges">
          <span class="badge aca">${escapeHtml(child?.name || '자녀')}</span>
          <span class="badge">${subjectLabel(a.subject)} · ${gradeLabel(a.grade)}</span>
          <span class="badge">${typeLabel(a.type)}</span>
        </div>
        <p class="academy-meta">${a.memo ? escapeHtml(a.memo) : '메모 없음'}${escapeHtml(diffNote)}</p>
        <div class="academy-actions">
          <button type="button" class="btn ghost sm" data-edit-saved="${escapeHtml(a.id)}">수정</button>
          <button type="button" class="btn danger sm" data-del-saved="${escapeHtml(a.id)}">삭제</button>
        </div>
      </li>`;
    })
    .join('');

  const memoRows = state.consultMemos
    .map((m) => {
      const child = childMap[m.childId];
      return `<li class="academy-item">
        <div class="academy-top">
          <p class="academy-name">${escapeHtml(m.academyName)}</p>
          <span class="academy-fee">${m.quotedFee ? `월 ${formatManwon(m.quotedFee)}` : ''}</span>
        </div>
        <div class="badges">
          <span class="badge">${escapeHtml(child?.name || '자녀')}</span>
          <span class="badge">${subjectLabel(m.subject)} · ${gradeLabel(m.grade)}</span>
          ${m.rankOutOf100 ? `<span class="badge aca">100곳 중 ${m.rankOutOf100}번째</span>` : ''}
          ${m.date ? `<span class="badge">${escapeHtml(m.date)}</span>` : ''}
        </div>
        ${m.note ? `<p class="academy-meta">${escapeHtml(m.note)}</p>` : ''}
        <div class="academy-actions">
          <button type="button" class="btn danger sm" data-del-memo="${escapeHtml(m.id)}">삭제</button>
        </div>
      </li>`;
    })
    .join('');

  const childFilterPills = [
    `<button class="pill soft ${selectedChildFilter === 'all' ? 'on' : ''}" data-child-filter="all">전체</button>`,
    ...state.children.map(
      (c) =>
        `<button class="pill soft ${selectedChildFilter === c.id ? 'on' : ''}" data-child-filter="${escapeHtml(c.id)}">${escapeHtml(c.name)}</button>`,
    ),
  ].join('');

  return `
    <section class="card" aria-label="형제별 월 합계">
      <div class="card-head">
        <h2>형제별 월 학원비 합계</h2>
        <button type="button" class="btn tonal sm" id="addChildBtn">+ 형제 추가</button>
      </div>
      <div class="total-banner">
        <div>
          <span class="sibling-sub">우리 집 월 합계 (${totals.totalCount}곳)</span>
        </div>
        <span class="big">${formatWon(totals.grandTotal)}</span>
      </div>
      <div>${siblingRows}</div>
      <p class="disclaimer">교재비·차량비 등 기타경비는 포함되지 않으며, 로그인 없이 이 기기에만 저장돼요.</p>
    </section>

    <section class="card" aria-label="내 학원 목록">
      <div class="card-head">
        <h2>내 학원 (${state.savedAcademies.length})</h2>
        <button type="button" class="btn primary sm" id="addCustomAcademy">+ 직접 추가</button>
      </div>
      <div class="seg-row">${childFilterPills}</div>
      ${
        filteredAcademies.length
          ? `<ul class="list">${savedRows}</ul>`
          : '<p class="empty">저장된 학원이 없어요. 학원 검색에서 추가하거나 직접 입력해 보세요.</p>'
      }
    </section>

    <section class="card" aria-label="상담 메모">
      <div class="card-head">
        <h2>상담 메모 (기기 저장)</h2>
        <button type="button" class="btn tonal sm" id="addMemoBtn">+ 메모 작성</button>
      </div>
      ${
        state.consultMemos.length
          ? `<ul class="list">${memoRows}</ul>`
          : '<p class="empty">상담 때 들은 금액과 반 구성, 교재비·차량비 조건을 기록해 두세요.</p>'
      }
    </section>

    <section class="card">
      <div class="card-head">
        <h2>홈 화면 바로가기</h2>
        <button type="button" class="btn ghost sm" id="openShortcutGuide">안내 보기</button>
      </div>
      <p style="margin:0;font-size:13px;color:var(--sub)">토스 우측 상단 <strong>⋯ → 홈 화면에 추가</strong>를 누르면 상담 전후 바로 열 수 있어요.</p>
    </section>
  `;
}

function render() {
  const activeId = document.activeElement?.id;
  const selStart = document.activeElement?.selectionStart;

  view.innerHTML = `
    <header class="top">
      <span class="top-badge">서울 강남구 대치동 · 수학·영어 중등</span>
      <h1>대치동 학원비 시세</h1>
      <p class="subtitle">로그인 없이 신고 교습비 분포 확인 · 기기 저장</p>
    </header>

    ${META.isSample ? `<div class="sample-banner" role="note">${escapeHtml(META.sampleNotice)}</div>` : ''}

    <nav class="tabs" role="tablist" aria-label="주요 화면">
      <button class="tab ${tab === 'market' ? 'active' : ''}" role="tab" aria-selected="${tab === 'market'}" data-tab="market">시세·순위</button>
      <button class="tab ${tab === 'search' ? 'active' : ''}" role="tab" aria-selected="${tab === 'search'}" data-tab="search">학원 검색</button>
      <button class="tab ${tab === 'my' ? 'active' : ''}" role="tab" aria-selected="${tab === 'my'}" data-tab="my" data-ad="${tab !== 'my' && interstitialReady() ? '1' : '0'}">${tab !== 'my' && interstitialReady() ? '<span class="ad-badge">AD</span>' : ''}내 학원 (${state.savedAcademies.length})</button>
    </nav>

    ${tab === 'market' ? renderMarketTab() : tab === 'search' ? renderSearchTab() : renderMyTab()}

    <footer class="footer-note">
      <p><strong>${escapeHtml(META.dateNotice)}</strong></p>
      <p>${escapeHtml(META.sourceCredit)}</p>
      <p>${escapeHtml(META.disclaimer)}</p>
      <p>모든 저장 정보(내 학원·형제 합계·상담 메모)는 로그인 없이 사용자 기기에만 보관돼요.</p>
    </footer>
  `;

  if (activeId === 'consultInput' || activeId === 'searchInput') {
    const el = document.getElementById(activeId);
    if (el) {
      el.focus();
      if (typeof selStart === 'number') el.setSelectionRange(selStart, selStart);
    }
  }
  syncBackHandler();
}

view.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;

  if (btn.dataset.tab) return switchTab(btn.dataset.tab, btn.dataset.ad === '1');
  if (btn.dataset.subject) {
    subject = btn.dataset.subject;
    return render();
  }
  if (btn.dataset.grade) {
    grade = btn.dataset.grade;
    return render();
  }
  if (btn.dataset.type) {
    typeFilter = btn.dataset.type;
    return render();
  }
  if (btn.dataset.quickFee) {
    consultInput = btn.dataset.quickFee;
    return render();
  }
  if (btn.id === 'clearConsult') {
    consultInput = '';
    return render();
  }
  if (btn.id === 'saveConsultAsMemo') {
    const filtered = filterRecords(ITEMS, { subject, grade, type: typeFilter });
    const parsed = parseFeeInput(consultInput);
    const rank = parsed ? rankConsultFee(filtered, parsed) : null;
    return openConsultMemoSheet({
      subject,
      grade: grade === 'all' ? 'm2' : grade,
      quotedFee: parsed || 0,
      rankOutOf100: rank?.rankOutOf100 || null,
    });
  }
  if (btn.id === 'openShortcutGuide') return openShortcutGuideSheet();
  if (btn.id === 'dismissShortcut') {
    state = { ...state, shortcutDismissed: true };
    persist();
    return render();
  }
  if (btn.dataset.sSubj) {
    searchSubject = btn.dataset.sSubj;
    return render();
  }
  if (btn.dataset.sType) {
    searchType = btn.dataset.sType;
    return render();
  }
  if (btn.dataset.detailAcademy) {
    const item = ITEMS.find((x) => x.id === btn.dataset.detailAcademy);
    if (item) return openAcademyDetailSheet(item);
  }
  if (btn.dataset.saveAcademy) {
    const item = ITEMS.find((x) => x.id === btn.dataset.saveAcademy);
    if (item) {
      return openSaveAcademySheet({
        academyId: item.id,
        name: item.name,
        type: item.type,
        subject: item.subject,
        grade: item.grades?.[0] || 'm2',
        monthlyFee: item.monthlyFee,
        sourceFee: item.monthlyFee,
      });
    }
  }
  if (btn.dataset.memoAcademy) {
    const item = ITEMS.find((x) => x.id === btn.dataset.memoAcademy);
    if (item) {
      return openConsultMemoSheet({
        academyName: item.name,
        subject: item.subject,
        grade: item.grades?.[0] || 'm2',
        quotedFee: item.monthlyFee,
      });
    }
  }
  if (btn.id === 'addChildBtn') return openAddChildSheet();
  if (btn.dataset.removeChild) {
    state = removeChild(state, btn.dataset.removeChild);
    if (selectedChildFilter === btn.dataset.removeChild) selectedChildFilter = 'all';
    persist();
    return render();
  }
  if (btn.dataset.childFilter) {
    selectedChildFilter = btn.dataset.childFilter;
    return render();
  }
  if (btn.id === 'addCustomAcademy') return openSaveAcademySheet({ subject, grade: grade === 'all' ? 'm2' : grade });
  if (btn.dataset.editSaved) {
    const entry = state.savedAcademies.find((x) => x.id === btn.dataset.editSaved);
    if (entry) return openSaveAcademySheet(entry);
  }
  if (btn.dataset.delSaved) {
    state = removeSavedAcademy(state, btn.dataset.delSaved);
    persist();
    return render();
  }
  if (btn.id === 'addMemoBtn') return openConsultMemoSheet();
  if (btn.dataset.delMemo) {
    state = removeConsultMemo(state, btn.dataset.delMemo);
    persist();
    return render();
  }
});

view.addEventListener('input', (e) => {
  if (e.target.id === 'consultInput') {
    consultInput = e.target.value;
    render();
  } else if (e.target.id === 'searchInput') {
    searchQuery = e.target.value;
    render();
  }
});

async function init() {
  state = normalizeState(await loadJSON(STORAGE_KEY, null));
  onInterstitialChange(() => render());
  render();
  startAds(document.getElementById('ad-banner'));
}

init();
