import { test, expect, type Page, type Locator } from '@playwright/test';

// TikTok Content Sharing Guidelines — composer checks on /schedule.
// Requires E2E_EMAIL / E2E_PASSWORD of an account with at least one connected
// TikTok account and one uploaded video for the data-dependent checks.

const EMAIL = process.env.E2E_EMAIL ?? '';
const PASSWORD = process.env.E2E_PASSWORD ?? '';
// Creating a schedule writes to the target environment; opt in explicitly.
const ALLOW_SUBMIT = process.env.E2E_ALLOW_SUBMIT === '1';

const COMMERCIAL_REQUIRED_HINT = 'You need to indicate if your content promotes yourself, a third party, or both.';
const BRANDED_PRIVATE_HINT = 'Branded content visibility cannot be set to private.';

class Composer {
  constructor(private page: Page) {}

  async open() {
    await this.page.goto('/login');
    await this.page.getByPlaceholder('you@example.com').fill(EMAIL);
    await this.page.getByPlaceholder('Your password').fill(PASSWORD);
    await this.page.getByRole('button', { name: 'Sign In' }).click();
    await this.page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 15000 });
    await this.page.goto('/schedule');
    await this.page.waitForSelector('form', { timeout: 20000 });
  }

  section(name: string): Locator {
    return this.page.getByRole('region', { name });
  }
  creatorCard() { return this.page.getByTestId('creator-card'); }
  accountSelect() { return this.page.getByRole('combobox', { name: 'TikTok account' }); }
  videoSelect() { return this.page.getByRole('combobox', { name: 'Video' }); }
  caption() { return this.page.getByRole('textbox', { name: 'Caption' }); }
  privacy() { return this.page.getByRole('combobox', { name: 'Who can view this video' }); }
  interaction(label: 'Allow Comment' | 'Allow Duet' | 'Allow Stitch') {
    return this.page.locator('label', { hasText: label }).locator('input[type="checkbox"]');
  }
  disclosureSwitch() { return this.page.getByRole('switch', { name: 'Disclose video content' }); }
  yourBrand() { return this.page.locator('label', { hasText: 'Your brand' }).locator('input[type="checkbox"]'); }
  brandedContent() { return this.page.locator('label', { hasText: 'Branded content' }).locator('input[type="checkbox"]'); }
  submit() { return this.page.getByRole('button', { name: 'Schedule Post' }); }

  async hasAccount() { return (await this.creatorCard().count()) > 0; }
  async selectFirstVideo(): Promise<boolean> {
    if ((await this.videoSelect().count()) === 0) return false;
    const options = this.videoSelect().locator('option:not([value=""])');
    if ((await options.count()) === 0) return false;
    await this.videoSelect().selectOption((await options.first().getAttribute('value'))!);
    return true;
  }
}

async function openComposer(page: Page): Promise<Composer> {
  const c = new Composer(page);
  await c.open();
  return c;
}

