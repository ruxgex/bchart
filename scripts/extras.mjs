// What the package holds besides the bundles, made from the `echarts` dev dependency so that it stays the same there and here:
// type declarations, themes and locales. All of it is data under the Apache License 2.0, see NOTICE.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const LICENSE_COMMENT = /\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\/\s*/;

export async function writeExtras(root) {
  const source = join(root, 'node_modules/echarts'), { version } = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8')), origin = `of Apache ECharts ${version} (Apache-2.0, see NOTICE)`;
  writeTypes(source, join(root, 'dist/types'), origin);
  writeDataTool(join(root, 'dist/extension'));
  await writeHelpers(join(root, 'dist'));
  for (const [folder, kind] of [['theme', 'theme'], ['i18n', 'locale']]) writeRegistrations(join(source, folder), join(root, 'dist', folder), kind, origin);
}

/** ECharts' own declarations: options, events and the API are the same. Each comes twice, for `import` and for `require`. */
function writeTypes(source, out, origin) {
  mkdirSync(out, { recursive: true });
  const read = name => readFileSync(join(source, name), 'utf8');
  const write = (name, text) => {
    const head = `// Type declarations ${origin}, with a few additions.\n`;
    writeFileSync(join(out, `${name}.d.ts`), head + text);
    writeFileSync(join(out, `${name}.d.cts`), head + text.replace(/from '\.\/([\w-]+)\.js'/g, "from './$1.cjs'"));
  };
  const own = "/** The version of Bchart; `version` is that of the ECharts it is compatible with. */\nexport declare const bchartVersion: string;\n";
  for (const name of ['shared', 'charts', 'components', 'features', 'option', 'renderers']) write(name, read(`types/dist/${name}.d.ts`));
  for (const name of ['all', 'core']) write(name, `${read(`types/dist/${name}.d.ts`).trimEnd()}\n${own}`);
  write('ssr-client', read('ssr/client/types/index.d.ts').replace(LICENSE_COMMENT, ''));
  write('data-tool', `export declare const version: string;
export declare const gexf: { parse(xml: string | Document): { nodes: any[]; links: any[] } | null };
export declare function prepareBoxplotData(rawData: number[][], opt?: { boundIQR?: number | 'none'; layout?: 'horizontal' | 'vertical' }): { boxData: number[][]; outliers: number[][]; axisData: string[] };
`);
  write('gexf', 'export declare function parse(xml: string | Document): { nodes: any[]; links: any[] } | null;\n');
  write('prepare-boxplot-data', "import { prepareBoxplotData } from './data-tool.js';\nexport default prepareBoxplotData;\n");
  write('nothing', 'export {};\n');
}

/** The places where ECharts has its data tools; here they are part of the library. */
function writeDataTool(out) {
  mkdirSync(out, { recursive: true });
  const names = ['version', 'gexf', 'prepareBoxplotData'];
  const files = {
    'data-tool': [`export const { ${names.join(', ')} } = dataTool;`, `module.exports = dataTool;`],
    gexf: ['export const { parse } = dataTool.gexf;', 'module.exports = dataTool.gexf;'],
    'prepare-boxplot-data': ['export default dataTool.prepareBoxplotData;', 'module.exports = dataTool.prepareBoxplotData;\nmodule.exports.default = dataTool.prepareBoxplotData;'],
  };
  for (const [name, [esm, cjs]] of Object.entries(files)) {
    writeFileSync(join(out, `${name}.mjs`), `import { dataTool } from '../bchart.mjs';\n${esm}\n`);
    writeFileSync(join(out, `${name}.cjs`), `const { dataTool } = require('../bchart.cjs');\n${cjs}\n`);
  }
}

/** `echarts/lib/util/number` and the like, which extensions import helpers from. */
async function writeHelpers(dist) {
  const bchart = await import(`${pathToFileURL(join(dist, 'bchart.mjs'))}?${Date.now()}`), out = join(dist, 'util');
  mkdirSync(out, { recursive: true });
  for (const name of ['number', 'format', 'time', 'graphic']) {
    const keys = Object.keys(bchart[name]);
    writeFileSync(join(out, `${name}.mjs`), `import { ${name} } from '../bchart.mjs';\nexport const { ${keys.join(', ')} } = ${name};\n`);
    writeFileSync(join(out, `${name}.cjs`), `module.exports = require('../bchart.cjs').${name};\n`);
    for (const [types, all] of [['d.ts', 'all.js'], ['d.cts', 'all.cjs']]) writeFileSync(join(out, `${name}.${types}`), `import { ${name} } from '../types/${all}';\n${keys.map(key => `export import ${key} = ${name}.${key};\n`).join('')}`);
  }
}

/** Files that register a theme or a locale, as a module (`.mjs`) and for `require`, AMD and script tags (`.js`). */
function writeRegistrations(source, out, kind, origin) {
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'package.json'), '{ "type": "commonjs" }\n');
  const method = kind === 'theme' ? 'registerTheme' : 'registerLocale';
  for (const file of readdirSync(source).filter(name => name.endsWith('.js'))) {
    const name = file.slice(0, -3), { calls, exported } = run(readFileSync(join(source, file), 'utf8')), comment = `// The ${kind} \`${name.replace(/^lang|-obj$/g, '')}\` ${origin}.\n`;
    if (name.endsWith('-obj')) {
      const keys = Object.keys(exported);
      writeFileSync(join(out, `${name}.mjs`), `${comment}export const ${keys.map(key => `${key} = ${print(exported[key])}`).join(',\n  ')};\nexport default { ${keys.join(', ')} };\n`);
      writeFileSync(join(out, file), `${comment}module.exports = ${print(exported)};\n`);
      continue;
    }
    const register = library => calls.map(args => `${library}${method}(${args.map(print).join(', ')});`).join('\n');
    if (!calls.length) throw new Error(`${file} registers nothing`);
    writeFileSync(join(out, `${name}.mjs`), `${comment}import { ${method} } from '../bchart.mjs';\n${register('')}\n`);
    writeFileSync(join(out, file), `${comment}(function (root, factory) {
  if (typeof define === 'function' && define.amd) define(['bchart'], factory);
  else if (typeof module === 'object' && module.exports) factory(require('../bchart.cjs'));
  else factory(root.bchart);
})(typeof self !== 'undefined' ? self : this, function (bchart) {
${register('bchart.')}
});
`);
  }
}
function run(code) {
  const calls = [], exported = {}, record = (...args) => calls.push(args);
  new Function('exports', 'require', 'module', 'define', code)(exported, () => ({ registerTheme: record, registerLocale: record }), undefined, undefined);
  return { calls, exported };
}
const print = value => JSON.stringify(value, (key, inner) => { if (typeof inner === 'function') throw new Error(`a function in ${key}`); return inner; });
