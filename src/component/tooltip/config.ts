// Lets a part of a component, such as an axis label or a title, show a tooltip of its own.
import { hasOwn, isString } from '../../util/util.ts';
import { ecData } from '../../core/states.ts';

export function itemTooltip(el: any, model: any, name: string, option?: any, extra?: any) {
  const params: any = { componentType: model.mainType, name, $vars: ['name'], [`${model.mainType}Index`]: model.componentIndex };
  for (const key of Object.keys(extra || {})) {
    if (hasOwn(params, key)) continue;
    params[key] = extra[key];
    params.$vars.push(key);
  }
  const data = ecData(el);
  data.componentMainType = model.mainType;
  data.componentIndex = model.componentIndex;
  const own = isString(option) ? { formatter: option } : option;
  data.tooltipConfig = { name, option: { content: name, encodeHTMLContent: true, formatterParams: params, ...own } };
}
