import { test, expect } from '@playwright/test';
import { resetDatabase, loginAs } from './helpers';

test.describe('Repository tracking and GitHub integration', () => {
  test.beforeEach(async ({ page }) => {
    await resetDatabase(page);
    await loginAs(page, 'alice');
  });

  test('tracks a repository, inspects details, and untracks', async ({ page }) => {
    // Repositories initially empty
    await page.goto('/repositories');
    await expect(page.getByText('No repositories tracked yet')).toBeVisible();

    // Go to Settings to track a repository
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
    await expect(page.getByText('alice/devdesk')).toBeVisible();

    // Click Track on alice/devdesk
    const trackBtn = page.getByRole('button', { name: 'Track alice/devdesk' });
    await expect(trackBtn).toBeVisible();
    await trackBtn.click();

    // Button should now show Stop tracking
    await expect(page.getByRole('button', { name: 'Stop tracking alice/devdesk' })).toBeVisible();

    // Visit Repositories page
    await page.goto('/repositories');
    await expect(page.getByText('No repositories tracked yet')).not.toBeVisible();
    await expect(page.getByRole('link', { name: /alice\/devdesk/ })).toBeVisible();

    // Click to view repository details
    await page.getByRole('link', { name: /alice\/devdesk/ }).click();
    await expect(page.getByText('Developer command center dashboard')).toBeVisible();
    await expect(page.getByText('Fix edge case in authentication handler')).toBeVisible();
    await expect(page.getByText('Implement safe URL checking policy')).toBeVisible();

    // Go back to Settings and Untrack
    await page.goto('/settings');
    const untrackBtn = page.getByRole('button', { name: 'Stop tracking alice/devdesk' });
    await untrackBtn.click();
    await expect(page.getByRole('button', { name: 'Track alice/devdesk' })).toBeVisible();

    // Repositories page is empty again
    await page.goto('/repositories');
    await expect(page.getByText('No repositories tracked yet')).toBeVisible();
  });
});
