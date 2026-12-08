#!/usr/bin/env node
/**
 * 대치동 학원비 실데이터 변환 스크립트 (Aside 실데이터 주입용)
 *
 * 사용법:
 *   node scripts/import-tuition-data.mjs \
 *     --gyoseupso ./raw/oa-20528-daechi.json \
 *     --academy ./raw/edu-gangnam-2026-01.json \
 *     --academy-date "2026.1.1 기준" \
 *     --gyoseupso-date "2026.12 최신" \
 *     --out ./src/data/tuition-data.json
 *
 * - OA-20528 (서울시 학원·교습소정보)에서 대치동 + 수학/영어 + 중등 교습소를 추출
 * - 교육청 연 1회 엑셀(JSON/CSV 변환본)에서 대치동 + 수학/영어 + 중등 학원을 추출
 * - 결과 JSON은 isSample: false 및 자료 기준일 분리 표기 메타데이터를 포함
 */
import fs from 'node:fs';
import path from 'node:path';

export function detectSubject(text) {
  const s = String(text || '');
  if (/수학|수리|연산|기하|미적분|확통/i.test(s)) return 'math';
  if (/영어|잉글리시|어학|토플|리딩|영문법|english/i.test(s)) return 'english';
  return null;
}

export function detectMiddleGrades(text) {
  const s = String(text || '');
  const grades = [];
  if (/중\s*1|중등\s*1/i.test(s)) grades.push('m1');
  if (/중\s*2|중등\s*2/i.test(s)) grades.push('m2');
  if (/중\s*3|중등\s*3/i.test(s)) grades.push('m3');
  if (!grades.length && /중등|중학/i.test(s)) return ['m1', 'm2', 'm3'];
  return grades;
}

export function parseMonthlyFee(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  const s = String(raw || '');
  const m = s.match(/([\d,]{5,9})/);
  if (!m) return 0;
  const v = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(v) && v >= 50000 && v <= 5000000 ? Math.round(v) : 0;
}

export function normalizeOA20528Rows(rows, gyoseupsoAsOf = '최신') {
  const out = [];
  for (let i = 0; i < (rows || []).length; i += 1) {
    const r = rows[i] || {};
    const addr = String(r.FA_RDNMA || r.ADDR || r.address || '');
    if (!addr.includes('대치')) continue;

    const kind = String(r.ACA_INSTI_SC_NM || r.type || '');
    const isGyoseupso = kind.includes('교습소') || kind === 'gyoseupso';
    if (!isGyoseupso) continue;

    const name = String(r.ACA_NM || r.name || '').trim();
    const course = String(r.LE_CRSE_NM || r.LE_CRSE_LIST_NM || r.course || '').trim();
    const feeText = String(r.PSNBY_THCC_CNTNT || r.monthlyFee || '');
    const subject = detectSubject(`${course} ${name} ${feeText}`);
    const grades = detectMiddleGrades(`${course} ${feeText} ${name}`);
    const monthlyFee = parseMonthlyFee(r.monthlyFee || feeText);
    if (!name || !subject || !grades.length || !monthlyFee) continue;

    out.push({
      id: `oa20528-${r.ACA_ASNUM || i}`,
      name,
      type: 'gyoseupso',
      subject,
      grades,
      course: course || `${subject === 'math' ? '중등 수학' : '중등 영어'}`,
      monthlyFee,
      monthlyMinutes: Number(r.monthlyMinutes) || 0,
      address: addr.trim(),
      asOf: gyoseupsoAsOf,
      sourceCode: 'OA-20528',
    });
  }
  return out;
}

