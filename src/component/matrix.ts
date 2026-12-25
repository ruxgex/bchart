// Draws the headers, cells and lines of a matrix.
import { isFunction, isString } from '../util/util.ts';
import { formatTplSimple } from '../util/format.ts';
import { Model } from '../model/model.ts';
import { registerComponentView } from '../core/registry.ts';
import { ecData } from '../core/states.ts';
import { ComponentView } from '../core/view.ts';
import { labelModels, setLabel } from '../label/style.ts';
import { BoundingRect, matrix, subPixelOptimize, subPixelOptimizeLine } from '../render/geom.ts';
import { Line, Rect } from '../render/shapes.ts';
import { itemTooltip } from './tooltip/config.ts';
import type { Matrix, MatrixModel } from '../coord/matrix.ts';

/** Cells with a style of their own are drawn above their neighbours, whose borders they share. */
const CELL = { plain: 25, styled: 100 }, HEADER = { plain: 50, styled: 125 }, BORDER = 99;

/** Both ends are rounded the same way, so that borders of neighbours coincide. */
function crisp({ x, y, width, height }: any, lineWidth: number) {
  if (!lineWidth) return { x, y, width, height };
  const [left, top, right, bottom] = [x, y, x + width, y + height].map(edge => subPixelOptimize(edge, lineWidth, true));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

class MatrixView extends ComponentView {
  static type = 'matrix';
  render(model: MatrixModel, ecModel: any) {
    const system: Matrix = model.coordinateSystem, rect = system.getRect(), out: any[] = [], [x, y] = [model.getDimensionModel('x'), model.getDimensionModel('y')];
    const dims = [x.dim, y.dim];

    dims.forEach((dim, k) => {
      if (!dim.shouldShow()) return;
      for (const header of dim.headers) {
        const level = header.level - dim.levels.length;
        out.push(this.cell(model, ecModel, dim.model, header.option, header.option.value, k ? [level, header.first] : [header.first, level], header.rect, HEADER, k ? 'y' : 'x'));
      }
    });
    const table = (kind: 'body' | 'corner', [x0, x1]: number[], [y0, y1]: number[]) => {
      const cells = kind === 'body' ? model.getBody() : model.getCorner(), shared = new Model(model.getShallow(kind, true));
      for (let row = y0; row < y1; row++) {
        for (let column = x0; column < x1; column++) {
          const own = cells.cell(column, row), merge = own?.merge;
          if (merge && (merge[0][0] !== column || merge[1][0] !== row)) continue;
          const [left, right] = merge ? merge[0] : [column, column], [top, bottom] = merge ? merge[1] : [row, row];
          const a = system.unit(0, left), b = system.unit(0, right), c = system.unit(1, top), d = system.unit(1, bottom);
          const shape = { x: a.at, y: c.at, width: b.at + b.size - a.at, height: d.at + d.size - c.at };
          out.push(this.cell(model, ecModel, shared, own?.option, own?.option?.value, [column, row], shape, CELL, kind));
        }
      }
    };
    table('body', [0, dims[0].leaves], [0, dims[1].leaves]);
    if (dims.every(dim => dim.shouldShow())) table('corner', [-dims[1].levels.length, 0], [-dims[0].levels.length, 0]);

    const top = model.getShallow('borderZ2', true) ?? BORDER, look = model.getModel('backgroundStyle'), border = look.getItemStyle(['color', 'decal', 'shadowColor', 'shadowBlur', 'shadowOffsetX', 'shadowOffsetY']);
    out.push(
      new Rect({ shape: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, style: { ...look.getItemStyle(['borderWidth']), lineWidth: 0 }, silent: true, z2: 0 }),
      new Rect({ shape: crisp(rect, border.lineWidth), style: { ...border, fill: 'none' }, silent: true, z2: top }),
    );
    const first = [system.unit(0, 0), system.unit(1, 0)];
    if (dims[0].leaves && dims[1].leaves) {
      const divider = (own: any, shape: any) => {
        if (!own.dim.shouldShow()) return;
        const style = own.getModel('dividerLineStyle').getLineStyle();
        out.push(new Line({ shape: subPixelOptimizeLine({ percent: 1 }, shape, style), style, silent: true, z2: top - 1 }));
      };
      divider(x, { x1: rect.x, y1: first[1].at, x2: rect.x + rect.width, y2: first[1].at });
      divider(y, { x1: first[0].at, y1: rect.y, x2: first[0].at, y2: rect.y + rect.height });
    }
    this.paint(out, null);
  }

  private cell(model: MatrixModel, ecModel: any, shared: any, option: any, value: any, coord: number[], rect: any, z2: typeof CELL, targetType: string) {
    const cell = new Model(option, shared, ecModel), tooltip = model.getShallow('tooltip', true), events = model.get('triggerEvent', true);
    const style = new Model(option?.itemStyle, shared.getModel('itemStyle')).getItemStyle(), level = cell.getShallow('z2') ?? (option?.itemStyle ? z2.styled : z2.plain);
    const el: any = new Rect({ shape: crisp(rect, style.lineWidth), style, z2: level }), cursor = cell.get('cursor');
    if (cursor != null) el.cursor = cursor;
    let label: any;
    if (value != null) {
      const own = new Model(option?.label, shared.getModel('label'), ecModel), formatter = own.getShallow('formatter');
      let text = `${value}`;
      if (formatter) {
        const params = { componentType: 'matrix', componentIndex: model.componentIndex, name: text, value, coord: coord.slice(), $vars: ['name', 'value', 'coord'] };
        text = isString(formatter) ? formatTplSimple(formatter, params) : isFunction(formatter) ? `${formatter(params) ?? text}` : text;
      }
      setLabel(el, { ...labelModels(new Model({})), normal: own }, { defaultText: text, autoOverflowArea: true, layoutRect: { ...el.shape } });
      label = el.getTextContent();
      if (label) {
        label.z2 = level + 1;
        label.silent = own.get('silent') ?? !(events || tooltip?.show);
        label.ignoreHostSilent = true;
        const { overflow, lineOverflow } = label.style;
        if (overflow && overflow !== 'none' && lineOverflow) {
          // Whatever does not fit is cut off inside the border.
          const { x, y, width, height } = el.shape, inset = (el.style.lineWidth || 0) / 2;
          const clip = new BoundingRect(x + inset, y + inset, Math.max(0, width - inset * 2), Math.max(0, height - inset * 2));
          el.updateInnerText();
          clip.applyTransform(matrix.invert([], label.getLocalTransform()) as any);
          label.setClipPath(new Rect({ shape: { x: clip.x, y: clip.y, width: clip.width, height: clip.height } }));
        }
      }
      itemTooltip(el, model, text, tooltip, { xyLocator: coord.slice() });
    }
    el.silent = cell.get('silent') ?? (!style.fill || style.fill === 'none');
    if (events) {
      ecData(el).eventData = { componentType: 'matrix', componentIndex: model.componentIndex, matrixIndex: model.componentIndex, targetType, name: label?.style.text, value, coord: coord.slice() };
    }
    return el;
  }
}
registerComponentView(MatrixView);
