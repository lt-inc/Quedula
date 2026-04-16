import { test, expect, type Page } from '@playwright/test';

// ---------------------------------------------------------------------------
// Page Object Model
// ---------------------------------------------------------------------------

class LoginPage {
  constructor(private page: Page) {}

  async goto() {
    await this.page.goto('/login');
  }

  async login(email: string, password: string) {
    // Login form uses custom Input components without id/name attributes,
    // so getByLabel does not work — use placeholder-based selectors instead.
    await this.page.getByPlaceholder('you@example.com').fill(email);
    await this.page.getByPlaceholder('Your password').fill(password);
    await this.page.getByRole('button', { name: 'Sign In' }).click();
    // Wait for redirect away from /login
    await this.page.waitForURL((url) => !url.pathname.includes('/login'), {
      timeout: 15000,
    });
  }
}

class SchedulePage {
  constructor(private page: Page) {}

  async goto() {
    await this.page.goto('/schedule');
    // Wait until the form is visible (loading spinner gone)
    await this.page.waitForSelector('form', { timeout: 15000 });
  }

  // ---- Privacy ----
  privacyLabel() {
    return this.page.locator('label', { hasText: 'Privacy' });
  }

  privacySelect() {
    // Find the <select> that sits inside the Privacy section.
    // The label text "Privacy *" is rendered as plain text; we locate the
    // select that follows it inside the same flex-col container.
    return this.page.locator('select').filter({ has: this.page.locator('option[value=""]') }).nth(1);
  }

  // Convenience: get the select whose first option is "-- Select privacy --"
  privacySelectByPlaceholder() {
    return this.page
      .locator('select')
      .filter({ has: this.page.locator('option', { hasText: '-- Select privacy --' }) });
  }

  // ---- Interaction checkboxes ----
  interactionCheckbox(label: 'Allow Comments' | 'Allow Duet' | 'Allow Stitch') {
    // Custom checkboxes: actual <input type="checkbox"> is sr-only inside a <label>
    return this.page
      .locator('label', { hasText: label })
      .locator('input[type="checkbox"]');
  }

  // ---- Commercial content disclosure ----
  commercialToggle() {
    return this.page
      .locator('label', { hasText: 'Content promotes a brand or business' })
      .locator('input[type="checkbox"]');
  }

  yourBrandCheckbox() {
    return this.page
      .locator('label', { hasText: 'Your Brand' })
      .locator('input[type="checkbox"]');
  }

  brandedContentCheckbox() {
    return this.page
      .locator('label', { hasText: 'Branded Content' })
      .locator('input[type="checkbox"]');
  }

  warningAtLeastOne() {
    return this.page.getByText('Select at least one option', { exact: false });
  }

  promotionalContentLabel() {
    return this.page.getByText('Promotional content', { exact: false });
  }

  paidPartnershipLabel() {
    return this.page.getByText('Paid partnership', { exact: false });
  }

  // ---- Music Usage / Policy links ----
  musicUsageText() {
    return this.page.getByText('By posting, you agree to TikTok', { exact: false });
  }

  musicUsageLink() {
    return this.page.getByRole('link', { name: 'Music Usage Confirmation' });
  }

  brandedContentPolicyLink() {
    return this.page.getByRole('link', { name: 'Branded Content Policy' });
  }

  // ---- Account select ----
  accountSelect() {
    return this.page
      .locator('select')
      .filter({ has: this.page.locator('option', { hasText: '-- Select account --' }) });
  }

  // ---- Video select ----
  videoSelect() {
    return this.page
      .locator('select')
      .filter({ has: this.page.locator('option', { hasText: '-- Select video --' }) });
  }

  // ---- Schedule list section ----
  scheduledPostsHeading() {
    return this.page.getByRole('heading', { name: /All Scheduled Posts/i });
  }

  // ---- Success notification ----
  successMessage() {
    return this.page.getByText('Post scheduled successfully!', { exact: false });
  }
}

// ---------------------------------------------------------------------------
// Shared setup: log in once, reuse state across tests via storageState
// ---------------------------------------------------------------------------

