import { type Page, expect } from '@playwright/test';

export const API_BASE = 'http://127.0.0.1:4000';

export async function resetDatabase(page: Page) {
  const response = await page.request.post(`${API_BASE}/api/test/reset`);
  expect(response.ok()).toBe(true);
}

export async function loginAs(page: Page, user: 'alice' | 'bob' = 'alice') {
  // Use the test login endpoint to set session cookie
  const response = await page.request.post(`${API_BASE}/api/test/login?user=${user}`);
  expect(response.ok()).toBe(true);

  // Set the cookie directly in browser context
  const token = user === 'bob' ? 'bob-token' : 'alice-token';
  await page.context().addCookies([
    {
      name: 'devdesk_session',
      value: token,
      domain: 'localhost',
      path: '/',
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);
}

export async function clearSession(page: Page) {
  await page.context().clearCookies();
}
