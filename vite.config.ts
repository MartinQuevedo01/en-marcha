import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** `vite build` arma la aplicación para el servidor. Con `--mode demo`, la que corre entera en el navegador. */
export default defineConfig(({ mode }) => ({
    base: mode === 'demo' ? './' : '/',
    publicDir: mode === 'demo' ? false : 'public',
    plugins: [react(), mode === 'demo' && demo()],
    worker: { format: 'es' },
    optimizeDeps: { exclude: ['@electric-sql/pglite'] },
    server: { proxy: { '/api': 'http://localhost:8000' } },
    build: { target: 'es2024', assetsInlineLimit: 0, chunkSizeWarningLimit: 1000 },
}));

function demo(): Plugin {
    const file = (path: string) => readFileSync(new URL(path, import.meta.url));
    return {
        name: 'demo',
        transformIndexHtml: {
            order: 'pre',
            handler: html => html.replace('/src/web/server.tsx', '/src/demo/main.tsx').replace(/ *<link rel="manifest".*\n/, '')
                .replace('href="/icon.svg"', 'href="./icon.svg"').replace(/ *<title>.*\n/, file('src/demo/head.html').toString()),
        },
        generateBundle(_, bundle) {
            this.emitFile({ type: 'asset', fileName: 'icon.svg', source: file('public/icon.svg') });
            this.emitFile({ type: 'asset', fileName: 'preview.png', source: file('src/demo/preview.png') });
            // GitHub Pages no comprime los archivos de la base: se publican ya comprimidos y los abre la página
            for (const [fileName, asset] of Object.entries(bundle)) {
                if (asset.type !== 'asset' || !/\.(wasm|data)$/.test(fileName)) continue;
                this.emitFile({ type: 'asset', fileName: `${fileName}.gz`, source: gzipSync(asset.source, { level: 9 }) });
                delete bundle[fileName];
            }
        },
    };
}
