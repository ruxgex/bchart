// The namespaces of the public API: `echarts.graphic`, `echarts.format` and so on.
import { env } from './util/env.ts';
import * as utils from './util/util.ts';
import { callable } from './util/callable.ts';
import * as color from './util/color.ts';
import * as numbers from './util/number.ts';
import * as formats from './util/format.ts';
import * as times from './util/time.ts';
import * as shapes from './render/shapes.ts';
import * as geom from './render/geom.ts';
import * as stage from './render/stage.ts';
import { Displayable, Element, Group, Path } from './render/element.ts';
import { DEFAULT_FONT, platform, setPlatformAPI, Text, TSpan } from './render/text.ts';
import { PathProxy } from './render/path.ts';
import { IncrementalDisplayable } from './render/incremental.ts';
import { getElementSSRData, registerSSRDataGetter } from './render/svg.ts';
import { createSymbol } from './render/symbol.ts';
import { getLayoutRect } from './util/layout.ts';
import { Model } from './model/model.ts';
import { ComponentModel, registerModel } from './model/component.ts';
import { SeriesModel, createSeriesData, isDimensionStacked, stackedDimension, stackInfo } from './model/series.ts';
import { ComponentView, ChartView } from './core/view.ts';
import { registerChartView, registerComponentView } from './core/registry.ts';
import { ecData, enableHover } from './core/states.ts';
import { initProps, updateProps } from './core/motion.ts';
import { textStyle } from './label/style.ts';
import { axisTypeOf, createScale as scaleOf } from './coord/axis.ts';
import { niceScale } from './coord/extent.ts';
import { createDimensions } from './data/dimensions.ts';

const { matrix, vector, BoundingRect } = geom;
const zrUtil = { ...utils, createCanvas: () => platform.createCanvas() };
export { matrix, vector, zrUtil, color, setPlatformAPI };

export const util = {
  map: zrUtil.map, each: zrUtil.each, indexOf: zrUtil.indexOf, inherits: zrUtil.inherits, reduce: zrUtil.reduce, filter: zrUtil.filter,
  bind: zrUtil.bind, curry: zrUtil.curry, isArray: zrUtil.isArray, isString: zrUtil.isString, isObject: zrUtil.isObject,
  isFunction: zrUtil.isFunction, extend: zrUtil.extend, defaults: zrUtil.defaults, clone: zrUtil.clone, merge: zrUtil.merge,
};

export const number = {
  linearMap: numbers.linearMap, round: (x: any, precision?: number, asString?: any) => numbers.round(x, precision == null ? 10 : precision, asString),
  asc: numbers.asc, getPrecision: numbers.getPrecision, getPrecisionSafe: numbers.getPrecisionSafe, getPixelPrecision: numbers.getPixelPrecision,
  getPercentWithPrecision: numbers.getPercentWithPrecision, parsePercent: numbers.parsePercent, MAX_SAFE_INTEGER: numbers.MAX_SAFE_INTEGER,
  remRadian: numbers.remRadian, isRadianAroundZero: numbers.isRadianAroundZero, parseDate: numbers.parseDate, quantity: numbers.quantity,
  quantityExponent: numbers.quantityExponent, nice: numbers.nice, quantile: numbers.quantile, reformIntervals: numbers.reformIntervals,
  isNumeric: numbers.isNumeric, numericToNumber: numbers.numericToNumber,
};

export const time = { parse: numbers.parseDate, format: times.format, roundTime: times.roundTime };

function getTextRect(text: any, font?: string, align?: string, verticalAlign?: string, padding?: any, rich?: any, truncate?: boolean, lineHeight?: number) {
  return new Text({ style: { text, font, align, verticalAlign, padding, rich, overflow: truncate ? 'truncate' : null, lineHeight } }).getBoundingRect();
}
export const format = {
  addCommas: formats.addCommas, toCamelCase: formats.toCamelCase, normalizeCssArray: zrUtil.normalizeCssArray, encodeHTML: zrUtil.encodeHTML,
  formatTpl: formats.formatTpl, getTooltipMarker: formats.getTooltipMarker, formatTime: formats.formatTime, capitalFirst: formats.capitalFirst,
  truncateText: formats.truncateText, getTextRect,
};

