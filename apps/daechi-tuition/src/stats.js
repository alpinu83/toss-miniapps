// 대치동 학원비 시세 통계·순위·검색 순수 계산 모듈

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
  const valid = (records || []).filter((r) => Number.isFinite(r.monthlyFee) && r.monthlyFee > 0);
  const fees = valid.map((r) => r.monthlyFee).sort((a, b) => a - b);
  const count = fees.length;
  const academyCount = valid.filter((r) => r.type === 'academy').length;
  const gyoseupsoCount = valid.filter((r) => r.type === 'gyoseupso').length;
  const perMins = valid
    .map((r) =>
      Number.isFinite(r.perMinuteFee) && r.perMinuteFee > 0
        ? Math.round(r.perMinuteFee)
        : r.monthlyMinutes > 0
          ? Math.round(r.monthlyFee / r.monthlyMinutes)
          : 0,
    )
    .filter((v) => v > 0)
    .sort((a, b) => a - b);

  if (!count) {
    return {
      count: 0,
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
  const dist = computeDistribution(records);
  if (!dist.count || !Number.isFinite(fee) || fee <= 0) return null;

  const fees = records
    .map((r) => r.monthlyFee)
    .filter((v) => Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);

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

export function searchAcademies(items, query, { subject = 'all', grade = 'all', type = 'all' } = {}) {
  const base = filterRecords(items, { subject, grade, type });
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return base.slice().sort((a, b) => a.monthlyFee - b.monthlyFee);
  return base
    .filter((item) => {
      const hay = `${item.name} ${item.course || ''} ${item.address || ''}`.toLowerCase();
      return hay.includes(q);
    })
    .sort((a, b) => a.monthlyFee - b.monthlyFee);
}
