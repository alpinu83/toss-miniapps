#!/usr/bin/env node
/**
 * 대치동 학원비 실데이터 변환 스크립트
 *
 * 사용법:
 *   node scripts/import-tuition-data.mjs \
 *     --academy ./raw/edu-gangnam-academy-2026-01.json \
 *     --gyoseupso ./raw/edu-gangnam-gyoseupso-2026-01.json \
 *     --academy-date "2026.1.1 기준" \
 *     --gyoseupso-date "2026.1.1 기준" \
 *     --out ./src/data/tuition-data.json
 *
 * - 서울시교육청 연 1회 정보공개 엑셀(강남구1·2 학원, 강남권 교습소, 2026.1.1 기준) 및
 *   서울시 열린데이터광장 OA-20528 JSON에서 대치동 + 수학·영어 + 중등(중1~중3) 과정을 추출
 * - 교습기간(1개월, 2·3개월 합산, 3~6주 주당 금액 등)을 1개월(4주) 기준으로 정규화하고,
 *   원본 총교습시간(분)으로 1분당 교습비(perMinuteFee)를 계산
 * - 결과 JSON은 isSample: false 및 자료 기준일·출처 메타데이터를 포함
 */
import fs from 'node:fs';
import path from 'node:path';

const NON_TARGET_SUBJECT_RE =
  /국어|과학|물리|화학|생물|생명|지구|사회|역사|한국사|세계사|중국어|일본어|프랑스어|스페인어|독일어|한자|미술|음악|피아노|코딩|파이썬|정보|독서|토론|입시컨설팅|면접|자소서|진학/i;
const MATH_RE = /수학|수리|연산|기하|미적분|확통|대수|함수|경시|KMO|math/i;
const ENGLISH_RE =
  /영어|잉글리시|영문법|영독|리딩|토플|텝스|토익|어학|파닉스|스피킹|라이팅|보카|english|toefl|teps|reading|writing|grammar|vocab/i;
const ALLOWED_COURSE_TYPES = new Set([
  '보습·논술',
  '보습',
  '실용외국어(유아/초·중·고)',
  '외국어',
  '보통교과',
  '입시·논술',
  '',
]);

