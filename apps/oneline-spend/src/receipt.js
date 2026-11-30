// 영수증 사진에서 가게 이름과 결제 금액을 읽는다.
// 글자 인식(tesseract.js)은 휴대폰 안에서만 돌고, 사진은 어디에도 보내지 않는다.
// 인식 엔진·한국어 데이터는 번들 안의 ./ocr/ 폴더에서 불러온다(외부 서버·유료 API 없음).
import { openCamera, fetchAlbumPhotos, getOperationalEnvironment } from '@apps-in-toss/web-framework';

function inTossApp() {
  try {
    const env = getOperationalEnvironment();
    return env === 'toss' || env === 'sandbox';
  } catch {
    return false;
  }
}

// 토스 앱 밖(미리보기 브라우저)에서는 일반 파일 선택으로 대신한다.
function pickWithFileInput(source) {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*';
    if (source === 'camera') inp.setAttribute('capture', 'environment');
    inp.onchange = () => {
      const f = inp.files && inp.files[0];
      if (!f) return resolve(null);
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => resolve(null);
      r.readAsDataURL(f);
    };
    inp.click();
  });
}

let workerPromise = null;
let progressCb = null;

function asset(p) {
  return new URL(p, window.location.href).href;
}

async function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker } = await import('tesseract.js');
      return createWorker('kor', 1, {
        workerPath: asset('./ocr/worker.min.js'),
        corePath: asset('./ocr/'),
        langPath: asset('./ocr/'),
        gzip: true,
        logger: (m) => {
          if (progressCb && m && m.status === 'recognizing text') progressCb(m.progress || 0);
        },
      });
    })();
    workerPromise.catch(() => {
      workerPromise = null;
    });
  }
  return workerPromise;
}

function toDataUri(img) {
  const raw = img && img.dataUri;
  if (!raw) return null;
  return raw.startsWith('data:') ? raw : `data:image/jpeg;base64,${raw}`;
}

// 권한이 없으면 토스 권한 창을 띄우고, 허용하면 한 번 더 시도한다.
async function withPermission(fn, call) {
  try {
    return await call();
  } catch (e) {
    const isPerm = /permission/i.test(`${e && e.name} ${e && e.message}`);
    if (!isPerm || !fn.openPermissionDialog) throw e;
    const status = await fn.openPermissionDialog().catch(() => 'denied');
    if (status === 'allowed') return call();
    const err = new Error('permission denied');
    err.denied = true;
    throw err;
  }
}

export async function pickReceiptImage(source) {
  if (!inTossApp()) return pickWithFileInput(source);
  if (source === 'camera') {
    const img = await withPermission(openCamera, () => openCamera({ base64: true, maxWidth: 1280 }));
    return toDataUri(img);
  }
  const list = await withPermission(fetchAlbumPhotos, () => fetchAlbumPhotos({ base64: true, maxCount: 1, maxWidth: 1280 }));
  return toDataUri(list && list[0]);
}

export async function readReceipt(dataUri, onProgress) {
  progressCb = onProgress || null;
  try {
    const worker = await getWorker();
    const { data } = await worker.recognize(dataUri);
    const text = (data && data.text) || '';
    window.__lastReceiptText = text; // 미리보기에서 인식 결과를 점검할 때 쓴다
    return parseReceipt(text);
  } finally {
    progressCb = null;
  }
}

const TOTAL_KEYS = [
  /받\s*을\s*금\s*액/,
  /결\s*제\s*금\s*액/,
  /승\s*인\s*금\s*액/,
  /청\s*구\s*금\s*액/,
  /합\s*계\s*금\s*액/,
  /총\s*금\s*액/,
  /총\s*액/,
  /합\s*계/,
  /판\s*매\s*금\s*액/,
  /금\s*액/,
];
const NOT_AMOUNT_LINE = /(사업자|등록번호|전화|TEL|tel|승인\s*번호|카드\s*번호|가맹점\s*번호|단말기|주소|일시|\d{2,4}[-./]\d{1,2}[-./]\d{1,4}|\d{2,4}-\d{3,4}-\d{4}|부가세|과세|면세|VAT|거스름|잔돈)/;
const NOT_STORE_LINE = /(영수증|사업자|대표|주소|전화|TEL|매출|카드|일시|번호|고객|단말기|POS|포스|계산|품명|단가|수량|금액|합계|부가세|과세)/i;

function numbersIn(line) {
  const out = [];
  const re = /\d{1,3}(?:[,.]\d{3})+|\d{3,8}/g;
  let m;
  while ((m = re.exec(line))) {
    const v = Number(m[0].replace(/[,.]/g, ''));
    if (v >= 100 && v <= 10000000) out.push(v);
  }
  return out;
}

export function parseReceipt(text) {
  const lines = String(text)
    .split(/\r?\n/)
    // 숫자 사이의 O/o는 0을 잘못 읽은 경우가 많다
    .map((l) => l.trim().replace(/(\d[,.]?)[Oo]/g, '$10').replace(/[Oo](?=[,.]?\d)/g, '0'))
    .filter(Boolean);

  let amount = 0;
  for (const key of TOTAL_KEYS) {
    for (let i = 0; i < lines.length && !amount; i += 1) {
      if (!key.test(lines[i]) || /부가세|과세|면세/.test(lines[i])) continue;
      // 금액은 보통 같은 줄에 있다. 같은 줄에 없을 때만, 숫자만 있는 다음 줄을 본다.
      let nums = numbersIn(lines[i]);
      if (!nums.length && i + 1 < lines.length && !/[가-힣A-Za-z]/.test(lines[i + 1])) nums = numbersIn(lines[i + 1]);
      if (nums.length) amount = Math.max(...nums);
    }
    if (amount) break;
  }
  if (!amount) {
    const all = lines.filter((l) => !NOT_AMOUNT_LINE.test(l)).flatMap(numbersIn);
    if (all.length) amount = Math.max(...all);
  }

  let store = '';
  for (const l of lines.slice(0, 8)) {
    if (NOT_STORE_LINE.test(l)) continue;
    const clean = l.replace(/[^가-힣A-Za-z0-9&]/g, '');
    if ((clean.match(/[가-힣]/g) || []).length >= 2) {
      store = clean.slice(0, 15);
      break;
    }
  }
  return { store: store || '영수증', amount };
}
