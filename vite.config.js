import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * CEP loads dist/index.html from file://. Chromium blocks <script type="module">
 * over file:// in some CEP builds, so we emit a single classic IIFE bundle and
 * strip `type="module"` / `crossorigin` from the generated HTML.
 */
function cepClassicScript() {
  return {
    name: 'cep-classic-script',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml(html) {
      return html
        .replace(/<script type="module" crossorigin/g, '<script defer')
        .replace(/<script type="module"/g, '<script defer')
        .replace(/<link rel="stylesheet" crossorigin/g, '<link rel="stylesheet"')
        .replace(/<link rel="modulepreload"[^>]*>/g, '');
    }
  };
}

export default defineConfig({
  base: './', // relative asset URLs — required for file:// inside CEP
  plugins: [react(), cepClassicScript()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'chrome88', // CEP 11 ships Chromium 88 (CEP 12: Chromium 99)
    modulePreload: false,
    cssCodeSplit: false,
    sourcemap: true,
    rollupOptions: {
      output: {
        format: 'iife',
        entryFileNames: 'assets/[name].js',
        assetFileNames: 'assets/[name][extname]'
      }
    }
  },
  server: { port: 5173, strictPort: true }
});
