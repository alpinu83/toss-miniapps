// 대치동 학원비 시세 통계·순위·검색 순수 계산 모듈

// 시세 분포·최저·중앙값·순위 계산 제외 기준 (단일 상수 정의)
export const MARKET_FILTER_RULES = Object.freeze({
  MIN_MONTHLY_MINUTES: 480, // 월 8시간(480분) 미만 단기 강좌 제외
  MIN_PER_MINUTE_FEE: 100, // 분당 100원 미만 원자료 이상값 제외
  AVG_SESSION_MINUTES: 150, // 주간 횟수 환산 기준 (1회 약 2.5시간)
  WEEKS_PER_MONTH: 4.2, // 월 평균 주수 (교육청 신고 시간 4.2주 기준)
});

export const SUBJECTS = [
  { id: 'math', label: '수학' },
  { id: 'english', label: '영어' },
];

export const GRADES = [
  { id: 'all', label: '중등 전체' },
  { id: 'm1', label: '중1' },
  { id: 'm2', label: '중2' },
  { id: 'm3', label: '중3' },
];

export const TYPES = [
  { id: 'all', label: '전체' },
  { id: 'academy', label: '학원' },
  { id: 'gyoseupso', label: '교습소' },
];

export function subjectLabel(id) {
  return SUBJECTS.find((s) => s.id === id)?.label || id;
}

export function gradeLabel(id) {
  return GRADES.find((g) => g.id === id)?.label || id;
}

export function typeLabel(id) {
  return id === 'academy' ? '학원' : id === 'gyoseupso' ? '교습소' : '전체';
}

export function formatManwon(won) {
  const n = Number(won);
  if (!Number.isFinite(n) || n <= 0) return '-';
  const man = n / 10000;
  if (Number.isInteger(man)) return `${man.toLocaleString('ko-KR')}만원`;
  return `${(Math.round(man * 10) / 10).toLocaleString('ko-KR')}만원`;
}

export function formatWon(won) {
  const n = Number(won);
  if (!Number.isFinite(n) || n < 0) return '-';
  return `${Math.round(n).toLocaleString('ko-KR')}원`;
}

/**
 * 강좌 월 교습시간(분)을 "월 n시간(주 약 n회)" 형태로 포맷한다.
 */
export function formatCourseScale(monthlyMinutes) {
  const mins = Number(monthlyMinutes);
  if (!Number.isFinite(mins) || mins <= 0) return '';
  const hours = Math.round((mins / 60) * 10) / 10;
  const hoursText = Number.isInteger(hours) ? String(hours) : hours.toFixed(1);
  const perWeeklySession = MARKET_FILTER_RULES.AVG_SESSION_MINUTES * MARKET_FILTER_RULES.WEEKS_PER_MONTH;
  const weeklyCount = Math.min(7, Math.max(1, Math.round(mins / perWeeklySession)));
  return `월 ${hoursText}시간(주 약 ${weeklyCount}회)`;
}

export function getPerMinuteFee(item) {
  if (!item) return 0;
  if (Number.isFinite(item.perMinuteFee) && item.perMinuteFee > 0) {
    return Math.round(item.perMinuteFee);
  }
  if (
    Number.isFinite(item.monthlyFee) &&
    item.monthlyFee > 0 &&
    Number.isFinite(item.monthlyMinutes) &&
    item.monthlyMinutes > 0
  ) {
    return Math.round(item.monthlyFee / item.monthlyMinutes);
  }
  return 0;
}

/**
 * 시세 통계 제외 사유를 반환한다.
 * - 'invalid': 교습비 없음/0 이하
 * - 'short': 월 480분(8시간) 미만 단기 강좌
 * - 'outlier': 분당 100원 미만 원자료 이상값
 * - null: 시세 통계 반영 대상
 */
export function getMarketExclusionReason(item) {
  if (!item || !Number.isFinite(item.monthlyFee) || item.monthlyFee <= 0) {
    return 'invalid';
  }
  const hasMinutes = Number.isFinite(item.monthlyMinutes);
  if (hasMinutes && item.monthlyMinutes < MARKET_FILTER_RULES.MIN_MONTHLY_MINUTES) {
    return 'short';
  }
  const hasPerMin = Number.isFinite(item.perMinuteFee) && item.perMinuteFee > 0;
  if (hasPerMin || (hasMinutes && item.monthlyMinutes > 0)) {
    const perMin = hasPerMin ? item.perMinuteFee : item.monthlyFee / item.monthlyMinutes;
    if (perMin < MARKET_FILTER_RULES.MIN_PER_MINUTE_FEE) {
      return 'outlier';
    }
  }
  return null;
}

export function isMarketEligible(item) {
  return getMarketExclusionReason(item) === null;
}

