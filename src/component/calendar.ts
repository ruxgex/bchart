// Draws the days of a calendar, the lines between months, and the names of days, months and years.
import { isFunction, isString } from '../util/util.ts';
import { parsePercent } from '../util/number.ts';
import { formatTplSimple } from '../util/format.ts';
import { findLocale } from '../model/locale.ts';
import { registerComponentView } from '../core/registry.ts';
import { ComponentView } from '../core/view.ts';
import { textStyle } from '../label/style.ts';
import { Polyline, Rect } from '../render/shapes.ts';
import { Text } from '../render/text.ts';
import type { Calendar, DateInfo } from '../coord/calendar.ts';

const format = (formatter: any, params: any): string =>
  isString(formatter) && formatter ? formatTplSimple(formatter, params) : isFunction(formatter) ? formatter(params) : params.nameMap;

class CalendarView extends ComponentView {
  static type = 'calendar';
  render(model: any, ecModel: any) {
    const calendar: Calendar = model.coordinateSystem, range = calendar.getRangeInfo(), { horizontal } = calendar, along = horizontal ? 0 : 1, out: any[] = [];
    const cell = model.getModel('itemStyle').getItemStyle(), [width, height] = [calendar.getCellWidth(), calendar.getCellHeight()];
    for (let time = range.start.time; time <= range.end.time; time = calendar.getNextNDay(time, 1).time) {
      const [x, y] = calendar.dataToCalendarLayout(time, false).tl;
      out.push(new Rect({ shape: { x, y, width, height }, cursor: 'default', style: cell }));
    }

    // Every month begins with a stepped line; the points at its ends also place the labels.
    const months: { first: DateInfo; corner: number[]; top: number[]; bottom: number[] }[] = [], style = model.getModel(['splitLine', 'lineStyle']).getLineStyle();
    const line = (points: number[][]) => { if (model.get(['splitLine', 'show'])) out.push(new Polyline({ z2: 20, shape: { points }, style })); };
    const begin = (date: any) => {
      const first = calendar.getDateInfo(date), points: number[][] = [];
      for (let i = 0; i < 7; i++) {
        const day = calendar.getNextNDay(first.time, i), corners = calendar.dataToCalendarLayout(day.time, false);
        points[day.day * 2] = corners.tl;
        points[day.day * 2 + 1] = horizontal ? corners.bl : corners.tr;
      }
      months.push({ first, corner: calendar.dataToCalendarLayout(first.time, false).tl, top: points[0], bottom: points[13] });
      line(points);
    };
    for (let day = range.start; day.time <= range.end.time;) {
      begin(day.formatedDate);
      const date = months.length === 1 ? calendar.getDateInfo(`${range.start.y}-${range.start.m}`).date : day.date;
      date.setMonth(date.getMonth() + 1);
      day = calendar.getDateInfo(date);
    }
    begin(calendar.getNextNDay(range.end.time, 1).formatedDate);
    const first = months[0], last = months[months.length - 1];
    for (const side of ['top', 'bottom'] as const) {
      const ends = [first[side].slice(), last[side].slice()];
      ends[0][along] -= style.lineWidth / 2;
      ends[1][along] += style.lineWidth / 2;
      line(ends);
    }

    const text = (label: any, content: string, place: any, props?: any) =>
      out.push(new Text({ z2: 30, silent: label.get('silent'), style: { ...textStyle(label, {}, { text: content }), ...place }, ...props }));
    /** `nameMap` can be a list of names or a language; otherwise names are those of the chart's language. */
    const names = (label: any, read: (locale: any) => string[]): string[] => {
      const own = label.get('nameMap');
      return own && !isString(own) ? own : read((own && findLocale(own)) || ecModel.getLocaleModel()) || [];
    };

    const year = model.getModel('yearLabel');
    if (year.get('show')) {
      const margin = year.get('margin'), position = year.get('position') || (horizontal ? 'left' : 'top'), ends = [last.top, first.bottom];
      const x = (ends[0][0] + ends[1][0]) / 2, y = (ends[0][1] + ends[1][1]) / 2, { y: from } = range.start, { y: to } = range.end;
      const places: any = {
        top: { x, y: ends[along][1] - margin }, bottom: { x, y: ends[1 - along][1] + margin },
        left: { x: ends[1 - along][0] - margin, y }, right: { x: ends[along][0] + margin, y },
      };
      text(year, format(year.get('formatter'), { start: from, end: to, nameMap: +to > +from ? `${from}-${to}` : from }), {
        align: 'center', verticalAlign: position === 'bottom' || position === 'right' ? 'top' : 'bottom',
      }, { ...places[position], rotation: position === 'left' || position === 'right' ? Math.PI / 2 : 0 });
    }

    const month = model.getModel('monthLabel');
    if (month.get('show')) {
      const start = month.get('position') === 'start', centered = month.get('align') === 'center', margin = month.get('margin') * (start ? -1 : 1);
      const list = names(month, locale => locale.get(['time', 'monthAbbr']));
      for (let i = 0; i < months.length - 1; i++) {
        const { first: day, corner } = months[i], point = months[i][start ? 'top' : 'bottom'].slice();
        if (centered) point[along] = (corner[along] + months[i + 1].top[along]) / 2;
        point[1 - along] += margin;
        text(month, format(month.get('formatter'), { yyyy: day.y, yy: day.y.slice(2), MM: day.m, M: +day.m, nameMap: list[+day.m - 1] }), {
          x: point[0], y: point[1],
          align: horizontal ? centered ? 'center' : 'left' : start ? 'right' : 'left',
          verticalAlign: horizontal ? start ? 'bottom' : 'top' : centered ? 'middle' : 'top',
        });
      }
    }

    const week = model.getModel('dayLabel');
    if (week.get('show')) {
      const start = week.get('position') === 'start', sign = start ? 1 : -1, margin = parsePercent(week.get('margin'), Math.min(width, height)) * -sign;
      const list = names(week, locale => locale.get(['time', 'dayOfWeekShort']) || locale.get(['time', 'dayOfWeekAbbr']).map((name: string) => name[0]));
      const from = start ? calendar.getNextNDay(range.start.time, -7 - range.fweek).time : calendar.getNextNDay(range.end.time, 7 - range.lweek).time;
      for (let i = 0; i < 7; i++) {
        const [x, y] = calendar.dataToCalendarLayout(calendar.getNextNDay(from, i).time, false).center;
        text(week, list[Math.abs((i + calendar.getFirstDayOfWeek()) % 7)], horizontal
          ? { x: x + margin + sign * width / 2, y, align: start ? 'right' : 'left', verticalAlign: 'middle' }
          : { x, y: y + margin + sign * height / 2, align: 'center', verticalAlign: start ? 'bottom' : 'top' });
      }
    }
    this.paint(out, null);
  }
}
registerComponentView(CalendarView);
