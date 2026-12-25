// Matching of new component options with existing components, and lookups by index, id or name.

import { assert, createHashMap, isArray, isNumber, isObject, isString, toArray, type Dict } from '../util/util.ts';

const UNNAMED_PREFIX = 'series\0';
const INTERNAL_ID_PREFIX = '\0_ec_\0';

export function idName(value: any, fallback: string = null): string {
  return value == null ? fallback : isString(value) ? value : isNumber(value) ? `${value}` : fallback;
}
export const isNameSpecified = (model: any): boolean => !!(model.name && model.name.indexOf(UNNAMED_PREFIX));
export const isInternalId = (option: any): boolean => !!option && option.id != null && idName(option.id, '').startsWith(INTERNAL_ID_PREFIX);
export const internalId = (suffix: string) => INTERNAL_ID_PREFIX + suffix;

export interface Mapping { existing: any; newOption: any; brandNew: boolean; keyInfo: { name: string; id: string; mainType: string; subType: string } }
type Mode = 'normalMerge' | 'replaceMerge' | 'replaceAll';

/** Pairs options with components by id, then name, then position. */
export function mapToExisting(existing: any[], newOptions: any[], mode: Mode): Mapping[] {
  existing = existing || [];
  const options: any[] = (newOptions || []).map(option => isObject(option) ? option : null);
  const result: Mapping[] = [];
  const add = (item: Partial<Mapping>) => { result.push({ existing: null, newOption: null, brandNew: null, keyInfo: null, ...item }); };

  if (mode === 'replaceAll') {
    options.forEach(option => add({ newOption: option, brandNew: true }));
  } else {
    const byId = createHashMap<number>();
    existing.forEach((component, index) => {
      if (component?.id != null) byId.set(component.id, index);
      add({ existing: mode === 'replaceMerge' || isInternalId(component) ? null : component });
    });
    options.forEach((option, index) => {
      if (!option || option.id == null) return;
      const at = byId.get(idName(option.id, ''));
      if (at == null) return;
      assert(!result[at].newOption, `Duplicated option on id "${option.id}".`);
      result[at].newOption = option;
      result[at].existing = existing[at];
      options[index] = null;
    });
    if (mode === 'normalMerge') {
      options.forEach((option, index) => {
        if (!option || option.name == null || isInternalId(option)) return;
        const name = idName(option.name);
        const slot = result.find(item => !item.newOption && item.existing && (item.existing.id == null || option.id == null)
          && !isInternalId(item.existing) && name != null && idName(item.existing.name) === name);
        if (slot) {
          slot.newOption = option;
          options[index] = null;
        }
      });
    }
    const brandNew = mode === 'replaceMerge';
    options.forEach(option => {
      if (!option) return;
      const slot = result.find(item => !(item.newOption || isInternalId(item.existing)
        || (item.existing && option.id != null && idName(option.id) !== idName(item.existing.id))));
      if (slot) {
        slot.newOption = option;
        slot.brandNew = brandNew;
      } else add({ newOption: option, brandNew });
    });
  }
  assignIds(result);
  return result;
}

function assignIds(result: Mapping[]) {
  const ids = createHashMap<Mapping>();
  for (const item of result) if (item.existing) ids.set(item.existing.id, item);
  for (const item of result) {
    const id = item.newOption?.id;
    if (id != null) {
      assert(!ids.get(id) || ids.get(id) === item, `id duplicates: ${id}`);
      ids.set(id, item);
    }
    item.keyInfo = item.keyInfo || {} as any;
  }
  result.forEach((item, index) => {
    const { existing, newOption: option, keyInfo } = item;
    if (!option) return;
    keyInfo.name = option.name != null ? idName(option.name, '') : existing ? existing.name : UNNAMED_PREFIX + index;
    if (existing) keyInfo.id = idName(existing.id, '');
    else if (option.id != null) keyInfo.id = idName(option.id, '');
    else {
      let n = 0;
      do keyInfo.id = `\0${keyInfo.name}\0${n++}`; while (ids.get(keyInfo.id));
    }
    ids.set(keyInfo.id, item);
  });
}

export interface ReferOptions { useDefault?: boolean; enableAll?: boolean; enableNone?: boolean }
export const SINGLE: ReferOptions = { useDefault: true, enableAll: false, enableNone: false };
export const MULTIPLE: ReferOptions = { useDefault: false, enableAll: true, enableNone: true };

export function queryReferring(ecModel: any, mainType: string, query: { index?: any; id?: any; name?: any }, options: ReferOptions = SINGLE): { models: any[]; specified: boolean } {
  let { index, id, name } = query;
  const specified = index != null || id != null || name != null;
  if (!specified) {
    const first = options.useDefault && ecModel.getComponent(mainType);
    return { models: first ? [first] : [], specified };
  }
  if (index === 'none' || index === false) {
    if (options.enableNone) return { models: [], specified };
    index = -1;
  }
  if (index === 'all') {
    if (options.enableAll) index = id = name = null;
    else index = -1;
  }
  return { models: ecModel.queryComponents({ mainType, index, id, name }), specified };
}

/** Splits `{ xAxisIndex: 0, gridId: 'a', dataIndex: 3 }` into queries per component type. */
export function splitFinder(finder: any, include?: string[]): { queries: Map<string, any>; others: Dict; specified: boolean } {
  if (isString(finder)) finder = { [`${finder}Index`]: 0 };
  const queries = new Map<string, any>();
  const others: Dict = {};
  let specified = false;
  for (const key in finder) {
    if (key === 'dataIndex' || key === 'dataIndexInside') {
      others[key] = finder[key];
      continue;
    }
    const match = /^(\w+)(Index|Id|Name)$/.exec(key);
    if (!match || (include && !include.includes(match[1]))) continue;
    specified = true;
    const query = queries.get(match[1]) || {};
    query[match[2].toLowerCase()] = finder[key];
    queries.set(match[1], query);
  }
  return { queries, others, specified };
}
export function parseFinder(ecModel: any, finder: any, options: { defaultMainType?: string; includeMainTypes?: string[]; enableAll?: boolean; enableNone?: boolean } = {}): any {
  const { queries, others, specified } = splitFinder(finder, options.includeMainTypes);
  const result: any = others;
  if (!specified && options.defaultMainType) queries.set(options.defaultMainType, {});
  queries.forEach((query, mainType) => {
    const { models } = queryReferring(ecModel, mainType, query, {
      useDefault: options.defaultMainType === mainType, enableAll: options.enableAll ?? true, enableNone: options.enableNone ?? true,
    });
    result[`${mainType}Models`] = models;
    result[`${mainType}Model`] = models[0];
  });
  return result;
}

/** Resolves `dataIndex`, `dataIndexInside` or `name` of an action to visible row numbers. */
export function queryDataIndex(data: any, payload: any): number | number[] {
  if (payload.dataIndexInside != null) return payload.dataIndexInside;
  const each = (value: any, find: (v: any) => number) => isArray(value) ? value.map(find) : find(value);
  if (payload.dataIndex != null) return each(payload.dataIndex, raw => data.indexOfRawIndex(raw));
  if (payload.name != null) return each(payload.name, name => data.indexOfName(name));
}

/** A `findComponents` condition from `{mainType}Index/Id/Name` fields of an action. */
export function conditionFromPayload(payload: any, mainType: string, subType?: string): any {
  const query = { [`${mainType}Id`]: payload[`${mainType}Id`], [`${mainType}Index`]: payload[`${mainType}Index`], [`${mainType}Name`]: payload[`${mainType}Name`] };
  return subType ? { mainType, query, subType } : { mainType, query };
}

export { toArray };
