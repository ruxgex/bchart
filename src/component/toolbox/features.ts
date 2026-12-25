// The features of the toolbox that work on their own: save, restore, chart type and data view.
import { defaults, isArray, isFunction, isObject, isString, merge } from '../../util/util.ts';
import { SINGLE } from '../../model/refer.ts';
import { COLORS } from '../../model/theme.ts';
import { registerAction } from '../../core/registry.ts';
import { registerFeature, ToolboxFeature } from './toolbox.ts';
import { clear } from './history.ts';

class SaveAsImage extends ToolboxFeature {
  static defaults = (text: (path: string) => any) => ({
    show: true, icon: 'M4.7,22.9L29.3,45.5L54.7,23.4M4.6,43.6L4.6,58L53.8,58L53.8,43.6M29.2,45.1L29.2,0', title: text('title'), type: 'png',
    connectedBackgroundColor: '#fff', name: '', excludeComponents: ['toolbox'], lang: text('lang'),
  });
  onclick(ecModel: any, api: any) {
    const { model } = this, svg = api.getZr().painter.getType() === 'svg', type = svg ? 'svg' : model.get('type', true) || 'png';
    const link = document.createElement('a');
    link.download = `${model.get('name') || ecModel.get('title.0.text') || 'chart'}.${type}`;
    link.target = '_blank';
    link.href = api.getConnectedDataURL({
      type, backgroundColor: model.get('backgroundColor', true) || ecModel.get('backgroundColor') || '#fff',
      connectedBackgroundColor: model.get('connectedBackgroundColor'), excludeComponents: model.get('excludeComponents'), pixelRatio: model.get('pixelRatio'),
    });
    link.dispatchEvent(new MouseEvent('click', { view: document.defaultView, bubbles: true, cancelable: false }));
  }
}
registerFeature('saveAsImage', SaveAsImage);

class Restore extends ToolboxFeature {
  static defaults = (text: (path: string) => any) => ({
    show: true, title: text('title'),
    icon: 'M3.8,33.4 M47,18.9h9.8V8.7 M56.3,20.1 C52.1,9,40.5,0.6,26.8,2.1C12.6,3.7,1.6,16.2,2.1,30.6 M13,41.1H3.1v10.2 M3.7,39.9c4.2,11.1,15.8,19.5,29.5,18 c14.2-1.6,25.2-14.1,24.7-28.5',
  });
  onclick(ecModel: any, api: any) {
    clear(ecModel);
    api.dispatchAction({ type: 'restore', from: this.uid });
  }
}
registerFeature('restore', Restore);
registerAction({ type: 'restore', event: 'restore', update: 'prepareAndUpdate' }, (_: any, ecModel: any) => { ecModel.resetOption('recreate'); });

// ---- switching between lines, bars and stacks

