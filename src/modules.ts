// `bchart/charts`, `bchart/components`, `bchart/features` and `bchart/renderers`.
// Everything is built in, so these installers have nothing to do; they are here for code written as
// `echarts.use([BarChart, GridComponent, CanvasRenderer])`.
const builtIn = () => {};

export {
  builtIn as LineChart, builtIn as BarChart, builtIn as PieChart, builtIn as ScatterChart, builtIn as RadarChart, builtIn as MapChart,
  builtIn as TreeChart, builtIn as TreemapChart, builtIn as GraphChart, builtIn as ChordChart, builtIn as GaugeChart, builtIn as FunnelChart,
  builtIn as ParallelChart, builtIn as SankeyChart, builtIn as BoxplotChart, builtIn as CandlestickChart, builtIn as EffectScatterChart,
  builtIn as LinesChart, builtIn as HeatmapChart, builtIn as PictorialBarChart, builtIn as ThemeRiverChart, builtIn as SunburstChart,
  builtIn as CustomChart,
  builtIn as GridSimpleComponent, builtIn as GridComponent, builtIn as PolarComponent, builtIn as RadarComponent, builtIn as GeoComponent,
  builtIn as SingleAxisComponent, builtIn as ParallelComponent, builtIn as CalendarComponent, builtIn as MatrixComponent,
  builtIn as GraphicComponent, builtIn as ToolboxComponent, builtIn as TooltipComponent, builtIn as AxisPointerComponent,
  builtIn as BrushComponent, builtIn as TitleComponent, builtIn as TimelineComponent, builtIn as MarkPointComponent,
  builtIn as MarkLineComponent, builtIn as MarkAreaComponent, builtIn as LegendComponent, builtIn as LegendScrollComponent,
  builtIn as LegendPlainComponent, builtIn as DataZoomComponent, builtIn as DataZoomInsideComponent, builtIn as DataZoomSliderComponent,
  builtIn as VisualMapComponent, builtIn as VisualMapContinuousComponent, builtIn as VisualMapPiecewiseComponent,
  builtIn as ThumbnailComponent, builtIn as AriaComponent, builtIn as TransformComponent, builtIn as DatasetComponent,
  builtIn as UniversalTransition, builtIn as LabelLayout, builtIn as AxisBreak, builtIn as LegacyGridContainLabel, builtIn as ScatterJitter,
  builtIn as SVGRenderer, builtIn as CanvasRenderer,
};
