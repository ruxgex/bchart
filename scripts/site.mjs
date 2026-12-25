// Builds the website into site-dist/. Needs `npm run build` first.
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import * as esbuild from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), out = join(root, 'site-dist');
const copies = {
  'dist/bchart.min.js': 'bchart.min.js',
  'node_modules/echarts/dist/echarts.min.js': 'echarts.min.js',
  'bench/cases.js': 'cases.js',
  'site/site.css': 'site.css',
  LICENSE: 'LICENSE.txt',
  NOTICE: 'NOTICE.txt',
  'node_modules/echarts/LICENSE': 'echarts-LICENSE.txt',
  'node_modules/echarts/NOTICE': 'echarts-NOTICE.txt',
  'node_modules/zrender/LICENSE': 'zrender-LICENSE.txt',
};

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const [from, to] of Object.entries(copies)) copyFileSync(join(root, from), join(out, to));
cpSync(join(root, 'site/fonts'), join(out, 'fonts'), { recursive: true });

const kilobytes = file => String(Math.round(gzipSync(readFileSync(join(out, file)), { level: 9 }).length / 1000));
const values = { BCHART_KB: kilobytes('bchart.min.js'), ECHARTS_KB: kilobytes('echarts.min.js') };
for (const page of ['index.html', 'docs.html', 'examples.html'])
  writeFileSync(join(out, page), readFileSync(join(root, 'site', page), 'utf8').replace(/\{\{(\w+)\}\}/g, (all, name) => values[name] ?? all));

await esbuild.build({ absWorkingDir: root, entryPoints: ['site/home.ts', 'site/examples.ts', 'site/common.ts'], entryNames: '[name]', outdir: out, bundle: true, format: 'iife', target: 'es2021', minify: true, charset: 'utf8' });
