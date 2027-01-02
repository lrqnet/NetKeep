import { fileURLToPath } from 'node:url';
import inertia from '@inertiajs/vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig(({ isSsrBuild }) => ({
    base: '/build/',
    publicDir: false,
    resolve: {
        alias: {
            '@': fileURLToPath(new URL('./resources/js', import.meta.url)),
        },
    },
    build: {
        outDir: isSsrBuild ? 'bootstrap/ssr' : 'public/build',
        manifest: isSsrBuild ? false : 'manifest.json',
        ssr: isSsrBuild ? 'resources/js/app.tsx' : false,
        emptyOutDir: true,
        rolldownOptions: {
            input: isSsrBuild
                ? 'resources/js/app.tsx'
                : ['resources/css/app.css', 'resources/js/app.tsx'],
            output: {
                codeSplitting: {
                    groups: [
                        {
                            name: 'react-runtime',
                            test: /node_modules\/(react|react-dom|scheduler)\//,
                            priority: 20,
                        },
                    ],
                },
            },
        },
    },
    plugins: [
        inertia(),
        react({
            babel: {
                plugins: ['babel-plugin-react-compiler'],
            },
        }),
        tailwindcss(),
    ],
}));