const STACK = '__ec_magicType_stack__';
class MagicType extends ToolboxFeature {
  static defaults = (text: (path: string) => any) => ({
    show: true, type: [] as string[], title: text('title'), option: {}, seriesIndex: {},
    icon: {
      line: 'M4.1,28.9h7.1l9.3-22l7.4,38l9.7-19.7l3,12.8h14.9M4.1,58h51.4',
      bar: 'M6.7,22.9h10V48h-10V22.9zM24.9,13h10v35h-10V13zM43.2,2h10v46h-10V2zM3.1,58h53.7',
      stack: 'M8.2,38.4l-8.4,4.1l30.6,15.3L60,42.5l-8.1-4.1l-21.5,11L8.2,38.4z M51.9,30l-8.1,4.2l-13.4,6.9l-13.9-6.9L8.2,30l-8.4,4.2l8.4,4.2l22.2,11l21.5-11l8.1-4.2L51.9,30z M51.9,21.7l-8.1,4.2L35.7,30l-5.3,2.8L24.9,30l-8.4-4.1l-8.3-4.2l-8.4,4.2L8.2,30l8.3,4.2l13.9,6.9l13.4-6.9l8.1-4.2l8.1-4.1L51.9,21.7zM30.4,2.2L-0.2,17.5l8.4,4.1l8.3,4.2l8.4,4.2l5.5,2.7l5.3-2.7l8.1-4.2l8.1-4.2l8.1-4.1L30.4,2.2z',
    },
  });
  getIcons() {
    const icons = this.model.get('icon'), out: Record<string, string> = {};
    for (const type of this.model.get('type') || []) if (icons[type]) out[type] = icons[type];
    return out;
  }
  onclick(ecModel: any, api: any, type: string) {
    const { model } = this, option: any = { series: [] }, only = model.get(['seriesIndex', type]);
    if (type === 'line' || type === 'bar') for (const icon of ['line', 'bar']) model.setIconStatus(icon, 'normal');
    model.setIconStatus(type, 'emphasis');
    ecModel.eachComponent({ mainType: 'series', query: only == null ? null : { seriesIndex: only } }, (series: any) => {
      const next = this.changed(type, series);
      if (next) option.series.push(defaults(next, series.option));
      const system = series.coordinateSystem;
      const category = type !== 'stack' && system?.type === 'cartesian2d' && system.getAxesByScale('ordinal')[0];
      if (!category) return;
      const name = category.dim + 'Axis', { componentIndex } = series.getReferringComponents(name, SINGLE).models[0], axes = option[name] ||= [];
      while (axes.length <= componentIndex) axes.push({});
      axes[componentIndex].boundaryGap = type === 'bar';
    });
    let newTitle: any, currentType = type;
    if (type === 'stack') {
      const { title } = model.option;
      newTitle = merge({ stack: title.tiled, tiled: title.stack }, title);
      if (model.get(['iconStatus', type]) !== 'emphasis') currentType = 'tiled';
    }
    api.dispatchAction({ type: 'changeMagicType', currentType, newOption: option, newTitle, featureName: 'magicType' });
  }
  private changed(type: string, series: any): any {
    const { model } = this, { id, subType } = series, extra = model.get(['option', type]) || {};
    if (type === 'stack') {
      if (subType !== 'line' && subType !== 'bar') return null;
      const stacked = series.get('stack') === STACK;
      model.setIconStatus('stack', stacked ? 'normal' : 'emphasis');
      return merge({ id, stack: stacked ? '' : STACK }, extra, true);
    }
    if (subType !== (type === 'line' ? 'bar' : 'line')) return null;
    return { id, type, data: series.get('data'), stack: series.get('stack'), markPoint: series.get('markPoint'), markLine: series.get('markLine'), ...extra };
  }
}
registerFeature('magicType', MagicType);
registerAction({ type: 'changeMagicType', event: 'magicTypeChanged', update: 'prepareAndUpdate' }, (payload: any, ecModel: any) => { ecModel.mergeOption(payload.newOption); });

// ---- the data as text

const RULE = '-'.repeat(59), BETWEEN = `\n\n${RULE}\n\n`;
interface Block { axisDim: string; axisIndex: number }

/** Series over the same categories share a table; the others are listed one by one. */
function toText(ecModel: any): { value: string; blocks: Block[] } {
  const tables = new Map<any, any[]>(), lists: string[] = [], blocks: Block[] = [];
  ecModel.eachRawSeries((series: any) => {
    const system = series.coordinateSystem, base = system && (system.type === 'cartesian2d' || system.type === 'polar') && system.getBaseAxis();
    if (base && base.type === 'category') {
      if (!tables.has(base)) { tables.set(base, []); blocks.push({ axisDim: base.dim, axisIndex: base.index }); }
      tables.get(base).push(series);
      return;
    }
    const data = series.getRawData(), lines = [series.name];
    for (let i = 0; i < data.count(); i++) {
      const name = data.getName(i), values = data.dimensions.map((dim: string) => data.get(dim, i));
      lines.push([...(name ? [name] : []), ...values].join('\t'));
    }
    lists.push(lines.join('\n'));
  });
  const parts: string[] = [];
  tables.forEach((group, axis) => {
    const columns = group.map(series => {
      const data = series.getRawData(), dim = data.mapDimension(series.coordinateSystem.getOtherAxis(axis).dim);
      return data.mapArray(dim, (value: any) => value);
    });
    const rows = axis.model.getCategories().map((name: any, i: number) => [name, ...columns.map(column => column[i])].join('\t'));
    parts.push([[' ', ...group.map(series => series.name)].join('\t'), ...rows].join('\n'));
  });
  return { value: [parts.join(BETWEEN), lists.join(BETWEEN)].filter(text => /\S/.test(text)).join(BETWEEN), blocks };
}
function fromText(text: string, blocks: Block[]): any {
  const option: any = { series: [] };
  text.split(new RegExp(`\n*${RULE}\n*`)).forEach((part, at) => {
    const lines = part.split(/\n+/), cells = (line: string) => line.trim().split(/\t+/);
    if (lines.length > 1 && lines[0].includes('\t')) {
      const series = cells(lines.shift()).map(name => ({ name, data: [] as string[] })), categories: string[] = [], block = blocks[at];
      lines.forEach((line, i) => {
        const [category, ...values] = cells(line);
        categories.push(category);
        values.forEach((value, k) => { if (series[k]) series[k].data[i] = value; });
      });
      if (!block) return;
      (option[block.axisDim + 'Axis'] ||= [])[block.axisIndex] = { data: categories };
      option.series.push(...series);
      return;
    }
    const name = lines.shift().trim(), data: any[] = [];
    lines.forEach((line, i) => {
      if (!line.trim()) return;
      const items: any[] = cells(line), label = isNaN(items[0]) ? items.shift() : null, numbers = items.map(Number), value = numbers.length === 1 ? numbers[0] : numbers;
      data[i] = label == null ? value : { name: label, value };
    });
    option.series.push({ name, data });
  });
  return option;
}

