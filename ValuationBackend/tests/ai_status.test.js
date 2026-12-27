// The office must be told when Google stops Gouru AI — also when the paid credit is finished (HTTP 402)
const mockNotify = jest.fn(() => Promise.resolve());
jest.mock('../services/notify', () => ({ notify: mockNotify }));

const FREE_LIMIT = '{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details.","status":"RESOURCE_EXHAUSTED"}}';
let ai;
beforeEach(() => { jest.resetModules(); mockNotify.mockClear(); ai = require('../services/aiStatus'); });

test('credit finished (402): admins are told once and engineers get a clear message', () => {
  ai.note(402, 'Payment Required');
  ai.note(402, 'Payment Required');
  expect(ai.status()).toMatchObject({ ok: false, problem: 'quota', credit: true });
  expect(mockNotify).toHaveBeenCalledTimes(1);
  expect(mockNotify.mock.calls[0][0]).toMatchObject({ to: 'ADMIN', priority: 'urgent', title: 'Gouru AI credit finished' });
  expect(ai.failMessage('busy')).toMatch(/office has been told/);
});

test('a 429 that names the prepaid credit counts as credit finished', () => {
  ai.note(429, 'Your prepayment credits are depleted.');
  expect(ai.status().credit).toBe(true);
});

test('the ordinary limit stays a limit, and does not hide a later credit warning', () => {
  ai.note(429, FREE_LIMIT);
  expect(ai.status()).toMatchObject({ problem: 'quota', credit: false });
  ai.note(402, '');
  expect(mockNotify.mock.calls.map((c) => c[0].title)).toEqual(['Gouru AI limit reached', 'Gouru AI credit finished']);
});

test('a refused key still warns; a busy server does not', () => {
  ai.note(503, 'overloaded');
  ai.note(429, 'Too many requests');
  expect(ai.status().ok).toBe(true);
  ai.note(403, 'denied');
  expect(ai.status().problem).toBe('key');
});

test('everything clears as soon as Google answers again', async () => {
  ai.note(402, '');
  await new Promise((r) => setTimeout(r, 5));
  ai.note(200);
  expect(ai.status()).toMatchObject({ ok: true, credit: false });
  expect(ai.failMessage('busy')).toBe('busy');
});

test('with no credit the app asks Google once, not every model again and again', async () => {
  process.env.GEMINI_API_KEY = 'test-key';
  const real = global.fetch;
  global.fetch = jest.fn(async () => ({ ok: false, status: 402, text: async () => 'Payment Required' }));
  try {
    const { config } = require('../config/env');
    config.GEMINI_API_KEY = 'test-key'; config.GEMINI_ENABLED = true;
    const out = await require('../services/aiJson').askJson('hi', []);
    expect(out).toBeNull();
    expect(global.fetch).toHaveBeenCalledTimes(1);
  } finally { global.fetch = real; }
});
