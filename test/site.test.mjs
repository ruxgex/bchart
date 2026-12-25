// The website: built, served like GitHub Pages serves it (under a sub-path) and used in Chrome.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { findChrome } from '../compat/lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), out = join(root, 'site-dist');
const pages = ['index.html', 'docs.html', 'examples.html'];
let chrome = null;
try { chrome = findChrome(); } catch { /* skipped */ }

describe('site', { skip: !chrome && 'no Chrome' || !existsSync(join(root, 'dist/bchart.min.js')) && 'run `npm run build` first', timeout: 120000 }, () => {
  let browser, server, origin;
  before(async () => {
    execFileSync(process.execPath, [join(root, 'scripts/site.mjs')], { stdio: 'inherit' });
    server = createServer((request, response) => {
      const path = new URL(request.url, 'http://x').pathname.replace(/^\/bchart\/?/, '') || 'index.html', file = join(out, path);
      const found = request.url.startsWith('/bchart') && existsSync(file);
      response.writeHead(found ? 200 : 404, { 'content-type': { '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.html': 'text/html' }[extname(file)] || 'text/plain' });
      response.end(found ? readFileSync(file) : '');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${server.address().port}/bchart/`;
    browser = await puppeteer.launch({ executablePath: chrome, headless: true });
  });
  after(async () => { await browser?.close(); server?.close(); });

  async function open(name) {
    const page = await browser.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('response', response => { if (response.status() >= 400 && !response.url().endsWith('favicon.ico')) errors.push(response.url()); });
    await page.goto(origin + name, { waitUntil: 'load' });
    return { page, errors };
  }

  test('pages load, links resolve, no placeholders are left', async () => {
    for (const name of pages) {
      const { page, errors } = await open(name);
      assert.deepEqual(errors, [], name);
      assert.ok(!(await page.content()).includes('{{'), name);
      const broken = await page.$$eval('a[href]', async links => {
        const out = [];
        for (const link of links.filter(a => a.href.startsWith(location.origin))) {
          const url = new URL(link.href), response = await fetch(url);
          const text = await response.text();
          if (!response.ok || url.hash && !new RegExp(`id="${url.hash.slice(1)}"`).test(text)) out.push(link.getAttribute('href'));
        }
        return out;
      });
      assert.deepEqual(broken, [], name);
      await page.setViewport({ width: 375, height: 700 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 375), `${name} scrolls sideways on a phone`);
      await page.close();
    }
  });

  test('the race times both libraries', async () => {
    const { page, errors } = await open('index.html');
    await page.click('#case button[data-value="bar 100k"]');
    await page.click('#run');
    await page.waitForFunction(() => !document.getElementById('run').disabled && document.querySelectorAll('.time[data-ms]').length === 2, { timeout: 60000 });
    for (const ms of await page.$$eval('.time', all => all.map(el => +el.dataset.ms))) assert.ok(ms > 0);
    // Libraries draw on stacked canvases; an opaque one would hide what is below.
    assert.deepEqual(await page.$$eval('.plot canvas', all => [...new Set(all.map(c => getComputedStyle(c).backgroundColor))]), ['rgba(0, 0, 0, 0)']);
    assert.deepEqual(errors, []);
    await page.close();
  });

  test('every example draws', async () => {
    const { page, errors } = await open('examples.html');
    const names = await page.$$eval('#examples button', all => all.map(b => b.textContent));
    assert.ok(names.length >= 8);
    for (let i = 0; i < names.length; i++) {
      await page.click(`#examples button:nth-child(${i + 1})`);
      await new Promise(resolve => setTimeout(resolve, 400));
      assert.equal(await page.$eval('#error', el => el.textContent), '', names[i]);
      assert.ok(await page.$('#chart canvas'), names[i]);
    }
    assert.deepEqual(errors, []);
    await page.close();
  });
});
