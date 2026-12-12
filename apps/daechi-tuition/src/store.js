// 기기 로컬 저장 상태 관리 (로그인 없음): 형제 프로필, 내 학원, 상담 메모, 바로가기 안내

export const STORAGE_KEY = 'daechi-tuition:v1';

export function createInitialState() {
  return {
    children: [{ id: 'c_first', name: '첫째', grade: 'm2' }],
    savedAcademies: [],
    consultMemos: [],
    shortcutDismissed: false,
    shortcutPrompted: false, // 첫 저장 직후 "홈 화면에 추가" 안내를 한 번 보여 줬는지
    reviewRequested: false, // 리뷰 요청을 한 번 띄웠는지
  };
}

export function normalizeState(raw) {
  const base = createInitialState();
  if (!raw || typeof raw !== 'object') return base;
  const children =
    Array.isArray(raw.children) && raw.children.length
      ? raw.children
          .filter((c) => c && c.id && c.name)
          .slice(0, 6)
          .map((c) => ({
            id: String(c.id),
            name: String(c.name).trim().slice(0, 12),
            grade: ['m1', 'm2', 'm3'].includes(c.grade) ? c.grade : 'm2',
          }))
      : base.children;

  const validChildIds = new Set(children.map((c) => c.id));
  const fallbackChildId = children[0].id;

  const savedAcademies = Array.isArray(raw.savedAcademies)
    ? raw.savedAcademies
        .filter((a) => a && a.id && a.name && Number(a.monthlyFee) > 0)
        .map((a) => ({
          id: String(a.id),
          childId: validChildIds.has(a.childId) ? a.childId : fallbackChildId,
          academyId: a.academyId ? String(a.academyId) : null,
          name: String(a.name).trim().slice(0, 40),
          type: a.type === 'gyoseupso' ? 'gyoseupso' : 'academy',
          subject: a.subject === 'english' ? 'english' : 'math',
          grade: ['m1', 'm2', 'm3'].includes(a.grade) ? a.grade : 'm2',
          monthlyFee: Math.round(Number(a.monthlyFee)),
          sourceFee: Number(a.sourceFee) > 0 ? Math.round(Number(a.sourceFee)) : null,
          memo: String(a.memo || '').trim().slice(0, 120),
          updatedAt: Number(a.updatedAt) || Date.now(),
        }))
    : [];

  const consultMemos = Array.isArray(raw.consultMemos)
    ? raw.consultMemos
        .filter((m) => m && m.id && (m.academyName || m.note))
        .map((m) => ({
          id: String(m.id),
          childId: validChildIds.has(m.childId) ? m.childId : fallbackChildId,
          academyName: String(m.academyName || '상담 학원').trim().slice(0, 40),
          subject: m.subject === 'english' ? 'english' : 'math',
          grade: ['m1', 'm2', 'm3'].includes(m.grade) ? m.grade : 'm2',
          quotedFee: Number(m.quotedFee) > 0 ? Math.round(Number(m.quotedFee)) : 0,
          rankOutOf100: Number(m.rankOutOf100) > 0 ? Math.round(Number(m.rankOutOf100)) : null,
          note: String(m.note || '').trim().slice(0, 300),
          date: String(m.date || '').slice(0, 10),
          createdAt: Number(m.createdAt) || Date.now(),
        }))
    : [];

  return {
    children,
    savedAcademies,
    consultMemos,
    shortcutDismissed: Boolean(raw.shortcutDismissed),
    shortcutPrompted: Boolean(raw.shortcutPrompted),
    reviewRequested: Boolean(raw.reviewRequested),
  };
}

export function addChild(state, { name, grade = 'm1' }) {
  const clean = String(name || '').trim().slice(0, 12);
  if (!clean || state.children.length >= 6) return state;
  const child = {
    id: `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    name: clean,
    grade: ['m1', 'm2', 'm3'].includes(grade) ? grade : 'm1',
  };
  return { ...state, children: [...state.children, child] };
}

export function removeChild(state, childId) {
  if (state.children.length <= 1) return state;
  const nextChildren = state.children.filter((c) => c.id !== childId);
  if (nextChildren.length === state.children.length) return state;
  const fallbackId = nextChildren[0].id;
  return {
    ...state,
    children: nextChildren,
    savedAcademies: state.savedAcademies.map((a) => (a.childId === childId ? { ...a, childId: fallbackId } : a)),
    consultMemos: state.consultMemos.map((m) => (m.childId === childId ? { ...m, childId: fallbackId } : m)),
  };
}

export function upsertSavedAcademy(state, entry) {
  const fee = Math.round(Number(entry.monthlyFee));
  const name = String(entry.name || '').trim().slice(0, 40);
  if (!name || !Number.isFinite(fee) || fee <= 0) return state;

  const childId = state.children.some((c) => c.id === entry.childId) ? entry.childId : state.children[0].id;
  const id = entry.id || `my_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
  const item = {
    id,
    childId,
    academyId: entry.academyId || null,
    name,
    type: entry.type === 'gyoseupso' ? 'gyoseupso' : 'academy',
    subject: entry.subject === 'english' ? 'english' : 'math',
    grade: ['m1', 'm2', 'm3'].includes(entry.grade) ? entry.grade : 'm2',
    monthlyFee: fee,
    sourceFee: Number(entry.sourceFee) > 0 ? Math.round(Number(entry.sourceFee)) : null,
    memo: String(entry.memo || '').trim().slice(0, 120),
    updatedAt: Date.now(),
  };

  const exists = state.savedAcademies.some((a) => a.id === id);
  const savedAcademies = exists
    ? state.savedAcademies.map((a) => (a.id === id ? item : a))
    : [item, ...state.savedAcademies];
  return { ...state, savedAcademies };
}

export function removeSavedAcademy(state, id) {
  return {
    ...state,
    savedAcademies: state.savedAcademies.filter((a) => a.id !== id),
  };
}

export function addConsultMemo(state, entry) {
  const academyName = String(entry.academyName || '').trim().slice(0, 40) || '상담 학원';
  const note = String(entry.note || '').trim().slice(0, 300);
  const quotedFee = Number(entry.quotedFee) > 0 ? Math.round(Number(entry.quotedFee)) : 0;
  if (!note && !quotedFee) return state;

  const childId = state.children.some((c) => c.id === entry.childId) ? entry.childId : state.children[0].id;
  const item = {
    id: `memo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    childId,
    academyName,
    subject: entry.subject === 'english' ? 'english' : 'math',
    grade: ['m1', 'm2', 'm3'].includes(entry.grade) ? entry.grade : 'm2',
    quotedFee,
    rankOutOf100: Number(entry.rankOutOf100) > 0 ? Math.round(Number(entry.rankOutOf100)) : null,
    note,
    date: String(entry.date || '').slice(0, 10),
    createdAt: Date.now(),
  };
  return { ...state, consultMemos: [item, ...state.consultMemos] };
}

export function removeConsultMemo(state, id) {
  return {
    ...state,
    consultMemos: state.consultMemos.filter((m) => m.id !== id),
  };
}

export function computeSiblingTotals(state) {
  const byChild = state.children.map((child) => {
    const list = state.savedAcademies.filter((a) => a.childId === child.id);
    const total = list.reduce((sum, a) => sum + a.monthlyFee, 0);
    return {
      child,
      count: list.length,
      total,
      academies: list,
    };
  });
  const grandTotal = byChild.reduce((sum, row) => sum + row.total, 0);
  const totalCount = byChild.reduce((sum, row) => sum + row.count, 0);
  return { byChild, grandTotal, totalCount };
}
