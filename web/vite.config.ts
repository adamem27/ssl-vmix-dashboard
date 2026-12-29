import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

/** /vendor/maplibre-gl.{js,css} for player.html (a plain page, not bundled), from the installed package: works offline. */
function vendorMap() {
  const dir = path.join(path.dirname(createRequire(import.meta.url).resolve('maplibre-gl/package.json')), 'dist');
  const files = { 'maplibre-gl.js': 'text/javascript', 'maplibre-gl.css': 'text/css' } as Record<string, string>;
  return {
    name: 'vendor-map',
    generateBundle(this: any) { for (const f of Object.keys(files)) this.emitFile({ type: 'asset', fileName: `vendor/${f}`, source: fs.readFileSync(path.join(dir, f)) }); },
    configureServer(s: any) { s.middlewares.use('/vendor', (req: any, res: any, next: () => void) => { const f = String(req.url).slice(1).split('?')[0]; if (!files[f]) return next(); res.setHeader('content-type', files[f]); fs.createReadStream(path.join(dir, f)).pipe(res); }); },
  };
}

export default defineConfig({
  plugins: [react(), vendorMap()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: `http://127.0.0.1:${process.env.PORT ?? 4310}`, changeOrigin: false },
      '/tiles': { target: `http://127.0.0.1:${process.env.PORT ?? 4310}`, changeOrigin: false },
      '/live': { target: `http://127.0.0.1:${process.env.PORT ?? 4310}`, changeOrigin: false },
      '/json': { target: `http://127.0.0.1:${process.env.PORT ?? 4310}`, changeOrigin: false },
      // HTML graphics: the output page's data, files and pictures (its page itself is gfx-output.html here)
      '^/gfx/(api|files|asset|output)': { target: `http://127.0.0.1:${process.env.PORT ?? 4310}`, changeOrigin: false, ws: true },
    },
  },
  build: {
    outDir: 'dist', emptyOutDir: true,
    // commentator.html: the commentator screen as a static page (exported to a folder and uploaded by the venue PC)
    // gfx-output.html: the transparent output of the HTML graphics (/gfx/output), without the dashboard around it
    rollupOptions: { input: { main: 'index.html', commentator: 'commentator.html', 'gfx-output': 'gfx-output.html' } },
  },
});
