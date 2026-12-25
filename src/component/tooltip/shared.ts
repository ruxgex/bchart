/** The tooltip stays inside the chart. */
export const confines = (model: any): boolean => model.get('confine') ?? model.get('renderMode') === 'richText';

export function paddingOf(model: any, renderMode: string): any {
  // Rich text has no line spacing around it, so it needs a little more room.
  return model.get('padding') ?? (renderMode === 'richText' ? [8, 10] : 10);
}
