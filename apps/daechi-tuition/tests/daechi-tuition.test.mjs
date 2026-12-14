import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  MARKET_FILTER_RULES,
  formatCourseScale,
  getMarketExclusionReason,
  isMarketEligible,
  parseFeeInput,
  filterRecords,
  computeDistribution,
  rankConsultFee,
  searchAcademies,
  getAcademyCourses,
  filterByBands,
  groupByAcademy,
  sameNameCourseLabels,
  weeklyHours,
  tidyAddress,
} from '../src/stats.js';
import {
  createInitialState,
  addChild,
  removeChild,
  upsertSavedAcademy,
  removeSavedAcademy,
  addConsultMemo,
  removeConsultMemo,
  computeSiblingTotals,
  normalizeState,
} from '../src/store.js';
import { buildDataset, normalizePeriod, parseMultiCourseFeeText } from '../scripts/import-tuition-data.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const dataset = JSON.parse(fs.readFileSync(path.join(appRoot, 'src/data/tuition-data.json'), 'utf8'));

test('parseFeeInput handles manwon and won inputs accurately', () => {
  assert.equal(parseFeeInput('52'), 520000);
  assert.equal(parseFeeInput('48.5'), 485000);
  assert.equal(parseFeeInput('52만원'), 520000);
  assert.equal(parseFeeInput('52만 5천원'), 525000);
  assert.equal(parseFeeInput('520,000원'), 520000);
  assert.equal(parseFeeInput('520000'), 520000);
  assert.equal(parseFeeInput(''), null);
  assert.equal(parseFeeInput('abc'), null);
});

test('computeDistribution calculates median and Q1/Q3 correctly', () => {
  const sample = [
    { monthlyFee: 300000, type: 'gyoseupso' },
    { monthlyFee: 400000, type: 'gyoseupso' },
    { monthlyFee: 500000, type: 'academy' },
    { monthlyFee: 600000, type: 'academy' },
    { monthlyFee: 700000, type: 'academy' },
  ];
  const dist = computeDistribution(sample);
  assert.equal(dist.count, 5);
  assert.equal(dist.academyCount, 3);
  assert.equal(dist.gyoseupsoCount, 2);
  assert.equal(dist.min, 300000);
  assert.equal(dist.p25, 400000);
  assert.equal(dist.median, 500000);
  assert.equal(dist.p75, 600000);
  assert.equal(dist.max, 700000);
});

test('rankConsultFee returns 1..100 ranking and band', () => {
  const mathRecords = filterRecords(dataset.items, { subject: 'math', grade: 'all', type: 'all' });
  const dist = computeDistribution(mathRecords);

  const low = rankConsultFee(mathRecords, Math.max(10000, dist.min - 10000));
  assert.ok(low.rankOutOf100 >= 1 && low.rankOutOf100 <= 5);
  assert.equal(low.band, 'lower');

  const mid = rankConsultFee(mathRecords, dist.median);
  assert.ok(mid.rankOutOf100 >= 40 && mid.rankOutOf100 <= 60);
  assert.equal(mid.band, 'middle');

  const high = rankConsultFee(mathRecords, dist.max + 100000);
  assert.ok(high.rankOutOf100 >= 96 && high.rankOutOf100 <= 100);
  assert.equal(high.band, 'upper');
});

