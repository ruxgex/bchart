// The calendar coordinate system: one cell per day, in rows or columns of seven.
import { isArray, logError } from '../util/util.ts';
import { parseDate } from '../util/number.ts';
import { getLayoutParams, getLayoutRect, mergeLayoutParam, sizeCalculable, type LayoutRect } from '../util/layout.ts';
import { ComponentModel, registerModel } from '../model/component.ts';
import { registerCoordinateSystem } from '../core/registry.ts';
import { attach } from './attach.ts';

const DAY = 86400000;
/** Days since 1970 by the calendar, whatever the clocks were set to. */
const dayOf = (date: Date): number => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY;

export interface DateInfo {
  y: string; m: string; d: string;
  /** Position in the week, counted from the day weeks start with. */
  day: number;
  time: number; formatedDate: string; date: Date;
}
export interface RangeInfo {
  range: [string, string]; start: DateInfo; end: DateInfo; allDay: number; weeks: number; nthWeek: number; fweek: number; lweek: number;
}

export class Calendar {
  type = 'calendar';
  static dimensions = ['time', 'value'];
  static getDimensionsInfo = () => [{ name: 'time', type: 'time' }, 'value'];
  dimensions = Calendar.dimensions;
  getDimensionsInfo = Calendar.getDimensionsInfo;
  private rect: LayoutRect;
  private cell: number[];
  private firstDay: number;
  private range: RangeInfo;
  private border: number;

  constructor(public model: any, api: any) {
    this.firstDay = +model.get(['dayLabel', 'firstDay']);
    this.border = model.getModel('itemStyle').getItemStyle().lineWidth || 0;
    this.range = this.spanOf(this.wantedRange());
    const { weeks } = this.range, count = this.horizontal ? [weeks || 1, 7] : [7, weeks || 1], size = model.get('cellSize'), position = model.getBoxLayoutParams();
    const fixed = (k: number) => size[k] != null && size[k] !== 'auto', names = ['width', 'height'] as const;
    names.forEach((name, k) => { if (fixed(k)) position[name] = size[k] * count[k]; });
    this.rect = getLayoutRect(position, { width: api.getWidth(), height: api.getHeight() });
    this.cell = names.map((name, k) => fixed(k) ? size[k] : this.rect[name] / count[k]);
  }
  get horizontal() { return this.getOrient() === 'horizontal'; }
  getModel() { return this.model; }
  getRect() { return this.rect; }
  getOrient(): string { return this.model.get('orient'); }
  getRangeInfo() { return this.range; }
  getCellWidth() { return this.cell[0]; }
  getCellHeight() { return this.cell[1]; }
  getFirstDayOfWeek() { return this.firstDay; }

  // ---- dates
  getDateInfo(value: any): DateInfo {
    const date = parseDate(value), two = (n: number) => n < 10 ? `0${n}` : `${n}`, y = `${date.getFullYear()}`, m = two(date.getMonth() + 1), d = two(date.getDate());
    return { y, m, d, day: this.weekday(date), time: date.getTime(), formatedDate: `${y}-${m}-${d}`, date };
  }
  private weekday(date: Date): number { return Math.abs((date.getDay() + 7 - this.firstDay) % 7); }
  /** `n` days later. */
  getNextNDay(value: any, n: number): DateInfo {
    const info = this.getDateInfo(value);
    if (!n) return info;
    const date = new Date(info.time);
    date.setDate(date.getDate() + n);
    return this.getDateInfo(date);
  }
  private wantedRange(): any[] {
    let range = this.model.get('range');
    if (isArray(range) && range.length === 1) range = range[0];
    let ends: any[];
    if (isArray(range)) ends = range;
    else {
      const text = `${range}`;
      if (/^\d{4}$/.test(text)) ends = [`${text}-01-01`, `${text}-12-31`];
      else if (/^\d{4}[/|-]\d{1,2}$/.test(text)) {
        const start = this.getDateInfo(text), next = start.date;
        next.setMonth(next.getMonth() + 1);
        ends = [start.formatedDate, this.getNextNDay(next, -1).formatedDate];
      } else if (/^\d{4}[/|-]\d{1,2}[/|-]\d{1,2}$/.test(text)) ends = [text, text];
      else {
        logError('Invalid date range.');
        return range;
      }
    }
    return this.getDateInfo(ends[0]).time > this.getDateInfo(ends[1]).time ? ends.slice().reverse() : ends;
  }
  /** What lies between two dates. */
  private spanOf(ends: any[]): RangeInfo {
    const given = [this.getDateInfo(ends[0]), this.getDateInfo(ends[1])], reversed = given[0].time > given[1].time, [first, last] = reversed ? [given[1], given[0]] : given;
    let days = Math.floor(last.time / DAY) - Math.floor(first.time / DAY) + 1;
    // Changes of daylight saving time can put the count off by one.
    const date = new Date(first.time), target = last.date.getDate();
    date.setDate(date.getDate() + days - 1);
    if (date.getDate() !== target) {
      const sign = date.getTime() - last.time > 0 ? 1 : -1;
      while (date.getDate() !== target && (date.getTime() - last.time) * sign > 0) {
        days -= sign;
        date.setDate(date.getDate() - sign);
      }
    }
    const weeks = Math.floor((days + first.day + 6) / 7);
    return {
      range: [given[0].formatedDate, given[1].formatedDate], start: given[0], end: given[1], allDay: days, weeks,
      nthWeek: reversed ? 1 - weeks : weeks - 1, fweek: given[0].day, lweek: given[1].day,
    };
  }

