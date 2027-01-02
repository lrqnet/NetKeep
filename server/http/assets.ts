import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { PageAssets } from './inertia.js';

type ManifestEntry = { file: string; css?: string[]; imports?: string[] };

export async function pageAssets(): Promise<PageAssets & { version: string }> {
    const contents = await readFile('public/build/manifest.json', 'utf8');
    const manifest = JSON.parse(contents) as Record<string, ManifestEntry>;
    const styles = new Set<string>();
    const visited = new Set<string>();
    const collect = (key: string): void => {
        if (visited.has(key)) {
            return;
        }

        visited.add(key);
        const entry = manifest[key];

        if (!entry) {
            throw new Error('asset_manifest_invalid');
        }

        for (const css of entry.css ?? []) {
            styles.add(`/build/${css}`);
        }

        for (const imported of entry.imports ?? []) {
            collect(imported);
        }
    };
    collect('resources/js/app.tsx');
    const css = manifest['resources/css/app.css'];

    if (css) {
        styles.add(`/build/${css.file}`);
    }

    return {
        scripts: [`/build/${manifest['resources/js/app.tsx']!.file}`],
        styles: [...styles],
        version: createHash('sha256').update(contents).digest('hex'),
    };
}