export function normalizeAcademyRows(rows, academyAsOf = '2026.1.1') {
  const out = [];
  for (let i = 0; i < (rows || []).length; i += 1) {
    const r = rows[i] || {};
    const addr = String(r.주소 || r.도로명주소 || r.FA_RDNMA || r.address || '');
    if (addr && !addr.includes('대치')) continue;

    const name = String(r.학원명 || r.ACA_NM || r.name || '').trim();
    const course = String(r.교습과정 || r.교습과목 || r.course || '').trim();
    const subject = r.subject === 'math' || r.subject === 'english' ? r.subject : detectSubject(`${course} ${name}`);
    const grades = Array.isArray(r.grades) && r.grades.length ? r.grades : detectMiddleGrades(`${course} ${r.학년 || ''}`);
    const monthlyFee = parseMonthlyFee(r.monthlyFee ?? r.교습비 ?? r.월교습비);
    if (!name || !subject || !grades.length || !monthlyFee) continue;

    out.push({
      id: `edu-${r.학원지정번호 || r.id || i}`,
      name,
      type: 'academy',
      subject,
      grades,
      course: course || `${subject === 'math' ? '중등 수학' : '중등 영어'}`,
      monthlyFee,
      monthlyMinutes: Number(r.monthlyMinutes || r.교습시간분 || 0),
      address: addr.trim() || '서울 강남구 대치동',
      asOf: academyAsOf,
      sourceCode: 'EDU-2026-01',
    });
  }
  return out;
}

export function buildDataset({ academyRows = [], gyoseupsoRows = [], academyDate = '2026.1.1 기준', gyoseupsoDate = '최신' }) {
  const academies = normalizeAcademyRows(academyRows, academyDate.replace(/\s*기준$/, ''));
  const gyoseupsos = normalizeOA20528Rows(gyoseupsoRows, gyoseupsoDate);
  return {
    meta: {
      region: '서울 강남구 대치동',
      scope: '수학·영어 중등(중1~중3)',
      isSample: false,
      sources: {
        academy: {
          label: '학원',
          authority: '강남서초교육지원청 신고 교습비',
          asOf: academyDate,
          note: '교육청 연 1회 공개 엑셀 기준',
        },
        gyoseupso: {
          label: '교습소',
          authority: '서울시 열린데이터광장 학원·교습소정보(OA-20528)',
          asOf: gyoseupsoDate,
          note: '서울 열린데이터 OA-20528 대치동 교습소 신고 교습비 기준',
        },
      },
      dateNotice: `교육청 신고 교습비, 학원 ${academyDate} / 교습소 ${gyoseupsoDate}`,
      sourceCredit: '출처: 서울시 열린데이터광장 학원·교습소정보(OA-20528) · 강남서초교육지원청 신고 교습비',
      disclaimer: '교육청 신고 교습비 기준이며 교재비·모의고사비·차량비 등 기타경비는 포함되지 않아요.',
    },
    items: [...academies, ...gyoseupsos],
  };
}

function readJsonArray(filePath) {
  if (!filePath) return [];
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (Array.isArray(raw)) return raw;
  if (raw?.neisInfo?.row) return raw.neisInfo.row;
  if (raw?.SeoulAcademyInfo?.row) return raw.SeoulAcademyInfo.row;
  if (Array.isArray(raw?.items)) return raw.items;
  return [];
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('import-tuition-data.mjs')) {
  const args = process.argv.slice(2);
  const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : '';
  };
  const gyoseupsoPath = getArg('--gyoseupso');
  const academyPath = getArg('--academy');
  const outPath = getArg('--out') || path.resolve('src/data/tuition-data.json');
  const academyDate = getArg('--academy-date') || '2026.1.1 기준';
  const gyoseupsoDate = getArg('--gyoseupso-date') || '최신';

  if (gyoseupsoPath || academyPath) {
    const dataset = buildDataset({
      academyRows: readJsonArray(academyPath),
      gyoseupsoRows: readJsonArray(gyoseupsoPath),
      academyDate,
      gyoseupsoDate,
    });
    fs.writeFileSync(outPath, JSON.stringify(dataset, null, 2), 'utf8');
    console.log(`Saved ${dataset.items.length} records to ${outPath}`);
  }
}