  // ---- places
  /** The middle of a day's cell; NaN outside of the range unless `clamp` is false. */
  dataToPoint(value: any, clamp: any = true, out: number[] = []): number[] {
    const date = parseDate(isArray(value) ? value[0] : value), time = date.getTime(), { rect, cell, range: { start, end } } = this;
    if (clamp !== false && !(time >= start.time && time < end.time + DAY)) {
      out[0] = out[1] = NaN;
      return out;
    }
    const day = this.weekday(date), week = Math.floor((dayOf(date) - dayOf(start.date) + start.day) / 7), across = this.horizontal;
    out[0] = rect.x + ((across ? week : day) + 0.5) * cell[0];
    out[1] = rect.y + ((across ? day : week) + 0.5) * cell[1];
    return out;
  }
  dataToLayout(value: any, clamp?: any, out: any = {}) {
    const [x, y] = this.dataToPoint(value, clamp), [width, height] = this.cell, inset = this.border / 2;
    out.rect = { x: x - width / 2, y: y - height / 2, width, height };
    // Not below zero, so that a thick border does not turn a small cell inside out.
    const w = Math.max(0, width - inset * 2), h = Math.max(0, height - inset * 2);
    out.contentRect = { x: x - w / 2, y: y - h / 2, width: w, height: h };
    return out;
  }
  dataToCalendarLayout(value: any, clamp?: any) {
    const center = this.dataToPoint(value, clamp), [x, y] = center, w = this.cell[0] / 2, h = this.cell[1] / 2;
    return { center, tl: [x - w, y - h], tr: [x + w, y - h], br: [x + w, y + h], bl: [x - w, y + h] };
  }
  pointToDate(point: number[]): DateInfo {
    const column = Math.floor((point[0] - this.rect.x) / this.cell[0]), row = Math.floor((point[1] - this.rect.y) / this.cell[1]);
    const [week, day] = this.horizontal ? [column, row] : [row, column], { weeks, fweek, lweek, start } = this.range;
    if (week + 1 > weeks || (week + 1 === 0 && day < fweek) || (week + 1 === weeks && day > lweek)) return null;
    const date = new Date(start.time);
    date.setDate(+start.d + week * 7 - fweek + day);
    return this.getDateInfo(date);
  }
  pointToData(point: number[]): number { const date = this.pointToDate(point); return date && date.time; }
  containPoint(point: number[]) { return this.rect.contain(point[0], point[1]); }

  private meant({ calendarModel, seriesModel }: any) { return (calendarModel?.coordinateSystem || seriesModel?.coordinateSystem) === this; }
  convertToPixel(_ecModel: any, finder: any, value: any) { return this.meant(finder) ? this.dataToPoint(value) : null; }
  convertToLayout(_ecModel: any, finder: any, value: any) { return this.meant(finder) ? this.dataToLayout(value) : null; }
  convertFromPixel(_ecModel: any, finder: any, pixel: number[]) { return this.meant(finder) ? this.pointToData(pixel) : null; }

  /** What custom series get to know. */
  prepareCustom() {
    const { rect: { x, y, width, height }, cell: [cellWidth, cellHeight], range: { start, end, weeks, allDay } } = this;
    return {
      coordSys: { type: 'calendar', x, y, width, height, cellWidth, cellHeight, rangeInfo: { start, end, weeks, dayCount: allDay } },
      api: { coord: (data: any, clamp?: any) => this.dataToPoint(data, clamp), layout: (data: any, clamp?: any) => this.dataToLayout(data, clamp) },
    };
  }
  static create(ecModel: any, api: any): Calendar[] {
    const calendars: Calendar[] = [];
    ecModel.eachComponent('calendar', (model: any) => calendars.push(model.coordinateSystem = new Calendar(model, api)));
    ecModel.eachComponent((_type: string, model: any) => { attach(model, 'calendar'); });
    return calendars;
  }
}

class CalendarModel extends ComponentModel {
  static type = 'calendar';
  static layoutMode = 'box';
  init(option: any, parent: any, ecModel: any) {
    const position = getLayoutParams(option);
    super.init(option, parent, ecModel);
    this.settleSize(position);
  }
  mergeOption(option: any, ecModel?: any) {
    super.mergeOption(option, ecModel);
    this.settleSize(option);
  }
  getCellSize() { return this.get('cellSize'); }
  /** A width or height given for the whole calendar wins over the size of its cells. */
  private settleSize(position: any) {
    const { option } = this as any, size = isArray(option.cellSize) ? option.cellSize : [option.cellSize, option.cellSize];
    option.cellSize = [size[0], size.length === 1 ? size[0] : size[1]].map((value, k) => sizeCalculable(position, k) ? 'auto' : value);
    mergeLayoutParam(option, position, { type: 'box', ignoreSize: option.cellSize.map((value: any) => value != null && value !== 'auto') });
  }
}
registerModel(CalendarModel);
registerCoordinateSystem('calendar', Calendar, true);
