/**
 * Text rules shared by the fact builder and the validator. Facts are written
 * with these rules, and summaries are checked with them, so a sentence the
 * server wrote always passes and an unsupported one is caught the same way.
 */

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
const MONTH_ALT = MONTHS.map((month) => `${month}|${month.slice(0, 3)}`).join('|');
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const RELATIVE = [
  'today',
  'tonight',
  'yesterday',
  'tomorrow',
  'this week',
  'next week',
  'last week',
];

const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/g;
const TIME = /\b\d{1,2}:\d{2}\b/g;
const MONTH_DAY = new RegExp(`\\b(?:${MONTH_ALT})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`, 'gi');
const DAY_MONTH = new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTH_ALT})\\b`, 'gi');
const WEEKDAY = new RegExp(`\\b(?:${WEEKDAYS.join('|')})\\b`, 'gi');
const RELATIVE_DAY = new RegExp(`\\b(?:${RELATIVE.join('|')})\\b`, 'gi');

const NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  dozen: 12,
  hundred: 100,
};
const NUMBER_WORD = new RegExp(`\\b(?:${Object.keys(NUMBER_WORDS).join('|')})\\b`, 'gi');

/**
 * Words that state a status or draw a conclusion. A summary may use one only
 * when a fact it cites carries it. The last group are judgements no fact ever
 * carries, so a summary can never add them.
 */
export const STATUS_WORDS = [
  'down',
  'outage',
  'incident',
  'failing',
  'failed',
  'failure',
  'recovered',
  'resolved',
  'back up',
  'overdue',
  'late',
  'behind',
  'due',
  'stale',
  'unknown',
  'paused',
  'completed',
  'done',
  'finished',
  'active',
  'on hold',
  // Judgements with no supporting fact type:
  'blocked',
  'at risk',
  'risky',
  'critical',
  'urgent',
  'broken',
  'slipping',
  'delayed',
  'healthy',
  'stable',
  'on track',
  'emergency',
] as const;
const STATUS_PATTERN = new RegExp(
  `\\b(?:${[...STATUS_WORDS].sort((a, b) => b.length - a.length).join('|')})\\b`,
  'gi',
);

/** Date and time expressions, lower-cased, so "Oct 13" and "13 October" compare equal. */
export function extractDates(text: string): string[] {
  const found = new Set<string>();
  for (const pattern of [ISO_DATE, TIME, WEEKDAY, RELATIVE_DAY]) {
    for (const match of text.matchAll(pattern)) found.add(match[0].toLowerCase());
  }
  for (const pattern of [MONTH_DAY, DAY_MONTH]) {
    for (const match of text.matchAll(pattern)) found.add(normaliseMonthDay(match[0]));
  }
  return [...found];
}

function normaliseMonthDay(value: string): string {
  const lower = value.toLowerCase().replace(/\./g, '');
  const day = Number(/\d{1,2}/.exec(lower)?.[0]);
  const month = MONTHS.findIndex((name) => lower.includes(name.slice(0, 3)));
  return `month-day:${month + 1}-${day}`;
}

/** Text with dates and times removed, so their digits are not read as other numbers. */
function withoutDates(text: string): string {
  let result = text;
  for (const pattern of [ISO_DATE, TIME, MONTH_DAY, DAY_MONTH])
    result = result.replace(pattern, ' ');
  return result;
}

/** Every number stated in digits or words. */
export function extractNumbers(text: string): number[] {
  const plain = withoutDates(text);
  const found = new Set<number>();
  for (const match of plain.matchAll(/\d+(?:[.,]\d+)?/g)) {
    found.add(Number(match[0].replace(',', '.')));
  }
  for (const match of plain.matchAll(NUMBER_WORD)) {
    found.add(NUMBER_WORDS[match[0].toLowerCase()]!);
  }
  return [...found];
}

export function extractStatuses(text: string): string[] {
  return [...new Set([...text.matchAll(STATUS_PATTERN)].map((match) => match[0].toLowerCase()))];
}

/** Text in curly or straight double quotes. */
export function extractQuoted(text: string): string[] {
  return [...text.matchAll(/[“"]([^”"]{2,})[”"]/g)].map((match) => match[1]!.trim());
}

/** Every way a calendar date may be written, relative to the viewer's today. */
export function dateForms(isoDate: string, today: string): string[] {
  const date = new Date(`${isoDate}T00:00:00Z`);
  const forms = [
    isoDate,
    WEEKDAYS[date.getUTCDay()]!,
    `month-day:${date.getUTCMonth() + 1}-${date.getUTCDate()}`,
  ];
  const days = Math.round((date.getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86_400_000);
  if (days === 0) forms.push('today', 'tonight');
  if (days === -1) forms.push('yesterday');
  if (days === 1) forms.push('tomorrow');
  if (days >= -7 && days <= 0) forms.push('this week', 'last week');
  if (days >= 0 && days <= 7) forms.push('this week', 'next week');
  return forms;
}

/**
 * Characters and patterns a summary may not contain: links, markup and line
 * breaks. Model text is shown as plain text and every link comes from the
 * server, so none of these has a legitimate use.
 */
const FORBIDDEN = [
  { pattern: /https?:\/\/|www\./i, reason: 'url' },
  { pattern: /[\w.+-]+@[\w-]+\.[\w.-]+/, reason: 'email' },
  { pattern: /[<>`[\]{}|]|\*\*|__|\]\(/, reason: 'markup' },
  { pattern: /[\r\n]/, reason: 'line_break' },
] as const;

export function forbiddenContent(text: string): string | null {
  return FORBIDDEN.find(({ pattern }) => pattern.test(text))?.reason ?? null;
}

/**
 * Makes record text safe to quote in a fact: one line, no markup characters,
 * bounded length. Titles come from users and from GitHub, so they are data
 * and are never allowed to shape how a fact reads.
 */
export function cleanTitle(value: string, max = 80): string {
  const flat = value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[<>`[\]{}|*_“”"]/g, ' ')
    .replace(/https?:\/\/\S+|www\.\S+/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat || 'untitled';
}

/** Bare domain names, which a summary may repeat only when a cited fact contains them. */
export function extractDomains(text: string): string[] {
  return [
    ...text.matchAll(
      /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|dev|app|co|ai|xyz|info|me|site|tech)\b/gi,
    ),
  ].map((match) => match[0].toLowerCase());
}
