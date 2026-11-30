import { defineConfig } from '@apps-in-toss/web-framework/config';

export default defineConfig({
  appName: 'oneline-spend',
  navigationBar: {
    withBackButton: true,
    withTitle: true,
    theme: 'light',
  },
  webView: {
    bounces: false,
    pullToRefreshEnabled: false,
    overScrollMode: 'never',
  },
  permissions: [
    { name: 'camera', access: 'access' },
    { name: 'photos', access: 'read' },
  ],
  webBundleDir: 'dist',
});
