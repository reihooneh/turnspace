// Browser tests for every page at phone, tablet and desktop widths: no errors, no sideways
// scrolling, no text on top of other text (HTML or SVG), and the main things work.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../../scripts/serve.mjs';

const PAGES = ['index.html', 'plan.html', 'turning.html', 'method.html'];
const SIZES = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'phone', width: 390, height: 844 },
];
let server, browser, base;

before(async () => {
  server = await serve();
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
});
after(async () => {
  await browser?.close();
  server?.close();
});

async function open(path, size = SIZES[0], opts = {}) {
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, reducedMotion: 'reduce', acceptDownloads: true, ...opts });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !/GL Driver Message|WebGL/.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base + path);
  await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 60000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  return { page, context, errors };
}

// Every piece of visible text, HTML or SVG: no two different pieces overlap.
async function textOverlaps(page) {
  return page.evaluate(() => {
    const boxes = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const n = walker.currentNode;
      if (!n.textContent.trim()) continue;
      const elx = n.parentElement;
      if (elx.closest('.visually-hidden, [hidden], .skip, option, title, select')) continue;
      const det = elx.closest('details');
      if (det && !det.open && !elx.closest('summary')) continue; // inside a closed <details>: not shown
      const cs = getComputedStyle(elx);
      if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue;
      if (elx instanceof SVGElement) {
        const r = elx.getBoundingClientRect();
        if (r.width >= 1 && r.height >= 1) boxes.push({ r, text: n.textContent.trim().slice(0, 40), node: n });
        continue;
      }
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) if (r.width >= 1 && r.height >= 1) boxes.push({ r, text: n.textContent.trim().slice(0, 40), node: n });
    }
    const out = [];
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        if (a.node === b.node) continue;
        const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (w > 2 && h > Math.min(a.r.height, b.r.height) * 0.35) out.push(`"${a.text}" overlaps "${b.text}"`);
      }
    }
    return out;
  });
}

// SVG text must stay inside its drawing, and shapes inside a chart must stay inside it too.
async function svgOutside(page) {
  return page.evaluate(() => {
    const out = [];
    for (const s of document.querySelectorAll('.figure svg')) {
      const f = s.getBoundingClientRect();
      for (const t of s.querySelectorAll('text, line, rect, polyline, ellipse, circle')) {
        const r = t.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        if (r.left < f.left - 1 || r.right > f.right + 1 || r.top < f.top - 1 || r.bottom > f.bottom + 1) out.push(t.textContent || t.tagName);
      }
    }
    return out;
  });
}

// Controls must not sit on top of each other (buttons, inputs, the 3D view, tables).
async function boxOverlaps(page) {
  return page.evaluate(() => {
    const els = [...document.querySelectorAll('main .button, main input:not([type=radio]), main select, main .stage, main .plan2d, main table, main .figure, main .seg')]
      .filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden');
    const out = [];
    for (let i = 0; i < els.length; i++) {
      for (let j = i + 1; j < els.length; j++) {
        if (els[i].contains(els[j]) || els[j].contains(els[i])) continue;
        const a = els[i].getBoundingClientRect(), b = els[j].getBoundingClientRect();
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (w > 1 && h > 1) out.push(`${els[i].id || els[i].className} overlaps ${els[j].id || els[j].className}`);
      }
    }
    return out;
  });
}

for (const path of PAGES) {
  for (const size of SIZES) {
    test(`${path} at ${size.name}: no errors, no sideways scroll, nothing overlapping`, async () => {
      const { page, context, errors } = await open(path, size);
      const scroll = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(scroll <= 0, `page scrolls sideways by ${scroll}px`);
      assert.deepEqual(await textOverlaps(page), []);
      assert.deepEqual(await svgOutside(page), []);
      assert.deepEqual(await boxOverlaps(page), []);
      assert.deepEqual(errors, []);
      await context.close();
    });
  }
}

