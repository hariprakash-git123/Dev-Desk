import { test, expect } from '@playwright/test';
import { resetDatabase, loginAs } from './helpers';

test.describe('Website monitoring and SSRF guard', () => {
  test.beforeEach(async ({ page }) => {
    await resetDatabase(page);
    await loginAs(page, 'alice');
  });

  test('blocks private addresses with SSRF guard and creates valid public monitor', async ({
    page,
  }) => {
    await page.goto('/monitoring');
    await expect(page.getByRole('heading', { name: 'Monitoring' })).toBeVisible();

    // 1. Attempt non-standard port
    await page.getByLabel('Name').fill('Local Dev Server');
    await page.getByLabel('URL').fill('http://127.0.0.1:8080');
    await page.getByRole('button', { name: 'Add site' }).click();
    await expect(page.getByText('Only ports 80 and 443 can be monitored.')).toBeVisible();

    // 2. Attempt SSRF with loopback address
    await page.getByLabel('URL').fill('http://127.0.0.1');
    await page.getByRole('button', { name: 'Add site' }).click();
    await expect(
      page.getByText('Local and private network addresses cannot be monitored.'),
    ).toBeVisible();

    // 3. Attempt SSRF with AWS metadata address
    await page.getByLabel('URL').fill('http://169.254.169.254');
    await page.getByRole('button', { name: 'Add site' }).click();
    await expect(
      page.getByText('Local and private network addresses cannot be monitored.'),
    ).toBeVisible();

    // 4. Add a valid public URL
    await page.getByLabel('Name').fill('Public Docs');
    await page.getByLabel('URL').fill('https://example.com');
    await page.getByRole('button', { name: 'Add site' }).click();

    // Monitor is added and visible in list
    await expect(page.getByText('Public Docs')).toBeVisible();
    await expect(page.getByText('https://example.com')).toBeVisible();

    // 5. Click site to view details
    await page.getByText('Public Docs').click();
    await expect(page.getByRole('heading', { name: 'Public Docs' })).toBeVisible();

    // 6. Trigger "Check now"
    const checkNowBtn = page.getByRole('button', { name: /Check now/ });
    await expect(checkNowBtn).toBeVisible();
    await checkNowBtn.click();

    // Should report uptime and status
    await expect(page.getByText('100.0%')).toBeVisible();
    await expect(page.getByText('115 ms').first()).toBeVisible();

    // 7. Test pause / resume
    const pauseBtn = page.getByRole('button', { name: 'Pause checks' });
    await expect(pauseBtn).toBeVisible();
    await pauseBtn.click();

    await expect(page.getByRole('button', { name: 'Resume checks' })).toBeVisible();
    await expect(page.getByText('Paused').first()).toBeVisible();
  });
});
