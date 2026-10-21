import { test, expect } from '@playwright/test';
import { resetDatabase } from './helpers';

test.describe('Two-user data isolation and account deletion (Phase 7 acceptance)', () => {
  test('strictly isolates two user accounts in separate browser contexts, and validates account deletion', async ({
    browser,
  }) => {
    // 1. Prepare clean test database
    const initPage = await browser.newPage();
    await resetDatabase(initPage);
    await initPage.close();

    // 2. Browser Context 1: Alice
    const contextAlice = await browser.newContext();
    await contextAlice.addCookies([
      {
        name: 'devdesk_session',
        value: 'alice-token',
        domain: 'localhost',
        path: '/',
        httpOnly: true,
        sameSite: 'Lax',
      },
    ]);
    const pageAlice = await contextAlice.newPage();

    // Alice creates a project
    await pageAlice.goto('/projects');
    await expect(pageAlice.getByText('Signed in as Alice Developer')).toBeVisible();
    await pageAlice.getByRole('button', { name: 'Create your first project' }).click();
    await pageAlice.getByLabel('Project name').fill('Alice Secret Project');
    await pageAlice.getByRole('button', { name: 'Create project' }).click();
    await expect(pageAlice.getByRole('heading', { name: 'Alice Secret Project' })).toBeVisible();

    // Extract Alice's project URL
    const aliceProjectUrl = pageAlice.url();
    expect(aliceProjectUrl).toContain('/projects/');

    // Alice creates a task
    await pageAlice.goto('/tasks');
    await pageAlice.getByPlaceholder('What needs doing?').fill('Alice Confidential Task');
    await pageAlice.getByRole('button', { name: 'Add task' }).click();
    await expect(pageAlice.getByText('Alice Confidential Task')).toBeVisible();

    // Alice creates a monitor
    await pageAlice.goto('/monitoring');
    await pageAlice.getByLabel('Name').fill('Alice Monitor');
    await pageAlice.getByLabel('URL').fill('https://example.com/alice');
    await pageAlice.getByRole('button', { name: 'Add site' }).click();
    await expect(pageAlice.getByText('Alice Monitor')).toBeVisible();

    // 3. Browser Context 2: Bob (simulating a second separate user and browser)
    const contextBob = await browser.newContext();
    await contextBob.addCookies([
      {
        name: 'devdesk_session',
        value: 'bob-token',
        domain: 'localhost',
        path: '/',
        httpOnly: true,
        sameSite: 'Lax',
      },
    ]);
    const pageBob = await contextBob.newPage();

    // Bob visits Projects: must NOT see Alice's project
    await pageBob.goto('/projects');
    await expect(pageBob.getByText('Signed in as Bob Reviewer')).toBeVisible();
    await expect(pageBob.getByText('Alice Secret Project')).not.toBeVisible();
    await expect(pageBob.getByText('No projects yet')).toBeVisible();

    // Bob visits Tasks: must NOT see Alice's task
    await pageBob.goto('/tasks');
    await expect(pageBob.getByText('Alice Confidential Task')).not.toBeVisible();
    await expect(pageBob.getByText('Create a project first')).toBeVisible();

    // Bob visits Monitoring: must NOT see Alice's monitor
    await pageBob.goto('/monitoring');
    await expect(pageBob.getByText('Alice Monitor')).not.toBeVisible();
    await expect(pageBob.getByText('No sites monitored yet')).toBeVisible();

    // Bob tries to directly navigate to Alice's project URL: receives Not Found, no data leak
    await pageBob.goto(aliceProjectUrl);
    await expect(pageBob.getByText('This could not be loaded')).toBeVisible();
    await expect(pageBob.getByText('Project not found')).toBeVisible();
    await expect(pageBob.getByText('Alice Secret Project')).not.toBeVisible();

    // 4. Alice deletes her account
    await pageAlice.goto('/settings');
    await expect(pageAlice.getByRole('button', { name: 'Delete account' })).toBeVisible();
    await pageAlice.getByRole('button', { name: 'Delete account' }).click();

    // Confirm deletion
    const deleteEverythingBtn = pageAlice.getByRole('button', { name: 'Delete everything' });
    await expect(deleteEverythingBtn).toBeVisible();
    await deleteEverythingBtn.click();

    // Alice is logged out and session revoked
    await expect(pageAlice.getByRole('complementary').getByText('Not signed in')).toBeVisible();
    await expect(pageAlice.getByRole('link', { name: 'Sign in with GitHub' })).toBeVisible();

    // Visiting projects now shows sign-in gate
    await pageAlice.goto('/projects');
    await expect(pageAlice.getByText('Sign in to see your projects')).toBeVisible();

    // Bob's session remains unaffected
    await pageBob.goto('/settings');
    await expect(pageBob.getByText('Signed in as Bob Reviewer')).toBeVisible();

    // Cleanup
    await contextAlice.close();
    await contextBob.close();
  });
});