const clipPointsByRect = (points: number[][], rect: any) => points.map(([x, y]) => [
  Math.min(Math.max(x, rect.x), rect.x + rect.width), Math.min(Math.max(y, rect.y), rect.y + rect.height),
]);
function clipRectByRect(target: any, rect: any) {
  const x = Math.max(target.x, rect.x), x2 = Math.min(target.x + target.width, rect.x + rect.width);
  const y = Math.max(target.y, rect.y), y2 = Math.min(target.y + target.height, rect.y + rect.height);
  return x2 >= x && y2 >= y ? { x, y, width: x2 - x, height: y2 - y } : undefined;
}

const open = <T extends Record<string, any>>(all: T): T => { for (const name in all) all[name] = callable(all[name]); return all; };
const classes = open({
  Group, Image: shapes.ZImage, Text, Circle: shapes.Circle, Ellipse: shapes.Ellipse, Sector: shapes.Sector, Ring: shapes.Ring,
  Polygon: shapes.Polygon, Polyline: shapes.Polyline, Rect: shapes.Rect, Line: shapes.Line, BezierCurve: shapes.BezierCurve, Arc: shapes.Arc,
  IncrementalDisplayable, CompoundPath: shapes.CompoundPath, LinearGradient: shapes.LinearGradient, RadialGradient: shapes.RadialGradient, BoundingRect,
});
export const graphic = {
  ...classes, extendShape: shapes.extendShape, extendPath: shapes.extendPath, makePath: shapes.makePath, makeImage: shapes.makeImage,
  mergePath: shapes.mergePath, resizePath: shapes.resizePath, createIcon: shapes.createIcon, registerShape: shapes.registerShape,
  getShapeClass: shapes.getShapeClass, updateProps, initProps, getTransform: geom.transformTo, clipPointsByRect, clipRectByRect,
};

export const zrender = {
  ...classes,
  ...open({
    Element, Displayable, Path, TSpan, Droplet: shapes.Droplet, Heart: shapes.Heart, Isogon: shapes.Isogon, Rose: shapes.Rose,
    Star: shapes.Star, Trochoid: shapes.Trochoid, Pattern: shapes.Pattern, Point: geom.Point, OrientedBoundingRect: geom.OrientedBoundingRect,
  }),
  init: stage.init, dispose: stage.dispose, disposeAll: stage.disposeAll, getInstance: stage.getInstance, registerPainter: stage.registerPainter, setPlatformAPI, getElementSSRData, registerSSRDataGetter,
  matrix, vector, color, util: zrUtil, path: { createFromString: shapes.pathFromString, extendFromString: shapes.extendPath, mergePath: shapes.mergePath },
  PathProxy, DEFAULT_FONT, version: '6.1.0',
};

export const helper = {
  createList: (series: any) => createSeriesData(null, series),
  getLayoutRect,
  createDimensions,
  dataStack: { isDimensionStacked, enableDataStack: (series: any, dimensions: any, opt?: any) => stackInfo(series, dimensions.schema?.dimensions || dimensions.dimensions || dimensions, opt) || {}, getStackedDimension: stackedDimension },
  createSymbol,
  createScale(extent: number[], option: any) {
    const model = option instanceof Model ? option : new Model(option);
    const scale = scaleOf(model, axisTypeOf(model));
    niceScale(scale, model, extent[1] < extent[0] ? extent.slice().reverse() : extent);
    return scale;
  },
  mixinAxisModelCommonMethods(Class: any) {
    zrUtil.mixin(Class, { needIncludeZero(this: any) { return !this.option.scale; }, getCoordSysModel() {} });
  },
  getECData: ecData,
  enableHoverEmphasis: enableHover,
  createTextStyle: (model: any, options: any = {}) => textStyle(model, {}, null, !!options.state && options.state !== 'normal'),
};

export const extendComponentModel = (proto: any) => registerModel((ComponentModel as any).extend(proto));
export const extendSeriesModel = (proto: any) => registerModel((SeriesModel as any).extend(proto));
export const extendComponentView = (proto: any) => registerComponentView(ComponentView.extend(proto));
export const extendChartView = (proto: any) => registerChartView(ChartView.extend(proto));

export { env };
