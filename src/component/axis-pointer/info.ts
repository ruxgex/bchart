// Which axes have a pointer, what it looks like, and which series it looks up.
import { clone, defaults, isArray, isFunction, isString, toArray } from '../../util/util.ts';
import { Model } from '../../model/model.ts';
import { axisRawValue } from '../../coord/axis.ts';

interface Link { mapper?: Function; axes: Map<string, AxisInfo> }
export interface AxisInfo {
  key: string;
  axis: any;
  system: any;
  /** The options of the pointer; `status` and `value` in it say whether and where it shows. */
  model: any;
  triggerTooltip: boolean;
  triggerEmphasis: boolean;
  involveSeries: boolean;
  snap: boolean;
  useHandle: boolean;
  series: any[];
  dataCount: number;
  link?: Link;
}
export interface PointerInfo {
  axes: Map<string, AxisInfo>;
  systems: { system: any; axes: Map<string, AxisInfo> }[];
}

const keyOf = (model: any) => `${model.type}||${model.id}`;
const handleShown = (model: any) => !!model.get(['handle', 'show']);
const COPIED = ['type', 'snap', 'lineStyle', 'shadowStyle', 'label', 'animation', 'animationDurationUpdate', 'animationEasingUpdate', 'z'];

/** Pointer options that come from a tooltip: the axis' own ones win over them. */
function fromTooltipOptions(axis: any, tooltip: any, globalPointer: any, crossed: boolean, triggerTooltip: boolean) {
  const source = tooltip.getModel('axisPointer'), option: any = {};
  for (const field of COPIED) option[field] = clone(source.get(field));
  // Category axes snap by themselves.
  option.snap = axis.type !== 'category' && !!triggerTooltip;
  if (source.get('type') === 'cross') option.type = 'line';
  const label = option.label ||= {};
  label.show ??= false;
  if (crossed) {
    label.show = source.get(['label', 'show']) ?? true;
    if (!triggerTooltip) {
      const cross = option.lineStyle = clone(source.get('crossStyle'));
      if (cross) defaults(label, cross.textStyle);
    }
  }
  return axis.model.getModel('axisPointer', new Model(option, globalPointer, axis.model.ecModel));
}

export function collect(ecModel: any, api: any): PointerInfo {
  const out: PointerInfo = { axes: new Map(), systems: [] };
  const tooltip = ecModel.getComponent('tooltip'), pointer = ecModel.getComponent('axisPointer');
  const linkOptions = pointer.get('link', true) || [], links: Link[] = [];
  let involved = false;
  for (const system of api.getCoordinateSystems()) {
    if (!system.axisPointerEnabled) continue;
    const own = new Map<string, AxisInfo>();
    out.systems.push({ system, axes: own });
    const save = (axis: any, origin: 'axis' | 'tooltip' | 'cross', triggerTooltip?: boolean) => {
      let model = axis.model.getModel('axisPointer', pointer);
      const show = model.get('show');
      if (!show || (show === 'auto' && origin === 'axis' && !handleShown(model))) return;
      triggerTooltip ??= model.get('triggerTooltip');
      if (origin !== 'axis') model = fromTooltipOptions(axis, tooltipModel, pointer, origin === 'cross', triggerTooltip);
      const snap = model.get('snap'), key = keyOf(axis.model);
      const info: AxisInfo = {
        key, axis, system, model, triggerTooltip, snap, triggerEmphasis: model.get('triggerEmphasis'),
        involveSeries: triggerTooltip || snap || axis.type === 'category', useHandle: handleShown(model), series: [], dataCount: 0,
      };
      own.set(key, info);
      out.axes.set(key, info);
      involved = involved || info.involveSeries;
      const at = linkOptions.findIndex((link: any) => linked(link || {}, axis));
      if (at < 0) return;
      info.link = links[at] ||= { mapper: linkOptions[at].mapper, axes: new Map() };
      info.link.axes.set(key, info);
    };
    const tooltipModel = system.model.getModel('tooltip', tooltip);
    for (const axis of system.getAxes()) save(axis, 'axis');
    if (!system.getTooltipAxes || !tooltip || !tooltipModel.get('show')) continue;
    const byAxis = tooltipModel.get('trigger') === 'axis', cross = tooltipModel.get(['axisPointer', 'type']) === 'cross';
    const { baseAxes, otherAxes } = system.getTooltipAxes(tooltipModel.get(['axisPointer', 'axis']));
    if (byAxis || cross) for (const axis of baseAxes) save(axis, cross ? 'cross' : 'tooltip', byAxis);
    if (cross) for (const axis of otherAxes) save(axis, 'cross', false);
  }
  if (involved) {
    ecModel.eachSeries((series: any) => {
      const system = series.coordinateSystem, trigger = series.get(['tooltip', 'trigger'], true);
      if (!system?.model || trigger === 'none' || trigger === false || trigger === 'item'
        || series.get(['tooltip', 'show'], true) === false || series.get(['axisPointer', 'show'], true) === false) return;
      const { axes } = out.systems.find(item => item.system.model === system.model) || {};
      axes?.forEach(info => {
        if (system.getAxis(info.axis.dim) !== info.axis) return;
        info.series.push(series);
        info.dataCount += series.getData().count();
      });
    });
  }
  return out;
}
const matches = (asked: any, value: any) => asked === 'all' || asked === value || (isArray(asked) && asked.includes(value));
const linked = (link: any, { model, dim }: any): boolean =>
  matches(link[`${dim}AxisId`], model.id) || matches(link[`${dim}AxisIndex`], model.componentIndex) || matches(link[`${dim}AxisName`], model.name);

export const pointerInfo = (ecModel: any): PointerInfo => ecModel.getComponent('axisPointer')?.coordSysAxesInfo;

/** Keeps the value of a pointer on its axis, and pointers with a handle visible. */
export function settleValue({ model, axis, useHandle }: AxisInfo) {
  const { scale } = axis, { option } = model, [first, last] = scale.getExtent();
  let value = model.get('value');
  if (value != null) value = scale.parse(value);
  if (model.get('status') == null) option.status = useHandle ? 'show' : 'hide';
  if (value == null || value > last) value = last;
  if (value < first) value = first;
  option.value = value;
  if (useHandle) option.status = scale.isBlank() ? 'hide' : 'show';
}

/** What the label of a pointer and the heading of a tooltip say. */
export function valueLabel(value: any, axis: any, ecModel: any, items: any[], options: { precision?: any; formatter?: any } = {}): string {
  value = axis.scale.parse(value);
  const text = axis.scale.getLabel({ value }, { precision: options.precision }), { formatter } = options;
  if (isString(formatter)) return formatter.replace('{value}', () => text);
  if (!isFunction(formatter)) return text;
  const seriesData = toArray(items || []).map((item: any) => ecModel.getSeriesByIndex(item.seriesIndex)?.getDataParams(item.dataIndexInside)).filter(Boolean);
  return formatter({ value: axisRawValue(axis, { value }), axisDimension: axis.dim, axisIndex: axis.index, seriesData });
}
