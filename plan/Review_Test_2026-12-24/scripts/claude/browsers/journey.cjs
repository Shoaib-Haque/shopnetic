// journey.cjs <outdir>: buyer journey on the copy storefront (3020) in Firefox and WebKit.
// Password comes from env LRPW; never printed.
const pw = require('playwright'); const fs = require('fs');
const OUT = process.argv[2]; const B = 'http://localhost:3020/en';
const BAD = /something went wrong|application error|could not load|unhandled|internal server error/i;
(async () => {
  for (const name of ['firefox', 'webkit']) {
    const browser = await pw[name].launch(); const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    if (name === 'webkit') {
      // Test harness only: WebKit drops Secure cookies on plain http://localhost (real Safari uses https).
      await ctx.route('**/api/**', async (route) => {
        const r = await route.fetch();
        const headers = r.headersArray().map((h) => h.name.toLowerCase() === 'set-cookie' ? { name: h.name, value: h.value.replace(/;\s*Secure/gi, '') } : h);
        await route.fulfill({ response: r, headers: Object.fromEntries([]), body: await r.body(), status: r.status(), headersArray: undefined, ...{ headers: headers.reduce((o, h) => { o[h.name] = o[h.name] && h.name.toLowerCase() === 'set-cookie' ? o[h.name] + '\n' + h.value : h.value; return o; }, {}) } });
      });
    }
    const page = await ctx.newPage(); const cons = []; const pageErr = []; const bad = [];
    page.on('console', (m) => { if (m.type() === 'error') cons.push(m.text().slice(0, 160)); });
    page.on('pageerror', (e) => pageErr.push(String(e.message).slice(0, 160)));
    page.on('response', (r) => { if (r.status() >= 500) bad.push(`${r.status()} ${r.url().replace(B, '')}`); });
    const log = (s) => fs.appendFileSync(`${OUT}/journey.txt`, `${name} ${s}\n`);
    async function step(label, fn) {
      const t = Date.now(); let ok = true, note = '';
      try { await fn(); } catch (e) { ok = false; note = String(e.message).split('\n')[0].slice(0, 140); }
      const txt = await page.locator('body').innerText().catch(() => '');
      const vis = BAD.test(txt) ? ' VISIBLE-ERROR' : '';
      await page.screenshot({ path: `${OUT}/${name}-${label}.png` }).catch(() => {});
      log(`${label} ${ok ? 'ok' : 'FAIL'} ${Date.now() - t}ms${vis} ${note}`);
    }
    await step('home', async () => { await page.goto(B, { waitUntil: 'networkidle' }); });
    await step('category', async () => { await page.goto(`${B}/c/home-kitchen/cookware`, { waitUntil: 'networkidle' }); });
    await step('search', async () => { await page.goto(`${B}/search?q=lamp`, { waitUntil: 'networkidle' }); });
    await step('product', async () => { await page.goto(`${B}/p/macbook-air-m2`, { waitUntil: 'networkidle' }); });
    await step('add-to-cart', async () => {
      await page.getByRole('button', { name: /add to cart/i }).first().click({ timeout: 10000 });
      await page.waitForTimeout(1500);
    });
    await step('cart', async () => { await page.goto(`${B}/cart`, { waitUntil: 'networkidle' }); });
    await step('login', async () => {
      await page.goto(`${B}/login`, { waitUntil: 'networkidle' });
      await page.fill('#login-email', 'lr-soak3-002@shopnetic.test'); await page.fill('#login-password', process.env.LRPW);
      await Promise.all([page.waitForURL((u) => !u.pathname.endsWith('/login'), { timeout: 15000 }), page.locator('form:has(#login-email) button[type=submit]').click()]);
    });
    await step('orders', async () => { await page.goto(`${B}/account/orders`, { waitUntil: 'networkidle' }); });
    await step('checkout', async () => { await page.goto(`${B}/checkout`, { waitUntil: 'networkidle' }); });
    await step('cart-signed-in', async () => { await page.goto(`${B}/cart`, { waitUntil: 'networkidle' }); });
    await step('offline-action', async () => {
      await ctx.setOffline(true);
      try {
        await page.locator('button:has-text("Save for later")').first().click({ timeout: 5000 });
        await page.waitForTimeout(2500);
        const t = await page.locator('body').innerText();
        log(`offline-text ${(t.match(/[^\n]*(offline|connection|internet|network|try again|went wrong)[^\n]*/i) || ['NONE'])[0].slice(0, 120)}`);
      } finally { await ctx.setOffline(false); }
    });
    await step('back-online', async () => { await page.goto(`${B}/cart`, { waitUntil: 'networkidle' }); });
    await step('header-focus', async () => { await page.goto(B, { waitUntil: 'networkidle' }); await page.mouse.move(700, 600); await page.locator('body').click({ position: { x: 700, y: 600 } }); });
    log(`console-errors ${cons.length} ${[...new Set(cons)].slice(0, 5).join(' || ')}`);
    log(`page-errors ${pageErr.length} ${[...new Set(pageErr)].slice(0, 5).join(' || ')}`);
    log(`5xx ${bad.length} ${[...new Set(bad)].slice(0, 5).join(' || ')}`);
    await browser.close();
  }
})();