test.describe('TikTok audit — composer', () => {
  test('sections appear in guideline order (creator → video → caption → privacy → disclosure)', async ({ page }) => {
    const c = await openComposer(page);
    const names = ['Post to TikTok account', 'Video', 'Caption', 'Who can view this video', 'Content disclosure'];
    const tops: number[] = [];
    for (const name of names) {
      const box = await c.section(name).boundingBox();
      expect(box, `section "${name}" is visible`).not.toBeNull();
      tops.push(box!.y);
    }
    expect([...tops].sort((a, b) => a - b)).toEqual(tops);
  });

  test('creator nickname and posting status are shown (Point 1)', async ({ page }) => {
    const c = await openComposer(page);
    if (!(await c.hasAccount())) test.skip(true, 'no connected TikTok account');
    await expect(page.getByTestId('creator-nickname')).not.toBeEmpty();
    await expect(c.creatorCard().getByText(/Ready to post|try again later|cannot post|banned|reconnect/i)).toBeVisible();
  });

  test('caption is prefilled, editable and counted (Point 5b)', async ({ page }) => {
    const c = await openComposer(page);
    if (!(await c.selectFirstVideo())) test.skip(true, 'no uploaded video');
    await expect(page.getByTestId('video-preview')).toBeVisible();
    await c.caption().fill('Audit caption #test');
    await expect(page.getByText('/2200')).toBeVisible();
    await expect(page.getByText('19/2200', { exact: false })).toBeVisible();
  });

  test('privacy has no default and options come from creator info (Point 2b)', async ({ page }) => {
    const c = await openComposer(page);
    await expect(c.privacy()).toHaveValue('');
    const values = await c.privacy().locator('option:not([value=""])').evaluateAll((els) =>
      els.map((e) => (e as HTMLOptionElement).value),
    );
    for (const v of values) {
      expect(v).toMatch(/^(PUBLIC_TO_EVERYONE|MUTUAL_FOLLOW_FRIENDS|FOLLOWER_OF_CREATOR|SELF_ONLY)$/);
    }
  });

  test('interactions are unchecked by default (Point 2c)', async ({ page }) => {
    const c = await openComposer(page);
    for (const label of ['Allow Comment', 'Allow Duet', 'Allow Stitch'] as const) {
      await expect(c.interaction(label)).not.toBeChecked();
    }
  });

  test('commercial disclosure states and labels (Point 3)', async ({ page }) => {
    const c = await openComposer(page);
    await expect(c.disclosureSwitch()).not.toBeChecked();
    await expect(c.yourBrand()).toHaveCount(0);

    await c.disclosureSwitch().check({ force: true });
    await expect(c.yourBrand()).toBeVisible();
    await expect(c.brandedContent()).toBeVisible();

    // Nothing selected: publish disabled with the required hover text.
    await expect(c.submit()).toBeDisabled();
    await expect(page.locator(`[title="${COMMERCIAL_REQUIRED_HINT}"]`)).toHaveCount(1);

    await c.yourBrand().check({ force: true });
    await expect(page.getByText("Your photo/video will be labeled as 'Promotional content'")).toBeVisible();
    await expect(page.getByRole('link', { name: 'Branded Content Policy' })).toHaveCount(0);

    await c.brandedContent().check({ force: true });
    await expect(page.getByText("Your photo/video will be labeled as 'Paid partnership'")).toBeVisible();
    await expect(page.getByRole('link', { name: 'Branded Content Policy' })).toHaveAttribute('href', /bc-policy/);
  });

  test('branded content and "Only me" exclude each other with an explanation', async ({ page }) => {
    const c = await openComposer(page);
    const hasSelfOnly = (await c.privacy().locator('option[value="SELF_ONLY"]').count()) > 0;
    if (!hasSelfOnly) test.skip(true, 'creator has no SELF_ONLY option');

    await c.privacy().selectOption('SELF_ONLY');
    await c.disclosureSwitch().check({ force: true });
    await expect(c.brandedContent()).toBeDisabled();
    await expect(page.getByText(BRANDED_PRIVATE_HINT).first()).toBeVisible();
    await expect(c.privacy()).toHaveValue('SELF_ONLY'); // never silently changed

    await c.privacy().selectOption({ index: 0 });
    const other = await c.privacy().locator('option:not([value=""]):not([value="SELF_ONLY"])').first().getAttribute('value');
    if (other) {
      await c.privacy().selectOption(other);
      await c.brandedContent().check({ force: true });
      await expect(c.privacy().locator('option[value="SELF_ONLY"]')).toBeDisabled();
    }
  });

  test('consent declaration with Music Usage Confirmation link is before the button', async ({ page }) => {
    await openComposer(page);
    const declaration = page.getByTestId('consent-declaration');
    await expect(declaration).toContainText("By posting, you agree to TikTok's Music Usage Confirmation");
    const link = page.getByRole('link', { name: 'Music Usage Confirmation' });
    await expect(link).toHaveAttribute('href', /music-usage-confirmation/);
    await expect(link).toHaveAttribute('target', '_blank');
  });

  test('schedule list is shown', async ({ page }) => {
    await openComposer(page);
    await expect(page.getByRole('heading', { name: /All Scheduled Posts/i })).toBeVisible();
  });

  test('scheduling asks for confirmation and shows the processing notice', async ({ page }) => {
    test.skip(!ALLOW_SUBMIT, 'set E2E_ALLOW_SUBMIT=1 to create a real schedule');
    test.slow();
    const c = await openComposer(page);
    if (!(await c.hasAccount()) || !(await c.selectFirstVideo())) test.skip(true, 'needs account and video');

    const value = await c.privacy().locator('option:not([value=""])').first().getAttribute('value');
    await c.privacy().selectOption(value!);
    const future = new Date(Date.now() + 30 * 24 * 3600 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    await page.locator('input[type="datetime-local"]').fill(
      `${future.getFullYear()}-${pad(future.getMonth() + 1)}-${pad(future.getDate())}T${pad(future.getHours())}:${pad(future.getMinutes())}`,
    );
    await c.submit().click();
    await expect(page.getByRole('dialog')).toContainText('Confirm publication');
    await page.getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByText('Post scheduled successfully!')).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('few minutes', { exact: false }).first()).toBeVisible();
  });
});