test('home: the live numbers come from the core', async () => {
  const { page, context, errors } = await open('index.html');
  assert.match(await page.textContent('#s-cost'), /^\$\d{1,3}(,\d{3})*$/);
  assert.match(await page.textContent('#s-regions'), /^\d{1,3}(,\d{3})*$/);
  assert.equal(await page.textContent('#s-goals'), '9');
  assert.match(await page.textContent('#cap-plan'), /^With the plan: \$/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('check a home: goals, the plan, the views, ruling a change out and moving furniture', async () => {
  const { page, context, errors } = await open('plan.html');
  assert.equal(await page.locator('#goals li').count(), 9);
  const total = await page.textContent('#total');
  assert.match(total, /^\$\d/);
  assert.ok((await page.locator('#plan li').count()) >= 3);
  // The selected goal shows its route with the plan.
  assert.match(await page.textContent('#status'), /^Checked [\d,]+ regions/);
  // Floor plan view and back.
  await page.click('#v-2d');
  assert.equal(await page.isVisible('#c2d'), true);
  await page.click('#v-today');
  await page.click('#v-3d');
  // Rule out the front-door ramp: getting inside becomes impossible, so the plan changes.
  const ready = async () => page.waitForFunction(() => /^Checked/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
  await page.locator('#mods label', { hasText: 'Build a ramp to the front door' }).locator('input').uncheck();
  await page.waitForFunction(() => /Not possible/.test(document.querySelector('#goals li').textContent), null, { timeout: 60000 });
  await ready();
  await page.locator('#mods label', { hasText: 'Build a ramp to the front door' }).locator('input').check();
  await page.waitForFunction((t) => document.getElementById('total').textContent === t, total, { timeout: 60000 });
  // A different chair gives a different answer.
  await page.selectOption('#chair', 'mid');
  await page.waitForFunction((t) => document.getElementById('total').textContent !== t, total, { timeout: 60000 });
  // Nudge a piece of furniture: the analysis reruns.
  await page.selectOption('#piece', 'coffee');
  await page.click('button[data-nudge="1,0"]');
  await ready();
  const [json] = await Promise.all([page.waitForEvent('download'), page.click('#save')]);
  const saved = JSON.parse(readFileSync(await json.path(), 'utf8'));
  assert.equal(saved.name, 'Weatherboard cottage');
  assert.ok(Math.abs(saved.furniture.find((f) => f.id === 'coffee').rect[0] - 1.7) < 1e-9);
  await page.selectOption('#home', 'apartment');
  await page.waitForFunction(() => document.querySelectorAll('#goals li').length === 8, null, { timeout: 60000 });
  assert.deepEqual(errors, []);
  await context.close();
});

test('check a home: hostile plans are refused and nothing from them reaches the page', async () => {
  const { page, context, errors } = await open('plan.html');
  const dir = mkdtempSync(join(tmpdir(), 'turnspace-'));
  try {
    const put = (name, text) => {
      const p = join(dir, name);
      writeFileSync(p, text);
      return p;
    };
    const home = JSON.parse(readFileSync(new URL('../../homes/apartment.json', import.meta.url), 'utf8'));
    await page.setInputFiles('#file', put('junk.json', 'not json <script>alert(1)</script>'));
    await page.waitForFunction(() => /isn't valid JSON/.test(document.getElementById('load-error').textContent));
    await page.setInputFiles('#file', put('html.json', JSON.stringify({ ...home, name: '<img src=x onerror=alert(1)>' })));
    await page.waitForFunction(() => /characters that aren't allowed/.test(document.getElementById('load-error').textContent));
    await page.setInputFiles('#file', put('proto.json', JSON.stringify(home).replace('{', '{"__proto__":{"isAdmin":true},')));
    await page.waitForFunction(() => /unknown field/.test(document.getElementById('load-error').textContent));
    await page.setInputFiles('#file', put('nan.json', JSON.stringify({ ...home, size: [1e9, 5] })));
    await page.waitForFunction(() => /width must be/.test(document.getElementById('load-error').textContent));
    await page.setInputFiles('#file', put('big.json', `{"x":"${'a'.repeat(250000)}"}`));
    await page.waitForFunction(() => /too big/.test(document.getElementById('load-error').textContent));
    await page.setInputFiles('#file', put('mine.json', JSON.stringify({ ...home, name: 'My unit' })));
    await page.waitForFunction(() => document.getElementById('home').value === 'custom' && document.querySelectorAll('#goals li').length === 8, null, { timeout: 60000 });
    assert.equal(await page.isHidden('#load-error'), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(await page.$('img[src="x"]'), null);
  assert.equal(await page.evaluate(() => ({}).isAdmin), undefined);
  assert.deepEqual(errors, []);
  await context.close();
});

test('why turns are hard: the sliders change the verdict and the chart fills in', async () => {
  const { page, context, errors } = await open('turning.html');
  assert.match(await page.textContent('#t-verdict'), /can't make the turn/);
  await page.$eval('#t-hall', (el) => { el.value = '1.4'; el.dispatchEvent(new Event('input')); });
  await page.$eval('#t-door', (el) => { el.value = '1'; el.dispatchEvent(new Event('input')); });
  await page.waitForFunction(() => /makes the turn/.test(document.getElementById('t-verdict').textContent), null, { timeout: 60000 });
  assert.equal(await page.textContent('#t-hall-v'), '1400 mm');
  await page.$eval('#t-heading', (el) => { el.value = '20'; el.dispatchEvent(new Event('input')); });
  await page.waitForFunction(() => /^turning from/.test(document.getElementById('t-heading-v').textContent));
  await page.waitForFunction(() => document.body.dataset.chart === 'done', null, { timeout: 120000 });
  assert.ok((await page.locator('#t-chart polyline').count()) >= 3);
  assert.deepEqual(await svgOutside(page), []);
  assert.deepEqual(await textOverlaps(page), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the static server refuses paths outside the site', async () => {
  for (const p of ['../package.json', '..%2fpackage.json', '%2e%2e/%2e%2e/etc/passwd', 'assets/../../package.json']) {
    const res = await fetch(base + p);
    assert.notEqual(res.status, 200, p);
  }
});

test('built pages: strict CSP, no inline code, nothing from other sites, no HTML from strings', () => {
  const dir = new URL('../../site/', import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.html'))) {
    const html = readFileSync(new URL(f, dir), 'utf8');
    assert.match(html, /Content-Security-Policy" content="default-src 'none'; script-src 'self' 'wasm-unsafe-eval';/, f);
    assert.doesNotMatch(html, /'unsafe-inline'|'unsafe-eval'/, f);
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, `${f} has an inline script`);
    assert.doesNotMatch(html, /\sstyle=|<style|\son[a-z]+=/i, `${f} has inline styles or handlers`);
    const external = [...html.matchAll(/(?:src|href)="(https?:[^"]+)"/g)].map((m) => m[1]);
    for (const url of external) assert.ok(/^https:\/\/github\.com\/reihooneh\//.test(url), `${f} links ${url}`);
  }
  for (const f of readdirSync(new URL('assets/js/', dir))) {
    const js = readFileSync(new URL(`assets/js/${f}`, dir), 'utf8');
    assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/, `${f} builds HTML or code from strings`);
    assert.doesNotMatch(js, /from 'three/, `${f} still has a bare import`);
  }
});
