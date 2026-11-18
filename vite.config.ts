import { defineConfig } from 'vite';
import { devvit } from '@devvit/start/vite';

export default defineConfig({
  // Skip client sourcemaps: the 3.6 MB game.js.map made WebView uploads drop.
  plugins: [devvit({ client: { build: { sourcemap: false } } })],
});
