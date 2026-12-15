import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  plugins: [
    svelte(),
    {
      name: 'katex-woff2',
      enforce: 'pre',
      transform(css, id) {
        // All supported system webviews understand WOFF2. Avoid bundling two fallback copies.
        if (id.endsWith('/katex/dist/katex.min.css'))
          return css.replace(/,url\([^)]+\.(woff|ttf)\) format\("[^"]+"\)/g, '');
      },
    },
  ],
  clearScreen: false,
  server: { port: 1421, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  build: { target: ['safari18', 'chrome120'], sourcemap: !!process.env.TAURI_ENV_DEBUG },
});
