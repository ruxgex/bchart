// Bchart: ECharts' API and options on a WebAssembly core written in Blood.
import './all.ts';
import * as axes from './coord/axis.ts';
import { registers } from './core/registry.ts';
import * as views from './core/view.ts';
import { SeriesData } from './data/series-data.ts';
import * as components from './model/component.ts';
import * as models from './model/model.ts';
import * as series from './model/series.ts';
import { callable } from './util/callable.ts';

declare const __VERSION__: string;
/** The version of ECharts whose API and options these are, since code written for ECharts checks it. */
export const version = '6.1.0';
export const bchartVersion = __VERSION__;
export const dependencies = { zrender: '6.1.0' };
export { dataTool } from './data-tool.ts';
export const { PRIORITY } = registers;

export { init, dispose, connect, disconnect, disconnect as disConnect, getInstanceByDom, getInstanceById } from './core/chart.ts';
export {
  use, registerTheme, registerPreprocessor, registerProcessor, registerPostInit, registerPostUpdate, registerUpdateLifecycle, registerAction,
  registerCoordinateSystem, getCoordinateSystemDimensions, registerLayout, registerVisual, registerLoading, registerMap, getMap,
  registerCustomSeries, setCanvasCreator,
} from './core/registry.ts';
export { registerTransform } from './data/transform.ts';
export { registerLocale } from './model/locale.ts';
export { throttle } from './util/util.ts';
export * from './api.ts';
export const List = callable(SeriesData);
export const Model = callable(models.Model);
export const ComponentModel = callable(components.ComponentModel);
export const SeriesModel = callable(series.SeriesModel);
export const ComponentView = callable(views.ComponentView);
export const ChartView = callable(views.ChartView);
export const Axis = callable(axes.Axis);
export { brushSingle as innerDrawElementOnCanvas } from './render/canvas.ts';
export { parseGeoJSON, parseGeoJSON as parseGeoJson } from './coord/geo/source.ts';