export function filterMarketRecords(records) {
  return (records || []).filter(isMarketEligible);
}

/**
 * 상담 금액 입력 파싱:
 * - "52" 또는 "52.5" 처럼 1000 미만 숫자는 만원 단위로 해석(520,000원)
 * - "52만원", "52만 5천원", "520,000", "520000원" 모두 원 단위로 정규화
 */
export function parseFeeInput(raw) {
  const text = String(raw ?? '').trim().replace(/\s+/g, '');
  if (!text) return null;

  if (text.includes('만')) {
    const m = text.match(/^([\d,]+(?:\.\d+)?)만(?:([\d,]+)천)?(?:([\d,]+))?원?$/);
    if (!m) return null;
    const man = Number(m[1].replace(/,/g, '')) || 0;
    const cheon = m[2] ? Number(m[2].replace(/,/g, '')) : 0;
    const rest = m[3] ? Number(m[3].replace(/,/g, '')) : 0;
    const total = Math.round(man * 10000 + cheon * 1000 + rest);
    return total > 0 ? total : null;
  }

  const cleaned = text.replace(/[,원]/g, '');
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return null;
  // 1,000 미만 입력은 만원 단위로 해석 (예: 48 -> 480,000원)
  if (num < 1000) return Math.round(num * 10000);
  return Math.round(num);
}

export function filterRecords(items, { subject = 'math', grade = 'all', type = 'all' } = {}) {
  return (items || []).filter((item) => {
    if (!Number.isFinite(item.monthlyFee) || item.monthlyFee <= 0) return false;
    if (subject && subject !== 'all' && item.subject !== subject) return false;
    if (grade && grade !== 'all' && !(item.grades || []).includes(grade)) return false;
    if (type && type !== 'all' && item.type !== type) return false;
    return true;
  });
}

// 선형 보간 백분위수 (R-7 / Excel PERCENTILE.INC 호환)
export function quantile(sorted, q) {
  if (!sorted.length) return 0;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  const lo = sorted[base];
  const hi = sorted[Math.min(base + 1, sorted.length - 1)];
  return Math.round(lo + rest * (hi - lo));
}

export function computeDistribution(records) {
  const withFee = (records || []).filter((r) => Number.isFinite(r?.monthlyFee) && r.monthlyFee > 0);
  let excludedShortCount = 0;
  let excludedOutlierCount = 0;
  const valid = [];
  for (const r of withFee) {
    const reason = getMarketExclusionReason(r);
    if (reason === 'short') excludedShortCount += 1;
    else if (reason === 'outlier') excludedOutlierCount += 1;
    else if (reason === null) valid.push(r);
  }
  const excludedCount = excludedShortCount + excludedOutlierCount;
  const fees = valid.map((r) => r.monthlyFee).sort((a, b) => a - b);
  const count = fees.length;
  const academyCount = valid.filter((r) => r.type === 'academy').length;
  const gyoseupsoCount = valid.filter((r) => r.type === 'gyoseupso').length;
  const perMins = valid
    .map((r) => getPerMinuteFee(r))
    .filter((v) => v > 0)
    .sort((a, b) => a - b);

  if (!count) {
    return {
      count: 0,
      excludedCount,
      excludedShortCount,
      excludedOutlierCount,
      academyCount: 0,
      gyoseupsoCount: 0,
      min: 0,
      p25: 0,
      median: 0,
      p75: 0,
      max: 0,
      mean: 0,
      perMinuteCount: 0,
      p25PerMinute: 0,
      medianPerMinute: 0,
      p75PerMinute: 0,
    };
  }

  const sum = fees.reduce((acc, v) => acc + v, 0);
  return {
    count,
    excludedCount,
    excludedShortCount,
    excludedOutlierCount,
    academyCount,
    gyoseupsoCount,
    min: fees[0],
    p25: quantile(fees, 0.25),
    median: quantile(fees, 0.5),
    p75: quantile(fees, 0.75),
    max: fees[count - 1],
    mean: Math.round(sum / count),
    perMinuteCount: perMins.length,
    p25PerMinute: quantile(perMins, 0.25),
    medianPerMinute: quantile(perMins, 0.5),
    p75PerMinute: quantile(perMins, 0.75),
  };
}

/**
 * 상담 금액을 현재 분포에서 "100곳 중 몇 번째"로 계산한다.
 * - rankOutOf100: 낮은 교습비 순으로 1~100번째 (예: 1 = 가장 저렴한 축, 50 = 딱 중간, 90 = 상위 10% 높은 축)
 */
