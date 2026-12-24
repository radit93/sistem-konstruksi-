import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from '@tailwindcss/node';
import { Scanner } from '@tailwindcss/oxide';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'public', 'build');
const chunksDir = path.join(outDir, 'chunks');

fs.mkdirSync(outDir, { recursive: true });
if (fs.existsSync(chunksDir)) {
    fs.rmSync(chunksDir, { recursive: true, force: true });
}

// 1. Kompilasi Tailwind CSS statis tanpa Preflight (menggantikan cdn.tailwindcss.com yang render-blocking).
const tailwindInputPath = path.join(rootDir, 'resources', 'css', 'tailwind-utilities.css');
const tailwindInput = fs.readFileSync(tailwindInputPath, 'utf8');
const compiler = await compile(tailwindInput, {
    base: path.dirname(tailwindInputPath),
    onDependency() {},
});
const scanner = new Scanner({
    sources: [
        { base: path.join(rootDir, 'resources', 'js'), pattern: '**/*.{js,jsx}', negated: false },
        { base: path.join(rootDir, 'resources', 'views'), pattern: '**/*.blade.php', negated: false },
    ],
});
const candidates = scanner.scan();
const css = compiler.build(candidates);
fs.writeFileSync(path.join(outDir, 'tailwind.css'), css, 'utf8');

// 2. Bundle JS dengan ES module code-splitting per role/tab agar beban awal ringan.
await esbuild.build({
    entryPoints: [path.join(rootDir, 'resources', 'js', 'app.jsx')],
    bundle: true,
    minify: true,
    splitting: true,
    format: 'esm',
    outdir: outDir,
    entryNames: 'app',
    chunkNames: 'chunks/[name]-[hash]',
    loader: { '.js': 'jsx', '.jsx': 'jsx' },
});
