import { describe, expect, it } from 'vitest';
import { createMonitorSchema, createTaskSchema, isObviouslyInternalHost } from './index';

const monitor = (url: string) =>
  createMonitorSchema.safeParse({ name: 'Site', url, projectId: null, intervalSeconds: 300 });

describe('createMonitorSchema', () => {
  it('accepts a public https URL', () => {
    expect(monitor('https://example.com/health').success).toBe(true);
  });

  it.each([
    'http://localhost:80',
    'http://127.0.0.1',
    'http://10.0.0.1',
    'http://172.16.5.4',
    'http://192.168.1.1',
    'http://169.254.169.254/latest/meta-data',
    'http://100.64.0.1',
    'http://[::1]',
    'http://[fd00::1]',
    'http://[fe80::1]',
    'http://[::ffff:127.0.0.1]',
    'http://2130706433',
    'http://0x7f000001',
    'http://printer.local',
    'http://metadata.google.internal',
  ])('rejects internal address %s', (url) => {
    expect(monitor(url).success).toBe(false);
  });

  it.each(['ftp://example.com', 'file:///etc/passwd', 'javascript:alert(1)', 'example.com'])(
    'rejects non-http input %s',
    (url) => {
      expect(monitor(url).success).toBe(false);
    },
  );

  it('rejects credentials and unusual ports', () => {
    expect(monitor('https://user:pass@example.com').success).toBe(false);
    expect(monitor('https://example.com:8443').success).toBe(false);
  });

  it('rejects an interval shorter than five minutes', () => {
    const result = createMonitorSchema.safeParse({
      name: 'Site',
      url: 'https://example.com',
      projectId: null,
      intervalSeconds: 60,
    });
    expect(result.success).toBe(false);
  });
});

describe('isObviouslyInternalHost', () => {
  it('lets ordinary public hosts through', () => {
    expect(isObviouslyInternalHost('example.com')).toBe(false);
    expect(isObviouslyInternalHost('8.8.8.8')).toBe(false);
    expect(isObviouslyInternalHost('172.32.0.1')).toBe(false);
  });
});

describe('createTaskSchema', () => {
  const base = { projectId: 'p1', repositoryId: null, priority: 'medium', dueAt: null };

  it('trims the title and accepts a valid task', () => {
    const result = createTaskSchema.safeParse({ ...base, title: '  Ship it  ' });
    expect(result.success && result.data.title).toBe('Ship it');
  });

  it('rejects an empty title and a malformed date', () => {
    expect(createTaskSchema.safeParse({ ...base, title: '   ' }).success).toBe(false);
    expect(createTaskSchema.safeParse({ ...base, title: 'A', dueAt: 'tomorrow' }).success).toBe(
      false,
    );
  });
});
