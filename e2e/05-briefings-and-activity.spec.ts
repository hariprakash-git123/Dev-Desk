import { test, expect } from '@playwright/test';
import { resetDatabase, loginAs } from './helpers';

test.describe('Briefings and activity feed', () => {
  test.beforeEach(async ({ page }) => {
    await resetDatabase(page);
    await loginAs(page, 'alice');
  });

  test('generates an on-demand briefing and verifies activity events', async ({ page }) => {
    // 1. Visit Briefing page
    await page.goto('/briefing');
    await expect(page.getByRole('heading', { name: 'Briefing' })).toBeVisible();
    await expect(page.getByText('0 of 3 used today')).toBeVisible();

    // 2. Generate briefing
    const generateBtn = page.getByRole('button', { name: /Generate briefing/ });
    await expect(generateBtn).toBeVisible();
    await generateBtn.click();

    // Briefing appears with preview badge and facts
    await expect(page.getByText('Preview — not AI-written')).toBeVisible();
    await expect(page.getByText('1 of 3 used today')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open in DevDesk' }).first()).toBeVisible();

    // 3. Visit Activity feed
    await page.goto('/activity');
    await expect(page.getByRole('heading', { name: 'Activity' })).toBeVisible();

    // Create a task to generate an activity event
    await page.goto('/projects');
    await page.getByRole('button', { name: 'Create your first project' }).click();
    await page.getByLabel('Project name').fill('Billing Service');
    await page.getByRole('button', { name: 'Create project' }).click();

    // Check activity feed for the created project
    await page.goto('/activity');
    await expect(page.getByText('Created project Billing Service')).toBeVisible();
  });
});
