// Decals: small repeated patterns drawn over a fill, so that series differ by more than colour.
import { isArray, isNumber, isString, LRU } from '../util/util.ts';
import { lcm } from '../util/number.ts';
import { platform } from '../render/text.ts';
import { brushSingle } from '../render/canvas.ts';
import { createSymbol } from '../render/symbol.ts';
import { PRIORITY, registerVisual } from '../core/registry.ts';

const DEFAULTS = {
  symbol: 'rect', symbolSize: 1, symbolKeepAspect: true, color: 'rgba(0, 0, 0, 0.2)', backgroundColor: null as string,
  dashArrayX: 5 as any, dashArrayY: 5 as any, rotation: 0, maxTileWidth: 512, maxTileHeight: 512,
};
const made = new WeakMap<any, any>();
const tiles = new LRU<{ image?: any; symbols?: any[]; width: number; height: number }>(100);

const up = (n: number) => Math.ceil(n);
const even = (list: number[]) => list.length % 2 ? list.concat(list) : list;
const total = (list: number[]) => list.reduce((sum, n) => sum + n, 0);

/** One list of dashes and gaps per row. */
function dashesX(dash: any): number[][] {
  if (!dash || dash.length === 0) return [[0, 0]];
  if (isNumber(dash)) return [[up(dash), up(dash)]];
  if (dash.every(isNumber)) return [even(dash.map(up))];
  return dash.map((row: any) => isNumber(row) ? [up(row), up(row)] : even(row.map(up)));
}
function dashesY(dash: any): number[] {
  if (!dash || dash.length === 0) return [0, 0];
  return isNumber(dash) ? [up(dash), up(dash)] : even(dash.map(up));
}
function symbolRows(symbol: any): string[][] {
  if (!symbol || !symbol.length) return [['rect']];
  if (isString(symbol)) return [[symbol]];
  return symbol.every(isString) ? [symbol] : symbol.map((row: any) => isArray(row) ? row : [row]);
}

function drawTile(option: any, scale: number) {
  const rowsX = dashesX(option.dashArrayX), rowY = dashesY(option.dashArrayY), symbols = symbolRows(option.symbol), rowHeight = total(rowY);
  const repeat = symbols.reduce((n, row) => lcm(n, row.length), 1);
  const width = Math.max(1, Math.min(rowsX.reduce((n, row) => lcm(n, total(row)), 1) * repeat, option.maxTileWidth));
  const height = Math.max(1, Math.min(rowHeight * rowsX.length * symbols.length, option.maxTileHeight));
  const out: any[] = [];
  if (rowHeight > 0) {
    let y = -rowHeight, row = 0;
    for (let i = 0; y < height; i++) {
      const at = i % rowY.length;
      if (at % 2 === 0) {
        const dashes = rowsX[row], kinds = symbols[(i / 2) % symbols.length], margin = (1 - option.symbolSize) / 2;
        if (total(dashes) > 0) {
          let x = 0;
          for (let j = 0; x < width * 2; j++) {
            const w = dashes[j % dashes.length], h = rowY[at];
            if (j % dashes.length % 2 === 0) {
              out.push(createSymbol(kinds[(j / 2) % kinds.length], (x + w * margin) * scale, (y + h * margin) * scale,
                w * option.symbolSize * scale, h * option.symbolSize * scale, option.color, option.symbolKeepAspect));
            }
            x += w;
          }
        }
        row = (row + 1) % rowsX.length;
      }
      y += rowY[at];
    }
  }
  return { width, height, symbols: out };
}

/** Turns a decal option into a pattern the painters can fill with. */
export function decalPattern(decal: any, api: any): any {
  if (!decal || decal === 'none') return null;
  if (decal.dirty) made.delete(decal);
  const known = made.get(decal), dpr = api.getDevicePixelRatio(), svg = api.getZr().painter.type === 'svg';
  if (known && known.dpr === dpr && known.svg === svg) return known.pattern;
  const option = { ...DEFAULTS, ...decal };
  const { rotation, dirty, ...looks } = option, key = JSON.stringify([dpr, svg, looks]);
  let tile = tiles.get(key);
  if (!tile) {
    tile = drawTile(option, svg ? 1 : dpr);
    if (!svg) {
      const canvas = tile.image = platform.createCanvas();
      canvas.width = tile.width * dpr;
      canvas.height = tile.height * dpr;
      const ctx = canvas.getContext('2d');
      if (option.backgroundColor && option.backgroundColor !== 'none') {
        ctx.fillStyle = option.backgroundColor;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      for (const el of tile.symbols) brushSingle(ctx, el);
    }
    tiles.put(key, tile);
  }
  const pattern: any = { repeat: 'repeat', rotation, scaleX: svg ? 1 : 1 / dpr, scaleY: svg ? 1 : 1 / dpr };
  if (svg) Object.assign(pattern, { image: '', svgElements: tile.symbols, svgWidth: tile.width, svgHeight: tile.height });
  else pattern.image = tile.image;
  made.set(decal, { pattern, dpr, svg });
  if (dirty) decal.dirty = false;
  return pattern;
}

registerVisual(PRIORITY.VISUAL.DECAL, (ecModel: any, api: any) => {
  ecModel.eachSeries((series: any) => {
    const data = series.getData(), decal = data.getVisual('decal');
    if (data.hasItemVisual()) {
      for (let i = 0; i < data.count(); i++) {
        const own = data.getItemVisual(i, 'decal');
        if (own) data.ensureUniqueItemVisual(i, 'style').decal = decalPattern(own, api);
      }
    }
    if (decal) data.getVisual('style').decal = decalPattern(decal, api);
  });
});
