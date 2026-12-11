const assert = require('node:assert/strict');

const loginWidths = [320, 360, 375, 390, 430, 768, 1024, 1440, 1920];

async function signIn(page, baseUrl, fixtureUsername, fixturePassword) {
  await page.goto(baseUrl + '/super-admin/dashboard');
  await page.locator('#username').fill(fixtureUsername);
  await page.locator('#password').fill(fixturePassword);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('heading', { name: 'Platform Dashboard', exact: true }).waitFor();
}

// The caller provides a Playwright browser and a disposable, seeded loopback stack, plus a Super Admin portal
// credential whose issued password has already been changed (npm run portal:credential, then a first sign-in).
module.exports = async function verifyPortalRegression(browser, { baseUrl, fixtureUsername, fixturePassword }) {
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseUrl).hostname));
  assert.ok(fixtureUsername && fixturePassword);
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  page.setDefaultTimeout(12000);
  try {
    await page.goto(baseUrl + '/super-admin/dashboard');
    const username = page.locator('#username');
    await username.waitFor();
    for (const width of loginWidths) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => document.fonts.ready);
      const measurements = await page.evaluate(() => {
        const field = document.querySelector('.credential-field').getBoundingClientRect();
        return { viewport: innerWidth, document: document.documentElement.scrollWidth, left: field.left, right: field.right };
      });
      assert.equal(measurements.document, measurements.viewport, 'Login overflow at ' + width);
      assert.ok(measurements.left >= 0 && measurements.right <= width, 'Username field clipped at ' + width);
      await username.focus();
      assert.equal(await username.evaluate(field => field.ownerDocument.activeElement === field), true,
        'Username field could not receive focus at ' + width);
    }
    await page.setViewportSize({ width: 375, height: 812 });
    await signIn(page, baseUrl, fixtureUsername, fixturePassword);
    console.log('PASS nine login widths, field focus, and mobile-width username/password sign-in');

    await page.setViewportSize({ width: 1440, height: 900 });
    const listUrl = baseUrl + '/super-admin/societies';
    const apiPattern = /\/api\/v1\/super-admin\/societies(?:\?|$)/;
    let encounteredListRequest;
    const requested = new Promise(resolve => { encounteredListRequest = resolve; });
    let releaseListRequest;
    const release = new Promise(resolve => { releaseListRequest = resolve; });
    await page.route(apiPattern, async route => {
      encounteredListRequest();
      await release;
      await route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': new URL(baseUrl).origin, 'Access-Control-Allow-Credentials': 'true' }, json: { success: false, message: 'Isolated regression fixture unavailable' } });
    }, { times: 1 });
    await page.goto(listUrl);
    try {
      await Promise.race([requested, page.getByRole('status', { name: 'Loading societies' }).waitFor()]);
      await page.getByRole('status', { name: 'Loading societies' }).waitFor();
    } finally {
      releaseListRequest();
    }
    await page.getByRole('alert').filter({ hasText: 'Isolated regression fixture unavailable' }).waitFor();
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    const fixture = page.getByRole('row').filter({ hasText: 'Development Society' });
    await fixture.waitFor();
    const nextPage = page.getByRole('button', { name: 'Next', exact: true });
    await nextPage.click();
    await page.getByText('Page 2', { exact: true }).waitFor();
    await page.getByRole('row').filter({ hasText: 'Pagination Fixture 13' }).waitFor();
    await page.getByRole('button', { name: 'Previous', exact: true }).click();
    await fixture.waitFor();

    const search = page.getByRole('searchbox', { name: 'Search societies' });
    await search.fill('No such audit society');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByRole('heading', { name: 'No societies found' }).waitFor();
    await search.fill('MYE-DEV');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await fixture.waitFor();
    await page.getByLabel('Status', { exact: true }).selectOption('INACTIVE');
    await page.getByRole('heading', { name: 'No societies found' }).waitFor();
    await page.getByLabel('Status', { exact: true }).selectOption('ACTIVE');
    await fixture.waitFor();
    const sort = page.getByLabel('Sort by', { exact: true });
    const sorted = page.waitForResponse(response => response.ok() && new URL(response.url()).searchParams.get('sort') === 'newest');
    await sort.selectOption('newest');
    await sorted;
    await fixture.getByRole('link', { name: 'View details' }).click();
    await page.getByRole('heading', { name: 'Development Society', exact: true }).waitFor();
    await page.reload();
    await page.getByRole('heading', { name: 'Development Society', exact: true }).waitFor();
    console.log('PASS society loading, API error and retry, empty and populated search, filtering, sorting and refresh');

    await page.goto(listUrl + '/create');
    const next = page.getByRole('button', { name: 'Continue', exact: true });
    await next.click();
    await page.getByRole('heading', { name: 'Basic Information', exact: true }).waitFor();
    await page.getByLabel('Society name', { exact: true }).fill('Regression Fixture Society');
    await page.getByLabel('Society type', { exact: true }).selectOption('APARTMENT');
    await next.click();
    const pin = page.getByLabel('PIN / postal code', { exact: true });
    await pin.fill('123');
    await next.click();
    await page.getByRole('alert').filter({ hasText: 'six-digit' }).waitFor();
    await pin.fill('395007');
    for (const heading of ['Contact Information', 'Society Administrator', 'Review and Submit']) {
      await next.click();
      await page.getByRole('heading', { name: heading, exact: true }).waitFor();
    }
    await page.getByRole('button', { name: 'Create Society', exact: true }).click();
    await page.getByRole('heading', { name: 'Regression Fixture Society', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Blocks and Flats', exact: true }).click();
    await page.getByRole('heading', { name: 'Blocks & Wings', exact: true }).waitFor();
    const addBlock = async () => {
      await page.getByLabel('Block code', { exact: true }).fill('QA-A');
      await page.getByLabel('Block name', { exact: true }).fill('Audit Wing');
      await page.getByLabel('Total floors', { exact: true }).fill('2');
      const saved = page.waitForResponse(response => response.request().method() === 'POST' &&
        new URL(response.url()).pathname.endsWith('/records/blocks'));
      await page.getByRole('button', { name: 'Add record', exact: true }).click();
      return saved;
    };
    assert.equal((await addBlock()).status(), 200);
    const wing = page.getByRole('listitem').filter({ hasText: 'Audit Wing' });
    await wing.waitFor();
    assert.equal((await addBlock()).status(), 409);
    await wing.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByLabel('Block name', { exact: true }).fill('Renamed Audit Wing');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    const renamed = page.getByRole('listitem').filter({ hasText: 'Renamed Audit Wing' });
    await renamed.waitFor();
    page.once('dialog', dialog => dialog.accept());
    await renamed.getByRole('button', { name: 'Deactivate', exact: true }).click();
    await renamed.getByText('Inactive', { exact: true }).waitFor();
    await page.reload();
    await renamed.getByText('Inactive', { exact: true }).waitFor();
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'Archive', exact: true }).click();
    await page.getByText('Archived', { exact: true }).waitFor();
    console.log('PASS society registration with invalid PIN rejection, block create/update/deactivate, duplicate conflict, persistence and society archive');
  } finally {
    await page.close();
  }
};
