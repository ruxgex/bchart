// What all pages share: the chart theme, highlighting, tabs, copying and entrances.
export const theme = {
  color: ['#ff4258', '#f4f2f0', '#8a8a8a', '#9a1226', '#ff9aa6'],
  backgroundColor: 'transparent',
  textStyle: { fontFamily: 'OpenMono, monospace', color: '#a2a2a2' },
  categoryAxis: axis(), valueAxis: axis(),
  legend: { textStyle: { color: '#a2a2a2' } },
  visualMap: { color: ['#ff4258', '#43101a'], textStyle: { color: '#a2a2a2' } },
  candlestick: { itemStyle: { color: '#ff4258', borderColor: '#ff4258', color0: '#8a8a8a', borderColor0: '#8a8a8a' } },
  dataZoom: { borderColor: 'transparent', backgroundColor: '#141212', fillerColor: 'rgba(255,66,88,0.18)', handleStyle: { color: '#ff4258', borderColor: '#ff4258' }, moveHandleStyle: { color: '#5c2a31' }, dataBackground: { lineStyle: { color: '#8a8a8a' }, areaStyle: { color: '#2c2929' } }, selectedDataBackground: { lineStyle: { color: '#ff4258' }, areaStyle: { color: '#43101a' } }, textStyle: { color: '#a2a2a2' } },
  gauge: { axisLine: { lineStyle: { color: [[1, '#2c2929']] } }, detail: { color: '#f4f2f0' }, title: { color: '#a2a2a2' } },
};
function axis() {
  return { axisLine: { lineStyle: { color: '#555' } }, axisTick: { lineStyle: { color: '#555' } }, axisLabel: { color: '#a2a2a2' }, splitLine: { lineStyle: { color: '#201e1e' } } };
}

const TOKENS = /((?<![:\w])\/\/[^\n]*)|('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")|\b(import|from|const|let|new|for|if|return|await|async|as|git|cd|npm)\b|\b(\d[\d_.e]*)\b/g;

export function highlight(element: Element) {
  const text = element.textContent!, out = document.createDocumentFragment();
  let at = 0;
  for (const match of Array.from(text.matchAll(TOKENS))) {
    const span = document.createElement('span');
    span.className = match[1] ? 'c' : match[2] ? 's' : match[3] ? 'k' : 'n';
    span.textContent = match[0];
    out.append(text.slice(at, match.index), span);
    at = match.index! + match[0].length;
  }
  out.append(text.slice(at));
  element.replaceChildren(out);
}

/** Buttons of which one is pressed. */
export function tabs(list: Element, pick: (value: string) => void) {
  const buttons = Array.from(list.querySelectorAll('button'));
  for (const button of buttons) button.addEventListener('click', () => {
    for (const other of buttons) other.setAttribute('aria-pressed', String(other === button));
    pick(button.dataset.value!);
  });
}

for (const block of Array.from(document.querySelectorAll('pre.highlight'))) highlight(block);
for (const button of Array.from(document.querySelectorAll<HTMLButtonElement>('.copy'))) button.addEventListener('click', async () => {
  await navigator.clipboard.writeText(document.getElementById(button.dataset.copy!)!.textContent!);
  button.textContent = 'copied';
  setTimeout(() => button.textContent = 'copy', 1500);
});
