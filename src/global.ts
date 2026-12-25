// The script-tag build: everything on `window.bchart`, and on `window.echarts` when that is free.
import * as bchart from './index.ts';

const root: any = typeof globalThis !== 'undefined' ? globalThis : self;
const all = { ...bchart };
root.bchart = all;
if (!root.echarts) root.echarts = all;