export function rankConsultFee(records, amount) {
  const fee = Number(amount);
  const eligible = filterMarketRecords(records);
  const dist = computeDistribution(eligible);
  if (!dist.count || !Number.isFinite(fee) || fee <= 0) return null;

  const fees = eligible.map((r) => r.monthlyFee).sort((a, b) => a - b);

  let lowerCount = 0;
  let equalCount = 0;
  let higherCount = 0;
  for (const v of fees) {
    if (v < fee) lowerCount += 1;
    else if (v === fee) equalCount += 1;
    else higherCount += 1;
  }

  // mid-rank 백분위 (동점 보정) -> 1..100 정수로 매핑
  const percentile = (lowerCount + 0.5 * equalCount) / fees.length;
  let rankOutOf100 = Math.round(percentile * 100);
  if (fee <= dist.min) rankOutOf100 = Math.max(1, Math.min(rankOutOf100, 5));
  if (fee >= dist.max) rankOutOf100 = Math.min(100, Math.max(rankOutOf100, 96));
  rankOutOf100 = Math.max(1, Math.min(100, rankOutOf100));

  const diffFromMedian = Math.round(fee - dist.median);
  let band = 'middle';
  let bandLabel = '중앙 50% 시세 구간';
  if (fee < dist.p25) {
    band = 'lower';
    bandLabel = '하위 25%보다 낮은 구간';
  } else if (fee > dist.p75) {
    band = 'upper';
    bandLabel = '상위 25%보다 높은 구간';
  }

  let diffText = '중앙값과 같아요';
  if (diffFromMedian > 0) diffText = `중앙값보다 ${formatManwon(diffFromMedian)} 높아요`;
  else if (diffFromMedian < 0) diffText = `중앙값보다 ${formatManwon(Math.abs(diffFromMedian))} 낮아요`;

  const positionPct =
    dist.max > dist.min
      ? Math.max(0, Math.min(100, Math.round(((fee - dist.min) / (dist.max - dist.min)) * 100)))
      : 50;

  return {
    amount: Math.round(fee),
    rankOutOf100,
    lowerCount,
    equalCount,
    higherCount,
    total: fees.length,
    median: dist.median,
    diffFromMedian,
    diffText,
    band,
    bandLabel,
    positionPct,
  };
}

export function searchAcademies(
  items,
  query,
  { subject = 'all', grade = 'all', type = 'all', includeExcluded = true } = {},
) {
  const base = filterRecords(items, { subject, grade, type });
  const scoped = includeExcluded ? base : base.filter(isMarketEligible);
  const q = String(query ?? '').trim().toLowerCase();
  const matched = !q
    ? scoped.slice()
    : scoped.filter((item) => {
        const hay = `${item.name} ${item.course || ''} ${item.address || ''}`.toLowerCase();
        return hay.includes(q);
      });
  return matched.sort((a, b) => {
    const aEx = isMarketEligible(a) ? 0 : 1;
    const bEx = isMarketEligible(b) ? 0 : 1;
    if (aEx !== bEx) return aEx - bEx;
    return a.monthlyFee - b.monthlyFee;
  });
}

// ---------- 학원 검색: 정렬·금액 구간·주당 시간 구간·학원 단위 묶기 (12/11 대표님 지시) ----------
export const SEARCH_SORTS = [
  { id: 'fee-asc', label: '낮은 금액순' },
  { id: 'fee-desc', label: '높은 금액순' },
  { id: 'name', label: '이름순' },
  { id: 'hourly-asc', label: '시간당 금액 낮은순' },
];

export const FEE_BANDS = [
  { id: 'all', label: '금액 전체', min: 0, max: Infinity },
  { id: 'lt30', label: '30만 원 미만', min: 0, max: 300000 },
  { id: '30to50', label: '30~50만 원', min: 300000, max: 500000 },
  { id: 'gte50', label: '50만 원 이상', min: 500000, max: Infinity },
];

export const WEEKLY_HOUR_BANDS = [
  { id: 'all', label: '수업시간 전체', min: 0, max: Infinity },
  { id: 'lt4', label: '주 4시간 미만', min: 0, max: 4 },
  { id: '4to8', label: '주 4~8시간', min: 4, max: 8 },
  { id: 'gte8', label: '주 8시간 이상', min: 8, max: Infinity },
];

/** 신고 월 수업분을 주당 시간으로 환산한다(월 평균 주수 기준). 신고 자료에 "주 몇 회"는 없다. */
export function weeklyHours(item) {
  const mins = Number(item?.monthlyMinutes);
  if (!Number.isFinite(mins) || mins <= 0) return 0;
  return mins / 60 / MARKET_FILTER_RULES.WEEKS_PER_MONTH;
}

export function hourlyFee(item) {
  const perMin = getPerMinuteFee(item);
  return perMin > 0 ? perMin * 60 : 0;
}

