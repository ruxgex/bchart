// The gallery page.
import { tabs } from './common.ts';
import { EXAMPLES, runner } from './gallery.ts';

const code = document.getElementById('code') as HTMLTextAreaElement, list = document.getElementById('examples')!;
const error = document.getElementById('error')!, run = runner(document.getElementById('chart')!);
const apply = () => error.textContent = run(code.value);

for (const name of Object.keys(EXAMPLES)) {
  const button = list.appendChild(document.createElement('button'));
  button.textContent = button.dataset.value = name;
  button.setAttribute('aria-pressed', 'false');
}
tabs(list, name => { code.value = EXAMPLES[name]; apply(); });
document.getElementById('apply')!.addEventListener('click', apply);
document.fonts.ready.then(() => (list.firstElementChild as HTMLButtonElement).click());