test('market exclusion rules filter short courses (<480m) and low per-minute outliers (<100 won/m)', () => {
  assert.equal(MARKET_FILTER_RULES.MIN_MONTHLY_MINUTES, 480);
  assert.equal(MARKET_FILTER_RULES.MIN_PER_MINUTE_FEE, 100);

  // 480분 미만 단기 강좌 제외
  assert.equal(getMarketExclusionReason({ monthlyFee: 50000, monthlyMinutes: 189, perMinuteFee: 265 }), 'short');
  assert.equal(getMarketExclusionReason({ monthlyFee: 120000, monthlyMinutes: 479, perMinuteFee: 251 }), 'short');
  assert.equal(isMarketEligible({ monthlyFee: 130000, monthlyMinutes: 480, perMinuteFee: 271 }), true);

  // 분당 100원 미만 이상값 제외 (예: CMS 6만원/1050분 = 57원/분)
  assert.equal(getMarketExclusionReason({ monthlyFee: 60000, monthlyMinutes: 1050, perMinuteFee: 57 }), 'outlier');
  assert.equal(getMarketExclusionReason({ monthlyFee: 60000, monthlyMinutes: 1050 }), 'outlier');
  assert.equal(getMarketExclusionReason({ monthlyFee: 99000, monthlyMinutes: 1000, perMinuteFee: 99 }), 'outlier');
  assert.equal(isMarketEligible({ monthlyFee: 100000, monthlyMinutes: 1000, perMinuteFee: 100 }), true);

  // 실데이터(1148건) 전체 분포: 1088건, 단기 31건 + 이상값 29건 제외, 최저 120,000원, 중앙값 430,000원
  const allDist = computeDistribution(dataset.items);
  assert.equal(allDist.count, 1088);
  assert.equal(allDist.excludedShortCount, 31);
  assert.equal(allDist.excludedOutlierCount, 29);
  assert.equal(allDist.excludedCount, 60);
  assert.equal(allDist.min, 120000);
  assert.equal(allDist.median, 430000);

  // 수학·영어 각 과목 최저 금액도 12만원 이상
  const mathDist = computeDistribution(filterRecords(dataset.items, { subject: 'math' }));
  const engDist = computeDistribution(filterRecords(dataset.items, { subject: 'english' }));
  assert.equal(mathDist.min, 120000);
  assert.equal(engDist.min, 120000);

  // 순위 계산도 동일 제외 표본 기준
  const mathRecords = filterRecords(dataset.items, { subject: 'math' });
  const rank = rankConsultFee(mathRecords, mathDist.min);
  assert.equal(rank.total, mathDist.count);
  assert.ok(rank.rankOutOf100 >= 1 && rank.rankOutOf100 <= 5);
});

test('formatCourseScale formats monthly hours and estimated weekly sessions', () => {
  assert.equal(formatCourseScale(189), '월 3.2시간(주 약 1회)');
  assert.equal(formatCourseScale(480), '월 8시간(주 약 1회)');
  assert.equal(formatCourseScale(960), '월 16시간(주 약 2회)');
  assert.equal(formatCourseScale(1512), '월 25.2시간(주 약 2회)');
  assert.equal(formatCourseScale(2160), '월 36시간(주 약 3회)');
  assert.equal(formatCourseScale(6048), '월 100.8시간(주 약 7회)');
  assert.equal(formatCourseScale(0), '');
});

test('searchAcademies does not hide excluded courses on search and getAcademyCourses splits regular vs excluded', () => {
  // 검색 시 제외 강좌를 숨기지 않음
  const shortSearch = searchAcademies(dataset.items, '중등수학7');
  assert.ok(shortSearch.some((x) => x.name === '규연수학전문학원' && x.monthlyFee === 50000));

  const outlierSearch = searchAcademies(dataset.items, '중등수학단과D');
  assert.ok(outlierSearch.some((x) => x.name.includes('CMS') && x.monthlyFee === 60000));

  const onlyExcludedSearch = searchAcademies(dataset.items, '슈퍼브레인');
  assert.ok(onlyExcludedSearch.length > 0);

  // 기본 목록(includeExcluded: false)에서는 12만원 미만 비현실적 금액 제외
  const browseList = searchAcademies(dataset.items, '', { includeExcluded: false });
  assert.equal(browseList.length, 1088);
  assert.ok(browseList.every((x) => x.monthlyFee >= 120000));

  // 학원 상세 강좌 분리
  const gyuyeon = dataset.items.find((x) => x.name === '규연수학전문학원');
  const detail = getAcademyCourses(dataset.items, gyuyeon);
  assert.ok(detail.regular.length > 0);
  assert.ok(detail.excluded.length > 0);
  assert.equal(detail.regular.length + detail.excluded.length, detail.all.length);
  assert.ok(detail.excluded.some((x) => x.course === '중등수학7'));
});

test('searchAcademies filters by name, subject, and type', () => {
  const mathOnly = searchAcademies(dataset.items, '', { subject: 'math' });
  assert.ok(mathOnly.length > 0);
  assert.ok(mathOnly.every((x) => x.subject === 'math'));

  const gyoOnly = searchAcademies(dataset.items, '교습소', { type: 'gyoseupso' });
  assert.ok(gyoOnly.length > 0);
  assert.ok(gyoOnly.every((x) => x.type === 'gyoseupso'));
});

