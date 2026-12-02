const assert = require('node:assert/strict');

const widths = [320, 360, 375, 390, 430, 768, 1024, 1440, 1920];

async function checkWidths(page, control) {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await control.scrollIntoViewIfNeeded();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    const box = await control.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= width, 'Control clipped at ' + width);
    await control.focus();
    assert.ok(await control.evaluate(element => element === document.activeElement));
  }
}

// Uses only loopback pages and browser-local fixtures. No demo request reaches a live API.
module.exports = async function verifyPublicRegression(browser, { adminUrl, landingUrl }) {
  for (const url of [adminUrl, landingUrl]) {
    assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname));
  }
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource:')) errors.push(message.text());
  });
  page.on('response', response => {
    if (response.status() < 400) return;
    const path = new URL(response.url()).pathname;
    if (path === '/api/v1/auth/refresh' && response.status() === 401) return;
    if (path === '/api/demo-requests' && response.status() === 503) return;
    errors.push(response.status() + ' ' + path);
  });
  page.on('requestfailed', request => {
    const reason = request.failure()?.errorText;
    if (reason !== 'net::ERR_ABORTED') errors.push(reason + ' ' + new URL(request.url()).pathname);
  });
  function fixture(status, json) {
    return { status, json, headers: { 'Access-Control-Allow-Origin': new URL(page.url()).origin, 'Access-Control-Allow-Credentials': 'true' } };
  }
  try {
    await page.route('**/api/v1/auth/refresh', route => route.fulfill(fixture(401, { success: false })));
    await page.route('**/api/v1/public/branding', route => route.fulfill(fixture(200, { data: {} })));
    await page.goto(adminUrl + '/super-admin/dashboard');
    await checkWidths(page, page.locator('#mobile'));

    await page.route('**/api/v1/public/landing-config', route => route.fulfill(fixture(200, { data: { demoEnabled: true } })));
    const submissions = [];
    await page.route('**/api/demo-requests', async route => {
      assert.equal(route.request().method(), 'POST');
      submissions.push(route.request().postDataJSON());
      await route.fulfill(submissions.length === 1
        ? fixture(503, { message: 'Fixture booking service unavailable' })
        : fixture(200, { data: { referenceNumber: 'QA-LOCAL-001' } }));
    });
    await page.goto(landingUrl);
    await page.getByRole('link', { name: 'Book a Demo', exact: true }).first().click();
    await page.waitForURL('**/book-demo');
    await checkWidths(page, page.locator('[name=fullName]'));
    const submit = page.getByRole('button', { name: 'Request a Demo' });
    await submit.click();
    await page.getByText('Enter your name', { exact: true }).waitFor();
    await page.getByText('Consent is required', { exact: true }).waitFor();
    assert.equal(submissions.length, 0);
    for (const [name, value] of Object.entries({
      fullName: 'Quality Gate Fixture', email: 'fixture@example.test', phone: '9000000000',
      organizationName: 'Fixture Society', city: 'Fixture City', state: 'Fixture State',
    })) await page.locator('[name=' + name + ']').fill(value);
    await page.locator('[name=organizationType]').selectOption('Other');
    await page.locator('[name=designation]').selectOption('Other');
    await page.locator('[name=consent]').check();
    await submit.click();
    await page.getByRole('alert').filter({ hasText: 'Fixture booking service unavailable' }).waitFor();
    await submit.click();
    await page.getByText('QA-LOCAL-001', { exact: true }).waitFor();
    assert.equal(submissions.length, 2);
    assert.ok(submissions[0].submissionId);
    assert.deepEqual(submissions[0], submissions[1]);
    assert.deepEqual(errors, []);
    console.log('PASS nine widths per surface, demo navigation, validation, failure, retry, and fixture success');
  } finally {
    await context.close();
  }
};
