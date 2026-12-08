import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  parseFeeInput,
  filterRecords,
  computeDistribution,
  rankConsultFee,
  searchAcademies,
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
