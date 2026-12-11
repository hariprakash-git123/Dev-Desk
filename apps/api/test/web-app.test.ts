import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findWebDir, webAppRoutes } from '../src/web';

describe('serving the built web app', () => {
  let dir: string;
  let app: express.Express;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'devdesk-web-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>DevDesk</title>');
    writeFileSync(join(dir, 'assets', 'index-abc123.js'), 'console.log(1);');
    writeFileSync(join(dir, 'favicon.svg'), '<svg/>');

    app = express();
    app.use(webAppRoutes(dir));
    app.use((_req, res) => {
      res.status(404).json({ error: { code: 'not_found' } });
    });
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('serves index.html at the root without caching it', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(200);
    expect(res.text).toContain('<title>DevDesk</title>');
    expect(res.headers['cache-control']).toBe('no-cache');
  });

  it('serves index.html for client-side routes', async () => {
    const res = await request(app).get('/projects/123');
    expect(res.status).toBe(200);
    expect(res.text).toContain('<title>DevDesk</title>');
  });

  it('caches hashed assets for a year', async () => {
    const res = await request(app).get('/assets/index-abc123.js');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it('serves other public files without long caching', async () => {
    const res = await request(app).get('/favicon.svg');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-cache');
  });

  it('leaves unknown API paths and missing assets to the 404 handler', async () => {
    for (const path of ['/api', '/api/nothing-here', '/assets/missing.js']) {
      const res = await request(app).get(path);
      expect(res.status, path).toBe(404);
      expect(res.body.error.code, path).toBe('not_found');
    }
  });

  it('never answers a write with the page', async () => {
    const res = await request(app).post('/projects');
    expect(res.status).toBe(404);
  });

  it('finds the folder only once it has been built', () => {
    expect(findWebDir(dir)).toBe(dir);
    expect(findWebDir(join(dir, 'not-built'))).toBeNull();
  });
});
