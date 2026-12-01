/**
 * Brand copy tests: the rendered text of every page and component that names
 * the site.
 *
 * Default identity (ShorScan): the capture contains no `zond` in any letter
 * case, apart from the invisible legacy anchor aliases listed below, and
 * carries the configured name.
 *
 * Not renderable here (state-dependent text): orderbook/fund-flow.tsx error
 * and band-note copy, and the live pairing name inside getQrlConnect(), which
 * needs a browser window. The pairing name is tested through PAIRING_NAME;
 * fund-flow is covered by the source guard.
 */
import path from 'node:path';
import { pageFiles, withSiteEnv, type SiteEnv } from './siteIdentityCollect.fixture';

jest.setTimeout(240000);
jest.mock('server-only', () => ({}));
jest.mock('@qrlwallet/connect', () => ({ QRLConnect: function QRLConnect() {}, ConnectionStatus: {} }));
jest.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
}));

const appDir = path.resolve(__dirname, '..');

const RENDERED_PAGES = ['learn', 'api-explorer', 'faq'];

async function capture(env: SiteEnv) {
  const realFetch = global.fetch;
  global.fetch = () => Promise.reject(new Error('offline'));
  try {
    return await withSiteEnv(env, async () => {
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { createElement } = await import('react');
    const out: Record<string, string> = {};
    const render = (node: unknown): string =>
      renderToStaticMarkup(node as Parameters<typeof renderToStaticMarkup>[0]);
    const files = pageFiles().filter((file) => {
      const rel = path.relative(appDir, file).split(path.sep).join('/');
      return (
        !rel.includes('[') &&
        RENDERED_PAGES.some((p) => rel === `${p}/page.tsx` || rel.startsWith(`${p}/`))
      );
    });
    for (const file of files) {
      const rel = path.relative(appDir, file).split(path.sep).join('/');
      try {
        const mod = (await import(file)) as {
          default: (props: unknown) => unknown;
        };
        const element = await mod.default({
          params: Promise.resolve({}),
          searchParams: Promise.resolve({}),
        });
        out[`page:${rel}`] = render(element);
      } catch (error) {
        out[`page:${rel}`] = `ERROR: ${(error as Error).message}`;
      }
    }
    const { default: SiteHeader } = await import('../components/SiteHeader');
    const { default: AnimatedLogo } = await import('../components/AnimatedLogo');
    const { default: Footer } = await import('../components/Footer');
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
    const queryClient = new QueryClient();
    out['component:SiteHeader'] = render(
      createElement(QueryClientProvider, { client: queryClient }, createElement(SiteHeader)),
    );
    // Query garbage-collection timers would keep the jest process alive.
    queryClient.clear();
    out['component:AnimatedLogo'] = render(createElement(AnimatedLogo));
    out['component:Footer'] = render(createElement(Footer));
    const { articleSummaries } = await import('./brandCopy.fixture');
    out['learn:articles'] = JSON.stringify(articleSummaries());
    const strings = await import('./brandCopy.fixture').then((m) => m.translatedSiteStrings());
    out['translations'] = JSON.stringify(strings);
    return out;
    });
  } finally {
    global.fetch = realFetch;
  }
}

/**
 * `zond` mentions that stay in the default build on purpose: invisible alias
 * anchors so historical deep links continue to land on the right section.
 * Element ids and anchors follow the brand slug.
 */
const ALLOWED_DEFAULT_MENTIONS: readonly RegExp[] = [
  // Invisible alias anchors for old deep links (components/LegacyAnchor.tsx).
  /<span id=\\?"[a-z0-9-]*zondscan[a-z0-9-]*\\?" aria-hidden=\\?"true\\?" class=\\?"absolute/g,
];

describe('default identity (ShorScan)', () => {
  let out: Record<string, string>;
  beforeAll(async () => {
    out = await capture({});
  });

  it('mentions no zond outside the allowlist', () => {
    const offenders: string[] = [];
    for (const [key, text] of Object.entries(out)) {
      const stripped = ALLOWED_DEFAULT_MENTIONS.reduce((acc, re) => acc.replace(re, ''), text);
      for (const hit of stripped.match(/.{0,40}zond.{0,40}/gi) ?? []) {
        offenders.push(`${key}: ${hit}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('uses the default ShorScan name', () => {
    expect(out['component:Footer']).toContain('Shor<span class="text-accent">Scan</span>');
    expect(out['page:learn/page.tsx']).toContain('ShorScan');
    const strings = JSON.parse(out.translations) as Record<string, string>;
    expect(strings['es:0']).toBe('Inicio de ShorScan');
    expect(strings['zh:0']).toBe('ShorScan 首页');
    expect(strings.pairingName).toBe('ShorScan');
  });
});

describe('pairing name', () => {
  it('uses ShorScan for the default site name', async () => {
    const name = await withSiteEnv({}, async () => (await import('./site')).PAIRING_NAME);
    expect(name).toBe('ShorScan');
  });

  it('keeps the historical spelling for an explicit ZondScan override', async () => {
    const name = await withSiteEnv(
      { NEXT_PUBLIC_SITE_NAME: 'ZondScan' },
      async () => (await import('./site')).PAIRING_NAME,
    );
    expect(name).toBe('Zondscan');
  });
});
