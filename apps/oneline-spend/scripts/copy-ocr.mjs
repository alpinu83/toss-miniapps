// 영수증 인식(tesseract.js)에 필요한 파일을 public/ocr/ 로 복사한다.
// 빌드 결과(dist/ocr/)에 함께 들어가서, 토스 앱 안에서 외부 서버 없이 불러온다.
import { mkdirSync, copyFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const out = join(process.cwd(), 'public', 'ocr');
mkdirSync(out, { recursive: true });

const pkgDir = (name) => dirname(require.resolve(`${name}/package.json`));

const tjs = pkgDir('tesseract.js');
copyFileSync(join(tjs, 'dist', 'worker.min.js'), join(out, 'worker.min.js'));

const core = pkgDir('tesseract.js-core');
const coreFiles = readdirSync(core).filter((f) => /^tesseract-core.*lstm\.wasm\.js$/.test(f));
if (!coreFiles.length) throw new Error('tesseract core files not found');
for (const f of coreFiles) copyFileSync(join(core, f), join(out, f));

const kor = join(pkgDir('@tesseract.js-data/kor'), '4.0.0_best_int', 'kor.traineddata.gz');
if (!existsSync(kor)) throw new Error('kor.traineddata.gz not found');
copyFileSync(kor, join(out, 'kor.traineddata.gz'));

console.log('ocr assets:', readdirSync(out).join(', '));
