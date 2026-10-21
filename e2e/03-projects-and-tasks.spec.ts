import { test, expect } from '@playwright/test';
import { resetDatabase, loginAs } from './helpers';

test.describe('Projects and tasks management', () => {
  test.beforeEach(async ({ page }) => {
    await resetDatabase(page);
    await loginAs(page, 'alice');
  });

  test('creates a project, adds tasks, updates status, filters and searches', async ({ page }) => {
    // 1. Visit Projects and create a new project
    await page.goto('/projects');
    await expect(page.getByText('No projects yet')).toBeVisible();

    await page.getByRole('button', { name: 'Create your first project' }).click();
    await page.getByLabel('Project name').fill('Core Platform');
    await page.getByLabel('Description (optional)').fill('Main platform redesign and features');
    await page.getByRole('button', { name: 'Create project' }).click();

    // Navigates to project details page
    await expect(page.getByRole('heading', { name: 'Core Platform' })).toBeVisible();
    await expect(page.getByText('Main platform redesign and features')).toBeVisible();

    // 2. Visit Tasks page
    await page.goto('/tasks');
    await expect(page.getByRole('heading', { name: 'Tasks' })).toBeVisible();

    // Add first task using placeholder to avoid collision with Search tasks
    await page.getByPlaceholder('What needs doing?').fill('Implement OAuth state verification');
    await page.getByLabel('Priority').selectOption('high');
    await page.getByRole('button', { name: 'Add task' }).click();

    await expect(page.getByText('Implement OAuth state verification')).toBeVisible();
    await expect(page.getByText('High priority')).toBeVisible();

    // Add second task
    await page.getByPlaceholder('What needs doing?').fill('Write Playwright browser tests');
    await page.getByLabel('Priority').selectOption('medium');
    await page.getByRole('button', { name: 'Add task' }).click();

    await expect(page.getByText('Write Playwright browser tests')).toBeVisible();

    // 3. Mark the first task as Done using its status dropdown
    const statusSelect = page.getByLabel('Status of "Implement OAuth state verification"');
    await statusSelect.selectOption('done');

    // 4. Test filtering by status
    const filterSelect = page.getByLabel('Filter by status');

    // Filter "Open tasks" -> only "Write Playwright browser tests" should be shown
    await filterSelect.selectOption('open');
    await expect(page.getByText('Write Playwright browser tests')).toBeVisible();
    await expect(page.getByText('Implement OAuth state verification')).not.toBeVisible();

    // Filter "Done" -> only "Implement OAuth state verification" should be shown
    await filterSelect.selectOption('done');
    await expect(page.getByText('Implement OAuth state verification')).toBeVisible();
    await expect(page.getByText('Write Playwright browser tests')).not.toBeVisible();

    // Filter "All tasks" -> both shown
    await filterSelect.selectOption('all');
    await expect(page.getByText('Implement OAuth state verification')).toBeVisible();
    await expect(page.getByText('Write Playwright browser tests')).toBeVisible();

    // 5. Test search input
    const searchInput = page.getByPlaceholder('Search tasks');
    await searchInput.fill('OAuth');
    await expect(page.getByText('Implement OAuth state verification')).toBeVisible();
    await expect(page.getByText('Write Playwright browser tests')).not.toBeVisible();

    await searchInput.fill('');
    await expect(page.getByText('Write Playwright browser tests')).toBeVisible();

    // 6. Visit Today dashboard
    await page.goto('/');
    await expect(page.getByText('Core Platform')).toBeVisible();
  });
});
