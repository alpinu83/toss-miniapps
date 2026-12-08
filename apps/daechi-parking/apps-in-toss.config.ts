import { defineConfig } from '@apps-in-toss/web-framework/config';

export default defineConfig({
  appName: 'daechi-parking',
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
  permissions: [],
  webBundleDir: 'dist',
});
