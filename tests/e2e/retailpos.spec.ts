import { test, expect } from '@playwright/test';

test.describe('RetailPOS Enterprise UI Smoke & Responsiveness', () => {
  test('renders Email OTP login without phone field and switches EN <-> Tamil', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Email OTP|மின்னஞ்சல் OTP/i })).toBeVisible();
    await expect(page.locator('input[type="email"]')).toBeVisible();
    await expect(page.locator('input[type="tel"]')).toHaveCount(0);

    // Switch to Tamil
    await page.getByRole('button', { name: /தமிழ்/ }).click();
    await expect(page.getByText(/மின்னஞ்சல் OTP/)).toBeVisible();

    // Switch back to English
    await page.getByRole('button', { name: /^EN$/ }).click();
    await expect(page.getByText(/Sign in with Email OTP/)).toBeVisible();
  });

  test('toggles dark mode cleanly', async ({ page }) => {
    await page.goto('/');
    const btn = page.getByRole('button', { name: /Toggle theme/i });
    await btn.click();
    const isDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
    expect(isDark).toBe(true);
  });

  test('rejects malformed email on login form', async ({ page }) => {
    await page.goto('/');
    await page.locator('input[type="email"]').fill('not-an-email');
    await page.getByRole('button', { name: /Send OTP/i }).click();
    // HTML5 email validation prevents advancing to OTP screen
    await expect(page.locator('input[inputmode="numeric"]')).toHaveCount(0);
  });
});
