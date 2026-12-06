import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

function cleanSubpageRouting(): Plugin {
  const routes = new Set(['/privacy', '/contact', '/terms']);
  const rewrite = (req: { url?: string }, _res: unknown, next: () => void) => {
    if (req.url) {
      const [pathname, query] = req.url.split('?');
      const clean = pathname.endsWith('/') && pathname.length > 1 ? pathname.slice(0, -1) : pathname;
      if (routes.has(clean)) {
        req.url = `${clean}/index.html${query ? `?${query}` : ''}`;
      }
    }
    next();
  };
  return {
    name: 'clean-subpage-routing',
    configureServer(server) {
      server.middlewares.use(rewrite);
    },
    configurePreviewServer(server) {
      server.middlewares.use(rewrite);
    },
  };
}

export default defineConfig({
  plugins: [cleanSubpageRouting()],
  server: {
    proxy: {
      // 开发环境将同源 /ws 代理到本地游戏服务器（npm run server:dev）
      '/ws': { target: `ws://localhost:${process.env.GAME_SERVER_PORT ?? 8787}`, ws: true },
    },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        privacy: resolve(import.meta.dirname, 'privacy/index.html'),
        contact: resolve(import.meta.dirname, 'contact/index.html'),
        terms: resolve(import.meta.dirname, 'terms/index.html'),
      },
      output: {
        manualChunks(id) {
          const i18nMatch = id.match(/\/src\/data\/i18n\/([^/]+)\.ts$/);
          if (i18nMatch) return `i18n-${i18nMatch[1]}`;
          if (id.includes('/src/data/') || id.includes('/shared/data/')) return 'world-data';
        },
      },
    },
  },
});
