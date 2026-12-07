import { defineConfig } from 'vite';
import { devvit } from '@devvit/start/vite';

/** Build label shown in the game next to the FPS counter: "THUMBTOP " plus the local build time, YYYY-MM-DD HH:MM. */
const buildLabel = (() => {
  try {
    const now = new Date();
    const pad = (n: number): string => String(n).padStart(2, '0');
    const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const time = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    return `THUMBTOP ${date} ${time}`;
  } catch {
    return 'dev';
  }
})();

export default defineConfig({
  define: { __APP_BUILD__: JSON.stringify(buildLabel) },
  // Skip client sourcemaps: the 3.6 MB game.js.map made WebView uploads drop.
  plugins: [devvit({ client: { build: { sourcemap: false } } })],
});
