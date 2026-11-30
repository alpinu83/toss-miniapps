import { defineConfig } from '@apps-in-toss/web-framework/config';

// 게임: 내비게이션 바는 투명(풀스크린), 세로 모드
export default defineConfig({
  appName: 'gom-tower-stack',
  navigationBar: {
    transparentBackground: true,
    theme: 'dark',
    withTitle: false,
  },
  webView: {
    bounces: false,
    pullToRefreshEnabled: false,
    overScrollMode: 'never',
    allowsBackForwardNavigationGestures: false,
  },
  permissions: [],
  webBundleDir: 'dist',
});
