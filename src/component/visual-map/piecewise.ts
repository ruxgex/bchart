// Visual maps in pieces: one symbol for each interval, value or category.
import { clone, hasOwn, isObject, retrieve2 } from '../../util/util.ts';
import { reformIntervals } from '../../util/number.ts';
import { box } from '../../util/layout.ts';
import { registerModel } from '../../model/component.ts';
import { registerComponentView } from '../../core/registry.ts';
import { Group } from '../../render/element.ts';
import { createSymbol } from '../../render/symbol.ts';
import { Text } from '../../render/text.ts';
import { textStyle } from '../../label/style.ts';
import { defaultVisual, findPiece, VISUAL_TYPES, type Piece } from '../../visual/mapping.ts';
import { itemAlign, STATES, VisualMapModel, VisualMapView, type State, type VisualMeta } from './model.ts';

/** `gte`, `gt` and `min` in order of preference, and whether the edge itself counts. */
const EDGES: [string, number][][] = [[['gte', 1], ['gt', 0], ['min', 1]], [['lte', 1], ['lt', 0], ['max', 1]]];

class PiecewiseModel extends VisualMapModel {
  static type = 'visualMap.piecewise';
  private pieces: Piece[] = [];
  private mode: 'pieces' | 'categories' | 'splitNumber';

  optionUpdated(newOption: any, isInit?: boolean) {
    super.optionUpdated(newOption, isInit);
    const { pieces, categories } = this.option as any;
    this.mode = pieces?.length ? 'pieces' : categories ? 'categories' : 'splitNumber';
    this.pieces = this.mode === 'pieces' ? this.givenPieces(pieces) : categories && this.mode === 'categories' ? this.categoryPieces(categories) : this.evenPieces();
    this.resetSelected(newOption, isInit);
    this.resetMappings((mapping, state) => {
      if (this.mode === 'categories') {
        mapping.mappingMethod = 'category';
        mapping.categories = categories.slice();
        return;
      }
      mapping.mappingMethod = 'piecewise';
      mapping.dataExtent = this.getExtent();
      mapping.pieceList = this.pieces.map(piece => ({ ...piece, visual: state === 'inRange' ? piece.visual : null }));
    });
  }
  /** Visuals given for single pieces need a counterpart for the others. */
  protected completeVisuals() {
    const option: any = this.option, category = this.isCategory();
    for (const type of VISUAL_TYPES) {
      if (!option.pieces?.some((piece: any) => isObject(piece) && hasOwn(piece, type))) continue;
      if (STATES.some(state => [option, option.target].some(own => own?.[state] && hasOwn(own[state], type)))) continue;
      for (const state of STATES) (option[state] ||= {})[type] = defaultVisual(type, state === 'inRange', category);
    }
    super.completeVisuals();
  }

  private evenPieces(): Piece[] {
    const option: any = this.option, [lo, hi] = this.extent, count = option.splitNumber = Math.max(parseInt(option.splitNumber, 10), 1), out: Piece[] = [];
    let precision = Math.min(option.precision, 20), step = (hi - lo) / count;
    while (+step.toFixed(precision) !== step && precision < 5) precision++;
    option.precision = precision;
    step = +step.toFixed(precision);
    if (option.minOpen) out.push({ interval: [-Infinity, lo], close: [0, 0] });
    for (let i = 0, from = lo; i < count; from += step, i++) out.push({ interval: [from, i === count - 1 ? hi : from + step], close: [1, 1] });
    if (option.maxOpen) out.push({ interval: [hi, Infinity], close: [0, 0] });
    reformIntervals(out as any);
    out.forEach((piece, index) => {
      piece.index = index;
      piece.text = this.formatValueText(piece.interval);
    });
    return out;
  }
  private categoryPieces(names: any[]): Piece[] { return this.ordered(names.map(value => ({ text: this.formatValueText(value, true), value }))); }
  private givenPieces(given: any[]): Piece[] {
    const out = this.ordered(given.map((source, index) => {
      if (!isObject(source) as boolean) source = { value: source };
      const piece: Piece = { text: source.label ?? '', index };
      if (hasOwn(source, 'value')) {
        piece.value = source.value;
        piece.interval = [source.value, source.value];
        piece.close = [1, 1];
      } else {
        const plain: boolean[] = [];
        piece.interval = [-Infinity, Infinity];
        piece.close = [0, 0];
        EDGES.forEach((names, side) => {
          const at = names.findIndex(([name]) => source[name] != null);
          if (at < 0) return;
          piece.interval[side] = source[names[at][0]];
          piece.close[side] = names[at][1];
          plain[side] = at === 2;
        });
        if (plain[0] && piece.interval[1] === Infinity) piece.close[0] = 0;
        if (plain[1] && piece.interval[0] === -Infinity) piece.close[1] = 0;
        if (piece.interval[0] === piece.interval[1] && piece.close[0] && piece.close[1]) piece.value = piece.interval[0];
      }
      const visual: any = {};
      for (const type of VISUAL_TYPES) if (hasOwn(source, type)) visual[type] = source[type];
      piece.visual = Object.keys(visual).length ? visual : null;
      return piece;
    }));
    reformIntervals(out as any);
    for (const piece of out) {
      const { close } = piece;
      piece.text ||= this.formatValueText(piece.value != null ? piece.value : piece.interval, false, [close[1] ? '≤' : '<', close[0] ? '≥' : '>']);
    }
    return out;
  }
  private ordered(pieces: Piece[]) {
    const { inverse, orient } = this.option as any;
    return (orient === 'vertical' ? !inverse : inverse) ? pieces.reverse() : pieces;
  }