function inBand(value, band) {
  if (!band || band.id === 'all') return true;
  return value >= band.min && value < band.max;
}

export function filterByBands(items, { feeBand = 'all', hourBand = 'all' } = {}) {
  const fb = FEE_BANDS.find((b) => b.id === feeBand);
  const hb = WEEKLY_HOUR_BANDS.find((b) => b.id === hourBand);
  return (items || []).filter((item) => {
    if (!inBand(item.monthlyFee, fb)) return false;
    if (hb && hb.id !== 'all') {
      const wh = weeklyHours(item);
      if (!wh || !inBand(wh, hb)) return false;
    }
    return true;
  });
}

/**
 * 신고 자료 주소의 빈 칸 쉼표 정리(표시용).
 * 예: "삼성로 212, , 3층301-6호 (대치동,은마아파트상가)" → "삼성로 212, 3층301-6호 (대치동,은마아파트상가)"
 * 묶음 키(academyKey)는 원본 주소를 그대로 쓴다.
 */
export function tidyAddress(address) {
  return String(address ?? '')
    .replace(/,(\s*,)+/g, ',')
    .replace(/\(\s*,\s*/g, '(')
    .replace(/,\s*\)/g, ')')
    .replace(/^\s*,\s*|\s*,\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function academyKey(item) {
  return `${item?.name || ''}|${item?.address || ''}`;
}

/**
 * 강좌 목록을 학원·교습소 단위로 묶고 정렬한다.
 * 정렬 기준: 낮은 금액순(묶음 최저가), 높은 금액순(묶음 최고가), 이름순(가나다), 시간당 금액 낮은순(묶음 최저 시간당 금액).
 */
export function groupByAcademy(courses, sort = 'fee-asc') {
  const map = new Map();
  for (const c of courses || []) {
    const key = academyKey(c);
    if (!map.has(key)) map.set(key, { key, name: c.name, address: c.address, type: c.type, asOf: c.asOf, courses: [] });
    map.get(key).courses.push(c);
  }
  const groups = [...map.values()].map((g) => {
    const sorted = g.courses.slice().sort((a, b) => a.monthlyFee - b.monthlyFee);
    const hourly = sorted.map(hourlyFee).filter((v) => v > 0);
    return {
      ...g,
      courses: sorted,
      first: sorted[0],
      minFee: sorted[0].monthlyFee,
      maxFee: sorted[sorted.length - 1].monthlyFee,
      minHourly: hourly.length ? Math.min(...hourly) : 0,
      subjects: [...new Set(sorted.map((c) => c.subject))],
    };
  });
  const byName = (a, b) => a.name.localeCompare(b.name, 'ko');
  const cmp = {
    'fee-asc': (a, b) => a.minFee - b.minFee || byName(a, b),
    'fee-desc': (a, b) => b.maxFee - a.maxFee || byName(a, b),
    name: byName,
    'hourly-asc': (a, b) => (a.minHourly || Infinity) - (b.minHourly || Infinity) || byName(a, b),
  }[sort] || ((a, b) => a.minFee - b.minFee);
  return groups.sort(cmp);
}

/**
 * 같은 학원 안에서 강좌명이 같은데 금액이 다른 행을 찾아 구분 라벨을 붙인다.
 * 신고 자료에 있는 값(월 수업시간)만 쓴다. 반환: Map<id, label>
 */
export function sameNameCourseLabels(courses) {
  const byName = new Map();
  for (const c of courses || []) {
    const k = String(c.course || '').trim();
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k).push(c);
  }
  const labels = new Map();
  for (const list of byName.values()) {
    if (list.length < 2 || new Set(list.map((c) => c.monthlyFee)).size < 2) continue;
    const minutesDiffer = new Set(list.map((c) => c.monthlyMinutes)).size > 1;
    for (const c of list) {
      const hours = Number(c.monthlyMinutes) || 0;
      labels.set(c.id, minutesDiffer && hours > 0 ? '같은 이름 · 수업시간 다른 반' : '같은 이름 · 금액 다른 반');
    }
  }
  return labels;
}

/**
 * 특정 학원·교습소의 전체 신고 강좌를 정규(시세 반영) / 제외(단기·이상값)로 나누어 반환한다.
 */
export function getAcademyCourses(items, academy) {
  if (!academy) return { regular: [], excluded: [], all: [] };
  const all = (items || [])
    .filter(
      (x) =>
        x &&
        x.name === academy.name &&
        (!academy.address || !x.address || x.address === academy.address),
    )
    .sort((a, b) => a.monthlyFee - b.monthlyFee);
  const regular = all.filter(isMarketEligible);
  const excluded = all.filter((x) => !isMarketEligible(x));
  return { regular, excluded, all };
}
