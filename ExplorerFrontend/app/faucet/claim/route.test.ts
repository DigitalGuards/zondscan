jest.mock('server-only', () => ({}));

import { GET, POST } from './route';
import { NextRequest } from 'next/server';
import { isRecord } from '../../lib/guards';

async function readJsonRecord(response: Response): Promise<Record<string, unknown>> {
  const payload: unknown = await response.json();
  if (!isRecord(payload)) {
    throw new Error('Expected JSON object response');
  }
  return payload;
}

describe('public faucet runtime status', () => {
  const original = { ...process.env };
  beforeEach(() => {
    process.env.FAUCET_SEED = 'private-seed-sentinel';
    process.env.DATABASE_URL = 'mongodb://private-database.invalid';
    process.env.FAUCET_RPC_URL = 'https://private-rpc.invalid';
    process.env.TURNSTILE_SECRET = 'private-secret-sentinel';
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = 'runtime-key-first';
    process.env.FAUCET_DRIP_QUANTA = '10';
    process.env.FAUCET_COOLDOWN_HOURS = '24';
  });
  afterEach(() => {
    process.env = { ...original };
  });

  it.each([null, [], false, { address: {} }, { address: 'bad', turnstileToken: 42 }])(
    'rejects malformed request %p before captcha, storage, or signing',
    async (body) => {
      const request = new NextRequest('https://explorer.invalid/faucet/claim', {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json' },
      });
      const result = await POST(request);
      expect(result.status).toBe(400);
      expect(await result.json()).toEqual({ error: 'Invalid request body.' });
    }
  );

  it('serializes only explicitly allowed public fields with no caching', async () => {
    const response = GET();
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({
      configured: true,
      captchaEnabled: true,
      turnstileSiteKey: 'runtime-key-first',
      dripQuanta: '10',
      cooldownHours: 24,
    });
  });

  it('reads changed runtime keys on every request after the module is loaded', async () => {
    expect((await readJsonRecord(GET())).turnstileSiteKey).toBe('runtime-key-first');
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = 'runtime-key-second';
    expect((await readJsonRecord(GET())).turnstileSiteKey).toBe('runtime-key-second');
  });

  it.each(['', 'invalid key', '<script>'])(
    'returns null for an unavailable public key %p',
    async (key) => {
      process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = key;
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const result = await readJsonRecord(GET());
        expect(result.turnstileSiteKey).toBeNull();
        expect(result.captchaEnabled).toBe(Boolean(key));
      } finally {
        warn.mockRestore();
      }
    }
  );
});