export function cleanText(v) {
  return String(v ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function isDaechiAddress(addr) {
  const s = cleanText(addr);
  return s.includes('대치동');
}

export function detectSubject(courseName, academyName = '', courseType = '') {
  const c = cleanText(courseName);
  const a = cleanText(academyName);
  const t = cleanText(courseType);

  const hasMathC = MATH_RE.test(c);
  const hasEngC = ENGLISH_RE.test(c);
  if (hasMathC && !hasEngC) return 'math';
  if (hasEngC && !hasMathC) return 'english';
  if (hasMathC && hasEngC) return null; // 수·영 통합반은 단일 과목 비교에서 제외

  // 과목명에 국어·과학·사회·제2외국어 등 타 과목이 명시된 경우 학원명에 수학/영어가 있어도 제외
  if (NON_TARGET_SUBJECT_RE.test(c) || /논술/i.test(c)) return null;

  const hasMathA = MATH_RE.test(a);
  const hasEngA = ENGLISH_RE.test(a);
  if (hasMathA && !hasEngA) return 'math';
  if (hasEngA && !hasMathA) return 'english';
  if (/외국어/i.test(t)) return 'english';
  return null;
}

export function detectMiddleGrades(text) {
  const s = cleanText(text);
  const grades = [];
  if (/중\s*1|중등\s*1|중학\s*1/i.test(s)) grades.push('m1');
  if (/중\s*2|중등\s*2|중학\s*2/i.test(s)) grades.push('m2');
  if (/중\s*3|중등\s*3|중학\s*3/i.test(s)) grades.push('m3');
  if (!grades.length && /중등|중학|중고등|초중등|중학생/i.test(s)) return ['m1', 'm2', 'm3'];
  return grades;
}

export function parseNumberValue(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  const cleaned = String(raw ?? '').replace(/[,\s원분]/g, '').trim();
  if (!cleaned) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

export function parseMonthlyFee(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const v = Math.round(raw);
    return v >= 50000 && v <= 5000000 ? v : 0;
  }
  const s = String(raw ?? '').trim();
  const num = parseNumberValue(s);
  if (num >= 50000 && num <= 5000000) return num;
  const m = s.match(/([\d,]{5,9})/);
  if (!m) return 0;
  const v = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(v) && v >= 50000 && v <= 5000000 ? Math.round(v) : 0;
}

/**
 * 교육청 엑셀의 교습기간("M개월 D일")을 해석해 월(4주) 환산 배수를 계산한다.
 * - 1개월 0일, 0개월 28~31일: 1개월 기준 그대로 (factor = 1)
 * - 2개월 0일 ~ 12개월 0일: M개월 합계 → 1/M 월 환산
 * - 0개월 7/14/21/28/35/42일: 주 단위 → 4주(28일) 월 환산 (factor = 28 / D)
 * - 1개월 21/28/35/42일: 교육청 NEIS에 "1개월"과 주 단위 일수(21·28·35·42일)를 병기한 사례 → D일(D/7주) 기준 4주 환산
 * - 0개월 0일(기간 미기재): 총교습시간 480분 이상 & 교습비 10만원 이상 정규반만 1개월로 인정
 * - 그 외 단기 체험(0개월 1~6일), 비정규 잔여일(1개월 1~5일), 오입력(1개월 240일 등): 월 시세 왜곡 방지를 위해 제외
 */
export function normalizePeriod({ periodText, rawFee, rawMinutes }) {
  const text = cleanText(periodText);
  if (!rawFee || rawFee <= 0) return null;

  if (!text) {
    return {
      factor: 1,
      monthlyFee: Math.round(rawFee),
      monthlyMinutes: Math.round(rawMinutes || 0),
      periodLabel: '1개월',
      normalizedFrom: null,
    };
  }

  const m = text.match(/(\d+)\s*개월\s*(\d+)\s*일/);
  if (m) {
    const months = Number(m[1]);
    const days = Number(m[2]);

    // 표준 1개월
    if (months === 1 && days === 0) {
      return {
        factor: 1,
        monthlyFee: Math.round(rawFee),
        monthlyMinutes: Math.round(rawMinutes || 0),
        periodLabel: '1개월',
        normalizedFrom: null,
      };
    }

    // 4주(28~31일) = 1개월
    if (months === 0 && days >= 28 && days <= 31) {
      return {
        factor: 1,
        monthlyFee: Math.round(rawFee),
        monthlyMinutes: Math.round(rawMinutes || 0),
        periodLabel: `${days}일`,
        normalizedFrom: null,
      };
    }

    // 다개월 합계(2~12개월)
    if (months >= 2 && months <= 12 && days === 0) {
      const factor = 1 / months;
      return {
        factor,
        monthlyFee: Math.round(rawFee * factor),
        monthlyMinutes: Math.round((rawMinutes || 0) * factor),
        periodLabel: `${months}개월(월 환산)`,
        normalizedFrom: text,
      };
    }

    // 주 단위(7의 배수, 1~6주)
    if (months === 0 && days >= 7 && days <= 42 && days % 7 === 0) {
      const weeks = days / 7;
      const factor = 4 / weeks;
      return {
        factor,
        monthlyFee: Math.round(rawFee * factor),
        monthlyMinutes: Math.round((rawMinutes || 0) * factor),
        periodLabel: `${weeks}주(4주 환산)`,
        normalizedFrom: text,
      };
    }

    // "1개월 21/28/35/42일" 병기 패턴 (실제 3/4/5/6주 수업)
    if (months === 1 && days >= 21 && days <= 42 && days % 7 === 0) {
      const weeks = days / 7;
      const factor = 4 / weeks;
      return {
        factor,
        monthlyFee: Math.round(rawFee * factor),
        monthlyMinutes: Math.round((rawMinutes || 0) * factor),
        periodLabel: weeks === 4 ? '4주(28일)' : `${weeks}주(4주 환산)`,
        normalizedFrom: weeks === 4 ? null : text,
      };
    }

    // 기간 미기재(0개월 0일)는 월 정규반 규모(480분 이상, 10만원 이상)만 인정
    if (months === 0 && days === 0 && rawMinutes >= 480 && rawFee >= 100000) {
      return {
        factor: 1,
        monthlyFee: Math.round(rawFee),
        monthlyMinutes: Math.round(rawMinutes || 0),
        periodLabel: '1개월(기간미기재)',
        normalizedFrom: null,
      };
    }

    // 단기 1회 체험(0개월 1~6일), 비정규 잔여일, 오입력(240일 등) 제외
    return null;
  }

  // 텍스트 형태 기간("1주", "2개월", "1개월")
  const weekMatch = text.match(/(\d+)\s*주/);
  if (weekMatch) {
    const weeks = Number(weekMatch[1]);
    if (weeks >= 1 && weeks <= 6) {
      const factor = 4 / weeks;
      return {
        factor,
        monthlyFee: Math.round(rawFee * factor),
        monthlyMinutes: Math.round((rawMinutes || 0) * factor),
        periodLabel: weeks === 4 ? '4주' : `${weeks}주(4주 환산)`,
        normalizedFrom: weeks === 4 ? null : text,
      };
    }
  }
  const monMatch = text.match(/(\d+)\s*개월/);
  if (monMatch) {
    const months = Number(monMatch[1]);
    if (months >= 1 && months <= 12) {
      const factor = 1 / months;
      return {
        factor,
        monthlyFee: Math.round(rawFee * factor),
        monthlyMinutes: Math.round((rawMinutes || 0) * factor),
        periodLabel: months === 1 ? '1개월' : `${months}개월(월 환산)`,
        normalizedFrom: months === 1 ? null : text,
      };
    }
  }
  return null;
}

/**
 * OA-20528 PSNBY_THCC_CNTNT처럼 한 문자열에 과정 여러 개가 묶인 텍스트를 과정별로 분리한다.
 * 예: "초등수학:250000, 중등수학(1주):120000, 고등수학:600000"
 */
export function parseMultiCourseFeeText(feeText) {
  const s = cleanText(feeText);
  if (!s) return [];
  const segments = s
    .split(/[,;/\n]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const parsed = [];
  for (const seg of segments) {
    const m = seg.match(/([\d,]{4,9})/);
    if (!m) continue;
    const rawFee = Number(m[1].replace(/,/g, ''));
    if (!Number.isFinite(rawFee) || rawFee <= 0) continue;
    const label = seg.replace(m[0], '').replace(/[:원\-()]/g, ' ').trim();
    const isWeekly = /1\s*주|주당|주\s*기준/i.test(seg);
    const monthlyFee = isWeekly ? Math.round(rawFee * 4) : Math.round(rawFee);
    if (monthlyFee < 50000 || monthlyFee > 5000000) continue;
    parsed.push({
      label,
      rawFee: Math.round(rawFee),
      monthlyFee,
      periodLabel: isWeekly ? '1주(4주 환산)' : '1개월',
      normalizedFrom: isWeekly ? '1주' : null,
    });
  }
  return parsed;
}

function dedupeItems(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = `${item.type}|${item.name}|${item.subject}|${item.course}|${item.monthlyFee}|${item.monthlyMinutes}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function normalizeOA20528Rows(rows, gyoseupsoAsOf = '2026.1.1') {
  const out = [];
  for (let i = 0; i < (rows || []).length; i += 1) {
    const r = rows[i] || {};
    const addr = cleanText(r.교습소주소 || r.FA_RDNMA || r.ADDR || r.address || '');
    if (!isDaechiAddress(addr)) continue;

    // 1) 교육청 교습소 엑셀 형식 (행마다 단일 과정 + 총교습시간(분) + 교습비)
    if (r.교습소명 || r['교습과목(반)'] !== undefined) {
      const courseType = cleanText(r.교습과정 || '');
      if (!ALLOWED_COURSE_TYPES.has(courseType)) continue;
      const name = cleanText(r.교습소명 || r.name || '');
      const courseName = cleanText(r['교습과목(반)'] || r.course || '');
      const subject = r.subject === 'math' || r.subject === 'english' ? r.subject : detectSubject(courseName, name, courseType);
      const grades = Array.isArray(r.grades) && r.grades.length ? r.grades : detectMiddleGrades(courseName);
      const rawFee = parseNumberValue(r.교습비 ?? r.monthlyFee ?? r.월교습비);
      const rawMinutes = parseNumberValue(r['총교습시간(분)'] ?? r.monthlyMinutes ?? r.교습시간분);
      if (!name || !subject || !grades.length || rawFee < 50000 || rawFee > 5000000) continue;

      const perMinuteFee = rawMinutes > 0 ? Math.round(rawFee / rawMinutes) : 0;
      out.push({
        id: `gyo-edu-${i}`,
        name,
        type: 'gyoseupso',
        subject,
        grades,
        course: courseName || `${subject === 'math' ? '중등 수학' : '중등 영어'}`,
        monthlyFee: rawFee,
        monthlyMinutes: rawMinutes,
        perMinuteFee,
        rawFee,
        rawMinutes,
        period: '1개월',
        address: addr,
        asOf: gyoseupsoAsOf,
        sourceCode: 'EDU-GYO-2026-01',
      });
      continue;
    }

    // 2) 서울 열린데이터광장 OA-20528 API JSON 형식
    const kind = cleanText(r.ACA_INSTI_SC_NM || r.type || '');
    const isGyoseupso = kind.includes('교습소') || kind === 'gyoseupso';
    if (!isGyoseupso) continue;

    const name = cleanText(r.ACA_NM || r.name || '');
    const baseCourse = cleanText(r.LE_CRSE_NM || r.LE_CRSE_LIST_NM || r.course || '');
    const feeText = cleanText(r.PSNBY_THCC_CNTNT || '');
    const segments = feeText ? parseMultiCourseFeeText(feeText) : [];

    if (segments.length > 0) {
      segments.forEach((seg, segIdx) => {
        const courseText = seg.label || baseCourse;
        const subject = detectSubject(courseText, name, baseCourse);
        const grades = detectMiddleGrades(`${courseText} ${baseCourse}`);
        if (!name || !subject || !grades.length) return;
        const mins = parseNumberValue(r.monthlyMinutes || 0);
        out.push({
          id: `oa20528-${r.ACA_ASNUM || i}-${segIdx}`,
          name,
          type: 'gyoseupso',
          subject,
          grades,
          course: courseText || `${subject === 'math' ? '중등 수학' : '중등 영어'}`,
          monthlyFee: seg.monthlyFee,
          monthlyMinutes: mins,
          perMinuteFee: mins > 0 ? Math.round(seg.monthlyFee / mins) : 0,
          rawFee: seg.rawFee,
          rawMinutes: mins,
          period: seg.periodLabel,
          address: addr,
          asOf: gyoseupsoAsOf,
          sourceCode: 'OA-20528',
        });
      });
    } else {
      const subject = detectSubject(baseCourse, name);
      const grades = detectMiddleGrades(`${baseCourse} ${name}`);
      const monthlyFee = parseMonthlyFee(r.monthlyFee);
      const mins = parseNumberValue(r.monthlyMinutes || 0);
      if (!name || !subject || !grades.length || !monthlyFee) continue;
      out.push({
        id: `oa20528-${r.ACA_ASNUM || i}`,
        name,
        type: 'gyoseupso',
        subject,
        grades,
        course: baseCourse || `${subject === 'math' ? '중등 수학' : '중등 영어'}`,
        monthlyFee,
        monthlyMinutes: mins,
        perMinuteFee: mins > 0 ? Math.round(monthlyFee / mins) : 0,
        rawFee: monthlyFee,
        rawMinutes: mins,
        period: '1개월',
        address: addr,
        asOf: gyoseupsoAsOf,
        sourceCode: 'OA-20528',
      });
    }
  }
  return dedupeItems(out);
}

export function normalizeAcademyRows(rows, academyAsOf = '2026.1.1') {
  const out = [];
  for (let i = 0; i < (rows || []).length; i += 1) {
    const r = rows[i] || {};
    const addr = cleanText(r.학원주소 || r.주소 || r.도로명주소 || r.FA_RDNMA || r.address || '');
    if (addr && !isDaechiAddress(addr)) continue;

    const courseType = cleanText(r.교습과정 || '');
    if (courseType && !ALLOWED_COURSE_TYPES.has(courseType) && !/중등|중학|수학|영어/i.test(courseType)) continue;

    const name = cleanText(r.학원명 || r.ACA_NM || r.name || '');
    const courseName = cleanText(r['교습과목(반)'] || r.교습과목 || r.교습과정 || r.course || '');
    const subject =
      r.subject === 'math' || r.subject === 'english' ? r.subject : detectSubject(courseName, name, courseType);
    const grades =
      Array.isArray(r.grades) && r.grades.length ? r.grades : detectMiddleGrades(`${courseName} ${r.학년 || ''}`);
    const rawFee = parseNumberValue(r.monthlyFee ?? r.교습비 ?? r.월교습비);
    const rawMinutes = parseNumberValue(r['총교습시간(분)'] ?? r.monthlyMinutes ?? r.교습시간분);
    const periodText = cleanText(r.교습기간 || r.period || '');

    if (!name || !subject || !grades.length || !rawFee) continue;

    const norm = normalizePeriod({ periodText, rawFee, rawMinutes });
    if (!norm) continue;
    if (norm.monthlyFee < 50000 || norm.monthlyFee > 5000000) continue;

    const perMinuteFee = rawMinutes > 0 ? Math.round(rawFee / rawMinutes) : 0;

    out.push({
      id: `edu-${r.학원지정번호 || r.id || i}`,
      name,
      type: 'academy',
      subject,
      grades,
      course: courseName || `${subject === 'math' ? '중등 수학' : '중등 영어'}`,
      monthlyFee: norm.monthlyFee,
      monthlyMinutes: norm.monthlyMinutes,
      perMinuteFee,
      rawFee,
      rawMinutes,
      period: norm.periodLabel,
      ...(norm.normalizedFrom ? { rawPeriod: norm.normalizedFrom } : {}),
      address: addr || '서울 강남구 대치동',
      asOf: academyAsOf,
      sourceCode: 'EDU-2026-01',
    });
  }
  return dedupeItems(out);
}

export function buildDataset({
  academyRows = [],
  gyoseupsoRows = [],
  academyDate = '2026.1.1 기준',
  gyoseupsoDate = '2026.1.1 기준',
}) {
  const academies = normalizeAcademyRows(academyRows, academyDate.replace(/\s*기준$/, ''));
  const gyoseupsos = normalizeOA20528Rows(gyoseupsoRows, gyoseupsoDate.replace(/\s*기준$/, ''));
  const gyoFromExcel = gyoseupsos.length > 0 && gyoseupsos.every((x) => x.sourceCode === 'EDU-GYO-2026-01');
  return {
    meta: {
      region: '서울 강남구 대치동',
      scope: '수학·영어 중등(중1~중3)',
      isSample: false,
      benchmarks: {
        authority: '강남서초교육지원청 교습비 조정기준(2022.7.1)',
        mathPerMin: 280,
        englishPerMin: 299,
        essayPerMin: 302,
      },
      sources: {
        academy: {
          label: '학원',
          authority: '강남서초교육지원청 신고 교습비',
          asOf: academyDate,
          note: '서울시교육청 2026.1.1 기준 서울 내 학원 현황(강남구1·2) 엑셀',
        },
        gyoseupso: {
          label: '교습소',
          authority: gyoFromExcel
            ? '서울시교육청 교습소 교습비 정보공개(강남권)'
            : '서울시 열린데이터광장 학원·교습소정보(OA-20528)',
          asOf: gyoseupsoDate,
          note: gyoFromExcel
            ? '서울시교육청 2026.1.1 기준 서울 내 교습소 현황(강남권) 엑셀(총교습시간 포함)'
            : '서울 열린데이터 OA-20528 대치동 교습소 신고 교습비 기준',
        },
      },
      dateNotice: `교육청 신고 교습비, 학원 ${academyDate} / 교습소 ${gyoseupsoDate}`,
      sourceCredit:
        '출처: 서울특별시교육청 학원·교습소 교습비 정보공개(2026.1.1 기준, 강남구) · 서울시 열린데이터광장(OA-20528)',
      disclaimer:
        '학원이 신고한 강좌별 교습비, 월 8시간 미만 단기 강좌는 시세에서 제외돼요(분당 100원 미만 이상값 포함). 교재비·모의고사비·차량비 등 기타경비는 포함되지 않으며, 다개월·주 단위 과정은 월(4주) 기준으로 환산했어요.',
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
  const gyoseupsoDate = getArg('--gyoseupso-date') || '2026.1.1 기준';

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
