// Takes the landing page's still pictures: what each scene shows until the 3D city has loaded, and on devices that
// can't draw it. Run again after changing the scenes' camera or the city's look:
//   npm run build && npm run demo      (in one terminal)
//   node scripts/landing-stills.mjs    (in another)
import { writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const OUT = new URL('../apps/site/src/stills/', import.meta.url);
// Wider than most windows, so a picture is cropped at its sides and never stretched.
const SIZES = { wide: { width: 2000, height: 900, scale: 1 }, tall: { width: 860, height: 900, scale: 1.5 } };
const ONLY_CITY = `.lp *{visibility:hidden!important}.lp,.lp-stage,body{background:none!important}.lp .lp-stage canvas{visibility:visible!important}`;
const NO_SKY = '.lp .lp-stage > div:not([role]) canvas{visibility:hidden!important}';
const NO_CITY = '.lp .lp-stage > [role] canvas{visibility:hidden!important}';

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROME || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
for (const [name, { width, height, scale }] of Object.entries(SIZES)) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale, reducedMotion: 'reduce' });
  await page.goto('http://localhost:5174/');
  await page.locator('.lp[data-view=live]').waitFor({ timeout: 180_000 });
  await page.addStyleTag({ content: ONLY_CITY });
  const save = async (file, css) => {
    const style = await page.addStyleTag({ content: css });
    const png = (await page.screenshot({ omitBackground: true, timeout: 180_000 })).toString('base64');
    await style.evaluate((n) => n.remove());
    const webp = await page.evaluate(async (data) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
      c.getContext('2d').drawImage(img, 0, 0);
      return c.toDataURL('image/webp', 0.72).split(',')[1];
    }, png);
    writeFileSync(new URL(`${name}-${file}.webp`, OUT), Buffer.from(webp, 'base64'));
    console.log(`${name}-${file}.webp`, Math.round(webp.length * 0.75 / 1024), 'KB');
  };
  for (let i = 0; i < 8; i++) {
    await page.evaluate((n) => window.scrollTo(0, document.querySelectorAll('.lp-scene')[n].offsetTop), i);
    await page.waitForTimeout(i === 2 ? 25_000 : 9_000); // votes come in, and the night city is built meanwhile
    // The first and last scenes have words between the sky and the city, so those two are kept apart.
    if (i === 0 || i === 7) { await save(String(i), NO_SKY); await save(i ? 'nightsky' : 'daysky', NO_CITY); } else await save(String(i), i === 3 ? '.lp .lp-pin.who *,.lp .lp-pin.mid *{visibility:visible!important}' : ' ');
  }
  await page.close();
}
await browser.close();