test('store calculates sibling monthly totals and manages memos locally', () => {
  let st = createInitialState();
  st = addChild(st, { name: '둘째', grade: 'm1' });
  assert.equal(st.children.length, 2);

  const [c1, c2] = st.children;
  st = upsertSavedAcademy(st, { childId: c1.id, name: '대치수학A', subject: 'math', grade: 'm2', monthlyFee: 500000 });
  st = upsertSavedAcademy(st, { childId: c1.id, name: '대치영어A', subject: 'english', grade: 'm2', monthlyFee: 450000 });
  st = upsertSavedAcademy(st, { childId: c2.id, name: '대치수학B', subject: 'math', grade: 'm1', monthlyFee: 380000 });

  const totals = computeSiblingTotals(st);
  assert.equal(totals.grandTotal, 1330000);
  assert.equal(totals.byChild[0].total, 950000);
  assert.equal(totals.byChild[1].total, 380000);

  st = addConsultMemo(st, {
    childId: c1.id,
    academyName: '대치수학A',
    subject: 'math',
    grade: 'm2',
    quotedFee: 520000,
    rankOutOf100: 64,
    note: '교재비 별도 4만원',
    date: '2026-12-08',
  });
  assert.equal(st.consultMemos.length, 1);

  const reloaded = normalizeState(JSON.parse(JSON.stringify(st)));
  assert.equal(reloaded.savedAcademies.length, 3);
  assert.equal(reloaded.consultMemos.length, 1);

  st = removeSavedAcademy(st, st.savedAcademies[0].id);
  assert.equal(st.savedAcademies.length, 2);
  st = removeConsultMemo(st, st.consultMemos[0].id);
  assert.equal(st.consultMemos.length, 0);
  st = removeChild(st, c2.id);
  assert.equal(st.children.length, 1);
});

test('import-tuition-data handles multi-course, weekly, multi-month, and Daechi-only filtering', () => {
  const built = buildDataset({
    academyRows: [
      {
        학원명: '대치테스트수학학원',
        학원주소: '서울 강남구 대치동 123',
        교습과정: '보습',
        '교습과목(반)': '중등 수학 중2',
        교습기간: '1개월 0일',
        '총교습시간(분)': 1800,
        교습비: 510000,
      },
      {
        학원명: '대치주단위학원',
        학원주소: '서울 강남구 대치동 456',
        교습과정: '보습',
        '교습과목(반)': '중등영어4',
        교습기간: '0개월 21일',
        '총교습시간(분)': 720,
        교습비: 217440,
      },
      {
        학원명: '대치2개월특강학원',
        학원주소: '서울 강남구 대치동 789',
        교습과정: '보습',
        '교습과목(반)': '중등수학(3)',
        교습기간: '2개월 0일',
        '총교습시간(분)': 2268,
        교습비: 600000,
      },
      {
        학원명: '대치1일체험학원',
        학원주소: '서울 강남구 대치동 111',
        교습과정: '보습',
        '교습과목(반)': '중등수학 체험',
        교습기간: '0개월 1일',
        '총교습시간(분)': 240,
        교습비: 70000,
      },
      {
        학원명: '개포오탐학원',
        학원주소: '서울 강남구 개포로109길 5, 대치종합상가 309호(개포동)',
        교습과정: '보습',
        '교습과목(반)': '중등수학',
        교습기간: '1개월 0일',
        '총교습시간(분)': 1680,
        교습비: 240000,
      },
    ],
    gyoseupsoRows: [
      {
        ACA_ASNUM: 'G100',
        ACA_INSTI_SC_NM: '교습소',
        ACA_NM: '대치테스트영어교습소',
        FA_RDNMA: '서울 강남구 대치동 456',
        LE_CRSE_NM: '보습',
        PSNBY_THCC_CNTNT: '초등영어:220000, 중등영어:360000, 중등영어(1주):100000',
      },
    ],
    academyDate: '2026.1.1 기준',
    gyoseupsoDate: '2026.1.1 기준',
  });
  assert.equal(built.meta.isSample, false);
  assert.match(built.meta.dateNotice, /학원 2026\.1\.1 기준 \/ 교습소 2026\.1\.1 기준/);
  // 3개 학원(1일체험·개포동 제외) + 2개 중등 교습소 과정(초등 제외)
  assert.equal(built.items.length, 5);
  assert.equal(built.items[0].perMinuteFee, 283);
  assert.equal(built.items[1].monthlyFee, 289920);
  assert.equal(built.items[1].perMinuteFee, 302);
  assert.equal(built.items[2].monthlyFee, 300000);
  assert.equal(built.items[2].perMinuteFee, 265);
  assert.equal(built.items[3].monthlyFee, 360000);
  assert.equal(built.items[4].monthlyFee, 400000);

  // 기간 파싱 오입력 제외
  assert.equal(normalizePeriod({ periodText: '1개월 240일', rawFee: 300000, rawMinutes: 1200 }), null);
  assert.equal(parseMultiCourseFeeText('초등수학:250000, 중등수학:480000').length, 2);
});