class DataView extends ToolboxFeature {
  static defaults = (text: (path: string) => any) => ({
    show: true, readOnly: false, optionToContent: null as any, contentToOption: null as any, title: text('title'), lang: text('lang'),
    icon: 'M17.5,17.3H33 M17.5,17.3H33 M45.4,29.5h-28 M11.5,2v56H51V14.8L38.4,2H11.5z M38.4,2.2v12.7H51 M45.4,41.7h-28',
    backgroundColor: COLORS.background, textColor: COLORS.primary, textareaColor: COLORS.background, textareaBorderColor: '#b7b9be', buttonColor: '#6578ba', buttonTextColor: '#fff',
  });
  private panel: HTMLElement;
  onclick(ecModel: any, api: any) {
    setTimeout(() => api.dispatchAction({ type: 'hideTip' }));
    const { model } = this, host: HTMLElement = api.getDom(), lang = model.get('lang') || [], write = model.get('optionToContent'), read = model.get('contentToOption');
    this.close();
    const element = (tag: string, css: string, styles: any = {}) => {
      const el = document.createElement(tag);
      el.style.cssText = css;
      for (const key of Object.keys(styles)) if (styles[key]) (el.style as any)[key] = styles[key];
      return el;
    };
    const root = element('div', 'position:absolute;top:0;bottom:0;left:0;right:0;padding:5px', { backgroundColor: model.get('backgroundColor') || '#fff' });
    const header = element('h4', 'margin:10px 20px', { color: model.get('textColor') });
    header.innerHTML = lang[0] || model.get('title');
    const main = element('div', 'overflow:auto', { height: `${host.clientHeight - 80}px` });
    const text = toText(ecModel);
    const area = element('textarea', 'display:block;width:100%;height:100%;font-family:monospace;font-size:14px;line-height:1.6rem;resize:none;box-sizing:border-box;outline:none', {
      color: model.get('textColor'), borderColor: model.get('textareaBorderColor'), backgroundColor: model.get('textareaColor'),
    }) as HTMLTextAreaElement;
    if (isFunction(write)) {
      const content: any = write(api.getOption());
      if (isString(content)) main.innerHTML = content;
      else if (content?.nodeType) main.appendChild(content);
    } else {
      area.readOnly = model.get('readOnly');
      area.value = text.value;
      main.appendChild(area);
    }
    const bar = element('div', 'position:absolute;bottom:5px;left:0;right:0');
    const button = (label: string, run: () => void) => {
      const el = element('div', 'float:right;margin-right:20px;border:none;cursor:pointer;padding:2px 5px;font-size:12px;border-radius:3px', {
        backgroundColor: model.get('buttonColor'), color: model.get('buttonTextColor'),
      });
      el.innerHTML = label;
      el.addEventListener('click', run);
      bar.appendChild(el);
    };
    if (!model.get('readOnly')) button(lang[2], () => {
      let next: any;
      // With only one of the two callbacks there is no telling how to read the content back.
      const readable = (read == null) === (write == null);
      try { if (readable) next = isFunction(read) ? read(main, api.getOption()) : fromText(area.value, text.blocks); }
      finally { this.close(); }
      if (next) api.dispatchAction({ type: 'changeDataView', newOption: next });
    });
    button(lang[1], () => this.close());
    root.append(header, main, bar);
    host.appendChild(root);
    this.panel = root;
  }
  private close() { this.panel?.remove(); this.panel = null; }
  dispose() { this.close(); }
}
registerFeature('dataView', DataView);
registerAction({ type: 'changeDataView', event: 'dataViewChanged', update: 'prepareAndUpdate' }, ({ newOption }: any, ecModel: any) => {
  const series = (newOption.series || []).map((next: any) => {
    const model = ecModel.getSeriesByName(next.name)[0];
    if (!model) return { type: 'scatter', ...next };
    const before = model.get('data');
    // Items that were objects keep what the text does not show, such as their styles.
    const data = (next.data || []).map((value: any, i: number) => {
      const old = before?.[i];
      if (!isObject(old) || isArray(old)) return value;
      const item = isObject(value) && !isArray(value) ? value : { value }, nameless = old.name != null && item.name == null;
      const merged: any = { ...old, ...item };
      if (nameless) delete merged.name;
      return merged;
    });
    return { name: next.name, data };
  });
  ecModel.mergeOption({ ...newOption, series });
});