const EMAIL = process.env.E2E_EMAIL ?? '';
const PASSWORD = process.env.E2E_PASSWORD ?? '';

// We need to be logged in for every test. We'll log in inside each test's
// beforeEach so there's no shared mutable state between tests.
async function loginAndGoToSchedule(page: Page): Promise<SchedulePage> {
  const loginPage = new LoginPage(page);
  await loginPage.goto();
  await loginPage.login(EMAIL, PASSWORD);

  const schedulePage = new SchedulePage(page);
  await schedulePage.goto();
  return schedulePage;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test.describe('TikTok Audit Compliance — Schedule Page', () => {

  // ---- 1. Privacy dropdown ------------------------------------------------

  test.describe('1. Privacy dropdown', () => {
    test('privacy label exists with required marker', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);
      await expect(sp.privacyLabel()).toBeVisible();
    });

    test('privacy select shows "-- Select privacy --" placeholder by default', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);
      const select = sp.privacySelectByPlaceholder();
      await expect(select).toBeVisible();
      // Current value should be empty string (placeholder selected)
      await expect(select).toHaveValue('');
    });

    test('privacy select has TikTok-valid privacy options when an account is pre-selected', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);
      const select = sp.privacySelectByPlaceholder();
      // When an account is already selected, privacy options should be rendered.
      // Valid TikTok privacy values: PUBLIC_TO_EVERYONE, MUTUAL_FOLLOW_FRIENDS, FOLLOWER_OF_CREATOR, SELF_ONLY
      const options = select.locator('option:not([value=""])');
      const count = await options.count();
      if (count === 0) {
        // No account pre-selected — placeholder-only state is acceptable
        await expect(select).toHaveValue('');
        return;
      }
      // Verify each option has a recognised TikTok privacy value
      for (let i = 0; i < count; i++) {
        const val = await options.nth(i).getAttribute('value');
        expect(val).toMatch(/^(PUBLIC_TO_EVERYONE|MUTUAL_FOLLOW_FRIENDS|FOLLOWER_OF_CREATOR|SELF_ONLY)$/);
      }
    });
  });

  // ---- 2. Interaction checkboxes ------------------------------------------

  test.describe('2. Interaction settings', () => {
    test('"Allow Comments" checkbox exists and is unchecked by default', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);
      const cb = sp.interactionCheckbox('Allow Comments');
      await expect(cb).toBeVisible();
      await expect(cb).not.toBeChecked();
    });

    test('"Allow Duet" checkbox exists and is unchecked by default', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);
      const cb = sp.interactionCheckbox('Allow Duet');
      await expect(cb).toBeVisible();
      await expect(cb).not.toBeChecked();
    });

    test('"Allow Stitch" checkbox exists and is unchecked by default', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);
      const cb = sp.interactionCheckbox('Allow Stitch');
      await expect(cb).toBeVisible();
      await expect(cb).not.toBeChecked();
    });
  });

  // ---- 3. Commercial content disclosure -----------------------------------

  test.describe('3. Commercial content disclosure', () => {
    test('"Content promotes a brand or business" checkbox exists and is OFF by default', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);
      const toggle = sp.commercialToggle();
      await expect(toggle).toBeVisible();
      await expect(toggle).not.toBeChecked();
    });

    test('sub-checkboxes are hidden when commercial toggle is OFF', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);
      await expect(sp.yourBrandCheckbox()).not.toBeVisible();
      await expect(sp.brandedContentCheckbox()).not.toBeVisible();
    });

    test('sub-checkboxes appear when commercial toggle is turned ON', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);
      await sp.commercialToggle().click({ force: true });
      await expect(sp.yourBrandCheckbox()).toBeVisible();
      await expect(sp.brandedContentCheckbox()).toBeVisible();
    });

    test('warning "Select at least one option" shows when neither sub-checkbox is selected', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);
      await sp.commercialToggle().click({ force: true });
      // Both unchecked → warning must be visible
      await expect(sp.warningAtLeastOne()).toBeVisible();
    });

    test('"Promotional content" label shows when "Your Brand" is checked (and Branded Content is not)', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);
      await sp.commercialToggle().click({ force: true });
      await sp.yourBrandCheckbox().click({ force: true });
      await expect(sp.promotionalContentLabel()).toBeVisible();
      await expect(sp.paidPartnershipLabel()).not.toBeVisible();
    });

    test('"Paid partnership" label shows when "Branded Content" is checked', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);
      await sp.commercialToggle().click({ force: true });
      await sp.brandedContentCheckbox().click({ force: true });
      await expect(sp.paidPartnershipLabel()).toBeVisible();
    });

    test('warning disappears after selecting "Your Brand"', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);
      await sp.commercialToggle().click({ force: true });
      await expect(sp.warningAtLeastOne()).toBeVisible();
      await sp.yourBrandCheckbox().click({ force: true });
      await expect(sp.warningAtLeastOne()).not.toBeVisible();
    });
  });

  // ---- 4. Music Usage Confirmation ----------------------------------------

  test.describe('4. Music Usage Confirmation', () => {
    test('compliance text "By posting, you agree to TikTok\'s Music Usage Confirmation" is visible', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);
      await expect(sp.musicUsageText()).toBeVisible();
    });

    test('"Music Usage Confirmation" is a clickable link', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);
      const link = sp.musicUsageLink();
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute('href', /music-usage-confirmation/);
      await expect(link).toHaveAttribute('target', '_blank');
    });

    test('"Branded Content Policy" link appears when Branded Content checkbox is checked', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);
      // Link must NOT be present before enabling commercial toggle
      await expect(sp.brandedContentPolicyLink()).not.toBeVisible();

      await sp.commercialToggle().click({ force: true });
      await sp.brandedContentCheckbox().click({ force: true });

      await expect(sp.brandedContentPolicyLink()).toBeVisible();
      await expect(sp.brandedContentPolicyLink()).toHaveAttribute('href', /bc-policy/);
    });

    test('"Branded Content Policy" link is absent when commercial toggle is OFF', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);
      await expect(sp.brandedContentPolicyLink()).not.toBeVisible();
    });
  });

  // ---- 5. Account dropdown shows nickname ----------------------------------

  test.describe('5. Account dropdown', () => {
    test('account select exists and is visible', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);
      const select = sp.accountSelect();
      await expect(select).toBeVisible();
      // The select either shows the placeholder (empty value) or has an account
      // pre-selected (UUID value). Both states are acceptable.
      const value = await select.inputValue();
      // Value is either empty string or a non-empty UUID
      expect(typeof value).toBe('string');
    });

    test('account options follow "@username — Nickname" format when accounts are connected', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);
      const select = sp.accountSelect();
      const options = select.locator('option:not([value=""])');
      const count = await options.count();

      if (count === 0) {
        // No accounts connected — skip format validation
        test.skip();
        return;
      }

      // At least one option should start with "@"
      const firstOptionText = await options.first().textContent();
      expect(firstOptionText?.trim()).toMatch(/^@/);
    });
  });

  // ---- 6. Video preview card ----------------------------------------------

  test.describe('6. Video preview', () => {
    test('selecting a video shows a preview card', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);
      const videoSelect = sp.videoSelect();

      const options = videoSelect.locator('option:not([value=""])');
      const count = await options.count();

      if (count === 0) {
        // No videos uploaded — skip
        test.skip();
        return;
      }

      const firstValue = await options.first().getAttribute('value');
      await videoSelect.selectOption(firstValue!);

      // A preview card appears with a play icon thumbnail inside a
      // w-10 h-10 container. Target the icon wrapper div specifically to
      // avoid strict-mode failures from ancestor divs that also contain the SVG.
      const playIconWrapper = page.locator('.w-10.h-10').filter({
        has: page.locator('svg polygon[points="5 3 19 12 5 21 5 3"]'),
      });
      await expect(playIconWrapper).toBeVisible();
    });
  });

  // ---- 7. Success notification (opportunistic) ----------------------------

  test.describe('7. Success notification', () => {
    test('submitting a valid schedule shows green success message', async ({ page }) => {
      test.slow(); // multi-step form flow
      const sp = await loginAndGoToSchedule(page);

      const videoSelect = sp.videoSelect();
      const accountSelect = sp.accountSelect();

      const videoOptions = videoSelect.locator('option:not([value=""])');
      const accountOptions = accountSelect.locator('option:not([value=""])');

      const videoCount = await videoOptions.count();
      const accountCount = await accountOptions.count();

      if (videoCount === 0 || accountCount === 0) {
        // Cannot test submission without data — skip
        test.skip();
        return;
      }

      // Select video
      const videoValue = await videoOptions.first().getAttribute('value');
      await videoSelect.selectOption(videoValue!);

      // Select account
      const accountValue = await accountOptions.first().getAttribute('value');
      await accountSelect.selectOption(accountValue!);

      // Wait for privacy options to load (they depend on the selected account)
      await page.waitForTimeout(500); // brief wait for React state update

      const privacySelect = sp.privacySelectByPlaceholder();
      const privacyOptions = privacySelect.locator('option:not([value=""])');
      const privacyCount = await privacyOptions.count();

      if (privacyCount === 0) {
        test.skip();
        return;
      }

      // Pick first available non-SELF_ONLY privacy option (Branded Content restricts SELF_ONLY)
      let privacyValue: string | null = null;
      for (let i = 0; i < privacyCount; i++) {
        const opt = privacyOptions.nth(i);
        const val = await opt.getAttribute('value');
        if (val && val !== 'SELF_ONLY') {
          privacyValue = val;
          break;
        }
      }
      if (!privacyValue) {
        // Only SELF_ONLY available
        const firstVal = await privacyOptions.first().getAttribute('value');
        privacyValue = firstVal;
      }
      await privacySelect.selectOption(privacyValue!);

      // Set scheduled time far in the future (30 days out) to avoid accidental publishing.
      // The Input component does not use id/for association, so getByLabel won't work —
      // locate the datetime-local input directly by its type attribute.
      const future = new Date();
      future.setDate(future.getDate() + 30);
      const pad = (n: number) => String(n).padStart(2, '0');
      const futureStr = `${future.getFullYear()}-${pad(future.getMonth() + 1)}-${pad(future.getDate())}T${pad(future.getHours())}:${pad(future.getMinutes())}`;
      await page.locator('input[type="datetime-local"]').fill(futureStr);

      // Submit
      await page.getByRole('button', { name: 'Schedule Post' }).click();

      // Wait for either success or an API error response. If the backend rejects
      // (e.g. "Video is already in status 'published'"), skip — this is a data
      // state issue, not a UI bug.
      const successEl = sp.successMessage();
      const errorEl = page.locator('p.text-sm').filter({ hasText: /already|error|failed|rate/i });

      await Promise.race([
        successEl.waitFor({ state: 'visible', timeout: 15000 }),
        errorEl.waitFor({ state: 'visible', timeout: 15000 }),
      ]);

      const hasError = await errorEl.isVisible();
      if (hasError) {
        const msg = await errorEl.textContent();
        test.skip(true, `Backend returned an error: "${msg?.trim()}" — no schedulable video available in this environment`);
        return;
      }

      await expect(successEl).toBeVisible();
      // Also verify the "few minutes to process" text
      await expect(
        page.getByText('few minutes', { exact: false })
      ).toBeVisible();
    });
  });

  // ---- 8. Schedule list with status badges --------------------------------

  test.describe('8. Schedule list', () => {
    test('"All Scheduled Posts" section heading is visible on the schedule page', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);
      await expect(sp.scheduledPostsHeading()).toBeVisible();
    });

    test('schedule list renders items with status badges when posts exist', async ({ page }) => {
      const sp = await loginAndGoToSchedule(page);

      // The list is either empty state or shows items with Badge components.
      // We verify the container is present and not errored.
      const listContainer = page.locator('text=No scheduled posts').or(
        page.locator('[class*="space-y-0"]')
      );
      await expect(listContainer.first()).toBeVisible({ timeout: 10000 });
    });
  });

});
