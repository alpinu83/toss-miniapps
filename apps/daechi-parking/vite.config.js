import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // KAKAO_JS_KEY(우선) 또는 VITE_KAKAO_JS_KEY를 읽고, 미설정 시 빈 문자열 유지
  const env = loadEnv(mode, process.cwd(), '');
  const kakaoJsKey = String(process.env.KAKAO_JS_KEY || env.KAKAO_JS_KEY || process.env.VITE_KAKAO_JS_KEY || env.VITE_KAKAO_JS_KEY || '').trim();

  return {
    base: './',
    define: {
      __KAKAO_JS_KEY__: JSON.stringify(kakaoJsKey),
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      target: 'es2019',
    },
  };
});
