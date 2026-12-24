import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const url = pathToFileURL('site/index.html').href;
let browser;
for (const channel of ['msedge', 'chrome']) {
  try { browser = await chromium.launch({ channel }); console.log('browser', channel); break; } catch (e) { console.log(channel, e.message.split('\n')[0]); }
}
const exe = { name: 'JobTracker-Setup-9.9.9.exe', size: 1e8, browser_download_url: 'https://example.test/w.exe' };
const dmg = { name: 'JobTracker-9.9.9-mac.dmg', size: 2e8, browser_download_url: 'https://example.test/m.dmg' };
const cases = { both: [exe, dmg], nomac: [exe], blocked: null };
for (const colorScheme of ['light', 'dark']) for (const [name, assets] of Object.entries(cases)) for (const width of [320, 375, 821, 1280]) {
  const page = await browser.newPage({ colorScheme, viewport: { width, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('https://api.github.com/**', r => assets
    ? r.fulfill({ json: [{ draft: false, prerelease: false, assets }], headers: { 'access-control-allow-origin': '*' } })
    : r.abort());
  await page.goto(url);
  await page.waitForTimeout(150);
  const res = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - innerWidth,
    bodyOverflow: document.body.scrollWidth - innerWidth,
    version: document.querySelector('[data-version]').textContent,
    buttons: [...document.querySelectorAll('.btn')].map(b => {
      const s = b.querySelector('svg').getBoundingClientRect(), t = b.querySelector('span').getBoundingClientRect(), r = b.getBoundingClientRect(), c = b.parentElement.getBoundingClientRect();
      return { os: b.dataset.download, icon: b.querySelector('use').getAttribute('href'), text: b.textContent, href: b.href, size: [s.width, s.height], gap: +(t.left - s.right).toFixed(1),
        off: +((s.top + s.bottom - t.top - t.bottom) / 2).toFixed(1), inside: r.right <= c.right + .5 && t.right <= r.right, h: Math.round(r.height), same: getComputedStyle(b.querySelector('svg')).fill === getComputedStyle(b).color, col: getComputedStyle(b).color };
    }),
  }));
  const bad = [];
  if (res.overflow > 0 || res.bodyOverflow > 0) bad.push('overflow');
  if (res.buttons.length !== 4) bad.push('count');
  for (const b of res.buttons) {
    const text = b.os === 'win' ? 'Download for Windows' : name === 'nomac' ? 'Mac version coming soon' : 'Download for Mac';
    const href = b.os === 'win' ? (assets ? exe.browser_download_url : 'https://github.com/ianlee74/JobTracker/releases/latest') : name === 'both' ? dmg.browser_download_url : 'https://github.com/ianlee74/JobTracker/releases';
    if (b.text !== text || b.href !== href || b.icon !== '#icon-' + b.os || b.size.join() !== '20,20' || b.gap !== 10 || Math.abs(b.off) > 1 || !b.inside || !b.same) bad.push(b);
  }
  if (errors.length) bad.push(errors);
  console.log(colorScheme, name, width, bad.length ? 'FAIL ' + JSON.stringify(bad) : 'ok', 'heights', res.buttons.map(b => b.h).join(), res.buttons[0].col, '|', res.version);
  if (width === 1280 && name === 'nomac') {
    await page.locator('.btn').first().hover();
    await page.waitForTimeout(250);
    console.log((await page.locator('.hero .get').ariaSnapshot()));
    await page.locator('.hero .get').screenshot({ path: `tmp-108-${colorScheme}.png`, scale: 'css' });
  }
  if (width === 320 && name === 'nomac' && colorScheme === 'light') await page.locator('.hero .get').screenshot({ path: 'tmp-108-320.png' });
  await page.close();
}
await browser.close();