  private resetSelected(newOption: any, isInit?: boolean) {
    const option: any = this.option, selected = option.selected = (isInit ? option : newOption).selected || {}, single = option.selectedMode === 'single';
    let found = false;
    for (const piece of this.pieces) {
      const key = this.keyOf(piece);
      if (!hasOwn(selected, key)) selected[key] = true;
    }
    if (!single) return;
    for (const piece of this.pieces) {
      const key = this.keyOf(piece);
      if (!selected[key]) continue;
      if (found) selected[key] = false;
      found = true;
    }
  }
  protected itemSymbol() { return this.get('itemSymbol'); }
  keyOf(piece: Piece) { return `${this.mode === 'categories' ? piece.value : piece.index}`; }
  getPieceList() { return this.pieces; }
  setSelected(selected: any) { (this.option as any).selected = clone(selected); }
  getValueState(value: any): State {
    const i = findPiece(value, this.pieces);
    return i != null && (this.option as any).selected[this.keyOf(this.pieces[i])] ? 'inRange' : 'outOfRange';
  }
  findTargetDataIndices(index: number) { return this.rowsWhere(value => findPiece(value, this.pieces) === index); }
  representative(piece: Piece): any {
    if (this.isCategory() || piece.value != null) return piece.value;
    const [lo, hi] = piece.interval || [];
    return lo === -Infinity && hi === Infinity ? 0 : (lo + hi) / 2;
  }
  getVisualMeta(colorOf: (value: any, state: State) => string): VisualMeta {
    if (this.isCategory()) return;
    const stops: VisualMeta['stops'] = [], outerColors = ['', ''], pieces = this.pieces.slice();
    const put = (interval: number[], state?: State) => {
      const value = this.representative({ interval }), color = colorOf(value, state || this.getValueState(value));
      if (interval[0] === -Infinity) outerColors[0] = color;
      else if (interval[1] === Infinity) outerColors[1] = color;
      else stops.push({ value: interval[0], color }, { value: interval[1], color });
    };
    if (!pieces.length) pieces.push({ interval: [-Infinity, Infinity] });
    else {
      const from = pieces[0].interval[0], to = pieces[pieces.length - 1].interval[1];
      if (from !== -Infinity) pieces.unshift({ interval: [-Infinity, from] });
      if (to !== Infinity) pieces.push({ interval: [to, Infinity] });
    }
    let reached = -Infinity;
    for (const { interval } of pieces) {
      if (!interval) continue;
      if (interval[0] > reached) put([reached, interval[0]], 'outOfRange');
      put(interval.slice());
      reached = interval[1];
    }
    return { stops, outerColors };
  }
}

class PiecewiseView extends VisualMapView {
  static type = 'visualMap.piecewise';
  protected draw() {
    const { model, group } = this, { itemSize } = model, gap = model.get('textGap'), textModel = model.getModel('textStyle');
    const orient = model.get('orient'), given = model.get('align'), align = orient === 'vertical' ? itemAlign(model, this.api) : !given || given === 'auto' ? 'left' : given;
    const reversed = orient === 'horizontal' ? model.get('inverse') : !model.get('inverse'), text = model.get('text'), ends: string[] = text && !reversed ? text.slice().reverse() : text;
    const labels = model.get('showLabel', true) ?? !ends, silent = !model.get('selectedMode');
    const pieces = model.getPieceList().map((piece: Piece, index: number) => ({ piece, index }));
    if (reversed) pieces.reverse();

    const end = (i: number) => {
      if (!ends?.[i]) return [];
      const one = new Group();
      one.add(new Text({
        style: textStyle(textModel, {}, {
          x: labels ? (align === 'right' ? itemSize[0] : 0) : itemSize[0] / 2, y: itemSize[1] / 2, verticalAlign: 'middle', align: labels ? align : 'center', text: ends[i],
        }),
      }));
      return [one];
    };
    const items = pieces.map(({ piece, index }: any) => {
      const item: any = new Group(), value = model.representative(piece);
      item.onclick = () => this.toggle(piece);
      for (const [event, type] of [['mouseover', 'highlight'], ['mouseout', 'downplay']]) {
        item.on(event, () => { if (model.option.hoverLink) this.highlight(type, model.findTargetDataIndices(index)); });
      }
      const symbol = createSymbol(this.visualOf(value, 'symbol'), 0, 0, itemSize[0], itemSize[1], this.visualOf(value, 'color'));
      symbol.silent = silent;
      item.add(symbol);
      if (labels) {
        const side = textModel.get('align') || align;
        item.add(new Text({
          style: textStyle(textModel, {}, {
            x: side === 'right' ? -gap : itemSize[0] + gap, y: itemSize[1] / 2, text: piece.text, verticalAlign: textModel.get('verticalAlign') || 'middle', align: side,
            opacity: retrieve2(textModel.get('opacity'), model.getValueState(value) === 'outOfRange' ? 0.5 : 1),
          }),
          silent,
        }));
      }
      return item;
    });
    const children = [...end(0), ...items, ...end(1)];
    this.paint(children, null);
    box(orient, group, model.get('itemGap'));
    group.add(this.backdrop());
    this.place();
  }
  private toggle(piece: Piece) {
    const { model } = this, { selectedMode, selected: current } = model.option, key = model.keyOf(piece), selected = clone(current);
    if (!selectedMode) return;
    if (selectedMode === 'single' || selectedMode === true) {
      selected[key] = true;
      for (const other of Object.keys(selected)) selected[other] = other === key;
    } else selected[key] = !selected[key];
    this.api.dispatchAction({ type: 'selectDataRange', from: this.uid, visualMapId: model.id, selected });
  }
}
registerModel(PiecewiseModel);
registerComponentView(PiecewiseView);
