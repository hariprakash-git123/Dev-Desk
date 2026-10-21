import { test, expect } from '@playwright/test';
import { resetDatabase, clearSession } from './helpers';

test.describe('Authentication and sign-in gates', () => {
  test.beforeEach(async ({ page }) => {
    await resetDatabase(page);
    await clearSession(page);
  });

  test('shows sign-in gates for unauthenticated users', async ({ page }) => {
    // Visit Projects
    await page.goto('/projects');
    await expect(page.getByText('Sign in to see your projects')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Go to Settings to sign in' })).toBeVisible();

    // Visit Tasks
    await page.goto('/tasks');
    await expect(page.getByText('Sign in to see your tasks')).toBeVisible();

    // Visit Monitoring
    await page.goto('/monitoring');
    await expect(page.getByText('Sign in to see your monitored sites')).toBeVisible();

    // Visit Briefing
    await page.goto('/briefing');
    await expect(page.getByText('Sign in to see your briefing')).toBeVisible();

    // Visit Activity
    await page.goto('/activity');
    await expect(page.getByText('Sign in to see your activity')).toBeVisible();

    // Sidebar shows Not signed in
    await expect(page.getByRole('complementary').getByText('Not signed in')).toBeVisible();
  });

  test('completes GitHub OAuth sign-in flow and signs out', async ({ page }) => {
    // Go to settings
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();

    // Click Sign in with GitHub
    const signInButton = page.getByRole('link', { name: 'Sign in with GitHub' });
    await expect(signInButton).toBeVisible();
    await signInButton.click();

    // OAuth redirects through callback and lands on Today dashboard
    await expect(page).toHaveURL('/');
    await expect(page.getByText('Signed in as Alice Developer')).toBeVisible();

    // Navigating back to Settings shows signed-in user and sign-out button
    await page.goto('/settings');
    await expect(page.getByText('Signed in with GitHub as @alice')).toBeVisible();

    // Sign out
    const signOutBtn = page.getByRole('button', { name: 'Sign out' });
    await expect(signOutBtn).toBeVisible();
    await signOutBtn.click();

    // Verified signed out
    await expect(page.getByRole('complementary').getByText('Not signed in')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in with GitHub' })).toBeVisible();
  });
});
