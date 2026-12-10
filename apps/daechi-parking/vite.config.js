import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // KAKAO_PROXY_URL(권장·웹뷰 안전 중계) 및 KAKAO_JS_KEY(예비 JS SDK)를 읽고, 미설정 시 빈 문자열 유지
  const env = loadEnv(mode, process.cwd(), '');
  const kakaoJsKey = String(process.env.KAKAO_JS_KEY || env.KAKAO_JS_KEY || process.env.VITE_KAKAO_JS_KEY || env.VITE_KAKAO_JS_KEY || '').trim();
  const kakaoProxyUrl = String(
    process.env.KAKAO_PROXY_URL || env.KAKAO_PROXY_URL || process.env.VITE_KAKAO_PROXY_URL || env.VITE_KAKAO_PROXY_URL || '',
  ).trim();

  return {
    base: './',
    define: {
      __KAKAO_JS_KEY__: JSON.stringify(kakaoJsKey),
      __KAKAO_PROXY_URL__: JSON.stringify(kakaoProxyUrl),
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      target: 'es2019',
    },
  };
});