test('policy checks: real 2026 dataset, per-minute fees, disclaimer, and no cross-app links', () => {
  assert.equal(dataset.meta.isSample, false);
  assert.ok(dataset.items.length >= 1000);
  assert.ok(dataset.items.every((x) => x.address.includes('대치동')));
  assert.ok(dataset.items.every((x) => x.perMinuteFee > 0));
  assert.match(dataset.meta.sourceCredit, /OA-20528/);
  assert.match(dataset.meta.dateNotice, /학원 2026\.1\.1 기준/);
  assert.match(dataset.meta.dateNotice, /교습소 2026\.1\.1 기준/);
  assert.match(dataset.meta.disclaimer, /학원이 신고한 강좌별 교습비, 월 8시간 미만 단기 강좌는 시세에서 제외/);
  assert.match(dataset.meta.disclaimer, /교재비/);
  assert.match(dataset.meta.disclaimer, /차량비/);

  const mainSrc = fs.readFileSync(path.join(appRoot, 'src/main.js'), 'utf8');
  const htmlSrc = fs.readFileSync(path.join(appRoot, 'index.html'), 'utf8');
  const combined = `${mainSrc}\n${htmlSrc}`;

  // 다른 자사 미니앱으로 가는 링크 금지
  assert.doesNotMatch(combined, /daechi-parking|onemin-habit|oneline-spend|tower-stack|block-fill|intoss:\/\//i);
  // 외부 광고 SDK 금지
  assert.doesNotMatch(combined, /googlesyndication|adsbygoogle|adfit|kakao.*ad/i);
});

test('search: weekly hours, fee/hour bands, academy grouping and sorting', () => {
  const mk = (id, name, fee, minutes, course = '중등수학') => ({
    id,
    name,
    address: `${name} 주소`,
    type: 'academy',
    subject: 'math',
    grades: ['m1', 'm2', 'm3'],
    course,
    monthlyFee: fee,
    monthlyMinutes: minutes,
    perMinuteFee: Math.round(fee / minutes),
    asOf: '2026.1.1',
  });
  const items = [
    mk('a1', '나학원', 550000, 2268),
    mk('a2', '나학원', 500000, 2016),
    mk('b1', '가학원', 250000, 720),
    mk('c1', '다학원', 420000, 1512),
  ];
  // 2268분 / 60 / 4.2주 = 9시간
  assert.equal(Math.round(weeklyHours(items[0]) * 10) / 10, 9);
  assert.deepEqual(filterByBands(items, { feeBand: 'lt30' }).map((x) => x.id), ['b1']);
  assert.deepEqual(filterByBands(items, { feeBand: '30to50' }).map((x) => x.id), ['c1']);
  assert.deepEqual(filterByBands(items, { feeBand: 'gte50' }).map((x) => x.id).sort(), ['a1', 'a2']);
  assert.deepEqual(filterByBands(items, { hourBand: 'lt4' }).map((x) => x.id), ['b1']);
  assert.deepEqual(filterByBands(items, { hourBand: '4to8' }).map((x) => x.id), ['c1']);
  assert.deepEqual(filterByBands(items, { hourBand: 'gte8' }).map((x) => x.id).sort(), ['a1', 'a2']);

  const asc = groupByAcademy(items, 'fee-asc');
  assert.deepEqual(asc.map((g) => g.name), ['가학원', '다학원', '나학원']);
  const na = asc.find((g) => g.name === '나학원');
  assert.equal(na.courses.length, 2);
  assert.equal(na.minFee, 500000);
  assert.equal(na.maxFee, 550000);
  assert.deepEqual(groupByAcademy(items, 'fee-desc').map((g) => g.name), ['나학원', '다학원', '가학원']);
  assert.deepEqual(groupByAcademy(items, 'name').map((g) => g.name), ['가학원', '나학원', '다학원']);
  const hourly = groupByAcademy(items, 'hourly-asc');
  for (let i = 1; i < hourly.length; i += 1) assert.ok(hourly[i - 1].minHourly <= hourly[i].minHourly);

  const labels = sameNameCourseLabels(na.courses);
  assert.equal(labels.size, 2);
  assert.equal(labels.get('a1'), '같은 이름 · 수업시간 다른 반');
  assert.equal(sameNameCourseLabels([items[2]]).size, 0);
});

test('real data: same-name courses with different fees get labels, grouping keeps every course', () => {
  const groups = groupByAcademy(dataset.items, 'fee-asc');
  const total = groups.reduce((s, g) => s + g.courses.length, 0);
  assert.equal(total, dataset.items.length);
  const labelled = groups.reduce((s, g) => s + sameNameCourseLabels(g.courses).size, 0);
  assert.ok(labelled > 0);
});

test('store keeps one-time review flag and ignores legacy shortcut fields safely', () => {
  const s = normalizeState({
    ...createInitialState(),
    shortcutPrompted: true,
    shortcutDismissed: true,
    reviewRequested: true,
  });
  assert.equal(s.reviewRequested, true);
  assert.equal('shortcutPrompted' in s, false);
  assert.equal('shortcutDismissed' in s, false);
  const fresh = normalizeState(null);
  assert.equal(fresh.reviewRequested, false);
  assert.equal('shortcutPrompted' in fresh, false);
  assert.equal('shortcutDismissed' in fresh, false);
});

test('12/14: home-screen shortcut guide UI and state are completely removed while review/share remain', () => {
  const mainSrc = fs.readFileSync(path.join(appRoot, 'src/main.js'), 'utf8');
  const storeSrc = fs.readFileSync(path.join(appRoot, 'src/store.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(appRoot, 'src/style.css'), 'utf8');
  const htmlSrc = fs.readFileSync(path.join(appRoot, 'index.html'), 'utf8');
  const combined = `${mainSrc}\n${storeSrc}\n${cssSrc}\n${htmlSrc}`;

  assert.doesNotMatch(combined, /홈 화면/);
  assert.doesNotMatch(combined, /openShortcutGuide|dismissShortcut|shortcutPrompted|shortcutDismissed|shortcut-card/);
  assert.match(mainSrc, /requestReviewOnce\(\)/);
  assert.match(mainSrc, /shareScreen\(/);
});

test('policy: interstitial at most once per run, own-app share link only, analytics events present', () => {
  const platformSrc = fs.readFileSync(path.join(appRoot, 'src/platform.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(appRoot, 'src/main.js'), 'utf8');
  assert.match(platformSrc, /MAX_INTERSTITIALS_PER_RUN = 1/);
  const links = platformSrc.match(/intoss:\/\/[a-z-]+/g) || [];
  assert.ok(links.length > 0);
  for (const l of links) assert.equal(l, 'intoss://daechi-tuition');
  assert.match(mainSrc, /logEvent\('academy_save'/);
  assert.match(mainSrc, /'tuition_result_view'/);
});

test('12/13: tidyAddress removes empty comma slots in reported addresses', () => {
  assert.equal(tidyAddress('서울특별시 강남구 삼성로 212, , 3층301-6호 (대치동,은마아파트상가)'), '서울특별시 강남구 삼성로 212, 3층301-6호 (대치동,은마아파트상가)');
  assert.equal(tidyAddress('서울특별시 강남구 삼성로 155, , 511호, 512호 (대치동, 대치퍼스트빌딩)'), '서울특별시 강남구 삼성로 155, 511호, 512호 (대치동, 대치퍼스트빌딩)');
  assert.equal(tidyAddress('도곡로 408, 디마크빌딩 705 706호 (대치동)'), '도곡로 408, 디마크빌딩 705 706호 (대치동)');
  assert.equal(tidyAddress('도곡로 1,  , ( , 대치동)'), '도곡로 1, (대치동)');
  assert.equal(tidyAddress(null), '');
  const raw = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/data/tuition-data.json'), 'utf8'));
  assert.ok(raw.items.every((x) => !/,\s*,/.test(tidyAddress(x.address))), '데이터 전체에 ", ," 없음');
});
