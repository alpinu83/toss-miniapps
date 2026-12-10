// 검색창 한글 IME 조합(compositionstart/compositionend) 보호 + 디바운스 컨트롤러.
// - 조합 중(isComposing)에는 결과 목록 갱신을 보류해 자모 분리(ㅋ ㅏ ㅋ ㅏ ㅇ ㅗ)를 방지한다.
// - compositionend 시점에 조합 완성 문자열로 즉시 갱신한다.
// - 일반 input 이벤트는 기본 150ms 디바운스로 목록 영역만 부분 갱신한다.

export const DEFAULT_SEARCH_DEBOUNCE_MS = 150;

export function createSearchInputController({
  onQueryChange,
  debounceMs = DEFAULT_SEARCH_DEBOUNCE_MS,
  initialQuery = '',
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
} = {}) {
  let composing = false;
  let timerId = null;
  let lastCommitted = String(initialQuery || '');

  function cancelPending() {
    if (timerId !== null) {
      clearTimer(timerId);
      timerId = null;
    }
  }

  function commit(nextValue) {
    const val = String(nextValue ?? '');
    if (val === lastCommitted) return false;
    lastCommitted = val;
    if (typeof onQueryChange === 'function') {
      onQueryChange(val);
    }
    return true;
  }

  function handleCompositionStart() {
    composing = true;
    cancelPending();
  }

  function handleInput(event) {
    const value = String(event?.target?.value ?? '');
    if (composing || Boolean(event?.isComposing)) {
      return;
    }
    cancelPending();
    if (debounceMs <= 0) {
      commit(value);
      return;
    }
    timerId = setTimer(() => {
      timerId = null;
      commit(value);
    }, debounceMs);
  }

  function handleCompositionEnd(event) {
    composing = false;
    cancelPending();
    const value = String(event?.target?.value ?? '');
    commit(value);
  }

  function reset(nextValue = '') {
    composing = false;
    cancelPending();
    lastCommitted = String(nextValue ?? '');
  }

  return {
    handleCompositionStart,
    handleInput,
    handleCompositionEnd,
    cancelPending,
    reset,
    isComposing: () => composing,
    getLastCommitted: () => lastCommitted,
  };
}

/**
 * 컨테이너(예: #view)에 이벤트 위임으로 검색창 IME 조합·입력을 연결한다.
 * 검색창 DOM 노드 자체는 절대 교체하지 않고, onQueryChange에서 결과 목록 영역만 갱신한다.
 */
export function bindSearchInputEvents(container, inputId, controller) {
  const onCompositionStart = (e) => {
    if (e?.target?.id === inputId) controller.handleCompositionStart(e);
  };
  const onCompositionEnd = (e) => {
    if (e?.target?.id === inputId) controller.handleCompositionEnd(e);
  };
  const onInput = (e) => {
    if (e?.target?.id === inputId) controller.handleInput(e);
  };

  container.addEventListener('compositionstart', onCompositionStart);
  container.addEventListener('compositionend', onCompositionEnd);
  container.addEventListener('input', onInput);

  return () => {
    controller.cancelPending();
    container.removeEventListener('compositionstart', onCompositionStart);
    container.removeEventListener('compositionend', onCompositionEnd);
    container.removeEventListener('input', onInput);
  };
}
