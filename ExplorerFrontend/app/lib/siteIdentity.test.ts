/**
 * Site identity tests.
 *
 *  1. Default build (ShorScan on shorscan.com): every metadata, JSON-LD,
 *     sitemap, robots, manifest, security.txt and served OpenAPI output equals
 *     the pinned fixture (app/lib/__fixtures__/default-site-output.json) and
 *     mentions no zondscan or zond.
 *  2. Alternate build (TestScan on explorer.example): none of those outputs
 *     mention shorscan or zondscan, apart from the open-source repository link
 *     listed in ALLOWED_ALTERNATE_MENTIONS.
 *  3. Guard: no new hardcoded shorscan.com or zondscan.com in app/ source.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { withSiteEnv, type SiteEnv } from './siteIdentityCollect.fixture';

jest.setTimeout(120000);
jest.mock('server-only', () => ({}));
jest.mock('../address/[query]/address-view', () => ({ __esModule: true, default: () => null }));
jest.mock('../address/[query]/token-contract-view', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('../validators/validators-client', () => ({ __esModule: true, default: () => null }));

const fixture = JSON.parse(
  fs.readFileSync(path.join(__dirname, '__fixtures__/default-site-output.json'), 'utf8'),
) as Record<string, unknown>;

const DEFAULT_ORIGIN = 'https://shorscan.com';

async function collectOutputs(env: SiteEnv) {
  return withSiteEnv(env, async () => {
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { collectPageMetadata } = await import('./siteIdentityCollect.fixture');
    const { metadata } = await import('../layout');
    const { sharedMetadata } = await import('./seo/metaData');
    const { structuredData } = await import('./seo/structuredData');
    const { default: sitemap } = await import('../sitemap');
    const { renderRobotsTxt, renderSecurityTxt, renderManifest } = await import('./siteFiles');
    const { renderOpenApiSpec } = await import('./openapi');
    const { SITE_NAME, SITE_ORIGIN } = await import('./site');
    const { default: Footer } = await import('../components/Footer');
    const { GET: getSearch } = await import('../search/route');
    const { NextRequest } = await import('next/server');
    const identity = { origin: SITE_ORIGIN, name: SITE_NAME };
    const searchRedirect = getSearch(new NextRequest('http://localhost:3000/search?q=1')).headers.get(
      'location',
    );
    return {
      pages: await collectPageMetadata(),
      layoutMetadata: JSON.parse(JSON.stringify(metadata)) as unknown,
      sharedMetadata: JSON.parse(JSON.stringify(sharedMetadata)) as unknown,
      structuredData: JSON.parse(JSON.stringify(structuredData)) as unknown,
      sitemap: sitemap().map((entry) => ({ ...entry, lastModified: 'DATE' })),
      robots: renderRobotsTxt(),
      manifest: renderManifest(identity),
      securityTxt: renderSecurityTxt(),
      openapi: renderOpenApiSpec(identity),
      footerHtml: renderToStaticMarkup(createElement(Footer)),
      searchRedirect,
    };
  });
}

describe('default site identity', () => {
  let out: Awaited<ReturnType<typeof collectOutputs>>;
  beforeAll(async () => {
    out = await collectOutputs({});
  });

  it('keeps page metadata for every page unchanged', () => {
    expect(Object.keys(out.pages).length).toBeGreaterThanOrEqual(35);
    expect(out.pages).toEqual(fixture.pages);
  });

  it('keeps root layout and shared metadata unchanged', () => {
    expect(out.layoutMetadata).toEqual(fixture.layoutMetadata);
    expect(out.sharedMetadata).toEqual(fixture.sharedMetadata);
  });

  it('keeps JSON-LD structured data unchanged', () => {
    expect(out.structuredData).toEqual(fixture.structuredData);
  });

  it('keeps sitemap entries unchanged', () => {
    expect(out.sitemap).toEqual(fixture.sitemap);
  });

  it('keeps robots.txt byte for byte', () => {
    expect(out.robots).toBe(fixture.robots);
  });

  it('keeps the web manifest unchanged', () => {
    expect(out.manifest).toEqual(fixture.manifest);
  });

  it('keeps security.txt byte for byte', () => {
    expect(out.securityTxt).toBe(fixture.securityTxt);
  });

  it('serves the OpenAPI document unchanged', () => {
    const hash = crypto.createHash('sha256').update(JSON.stringify(out.openapi)).digest('hex');
    expect(hash).toBe(fixture.openapiSha256);
  });

  it('redirects search to the shorscan.com origin', () => {
    expect(out.searchRedirect).toBe('https://shorscan.com/block/1');
  });

  it('keeps the footer wordmark', () => {
    expect(out.footerHtml).toContain('Shor<span class="text-accent">Scan</span>');
    expect(out.footerHtml).toContain('ShorScan is your gateway to the QRL 2.0 network.');
  });

  const surfaces = [
    'pages',
    'layoutMetadata',
    'sharedMetadata',
    'structuredData',
    'sitemap',
    'robots',
    'manifest',
    'securityTxt',
    'openapi',
    'footerHtml',
    'searchRedirect',
  ] as const;

  it.each(surfaces)('%s mentions no zondscan', (surface) => {
    const text = JSON.stringify(out[surface]);
    expect(text.match(/.{0,40}zondscan.{0,40}/gi) ?? []).toEqual([]);
  });

  it.each(surfaces)('%s mentions no zond at all', (surface) => {
    const text = JSON.stringify(out[surface]);
    expect(text.match(/.{0,40}zond.{0,40}/gi) ?? []).toEqual([]);
  });

  it('points share images and the structured-data logo at the ShorScan files', () => {
    const shared = out.sharedMetadata as {
      openGraph: { images: { url: string }[] };
      twitter: { images: string[] };
      icons: { other: { url: string }[] };
    };
    expect(shared.openGraph.images[0]?.url).toBe('/brand/shorscan/og-image.png');
    expect(shared.twitter.images).toEqual(['/brand/shorscan/og-image.png']);
    expect(shared.icons.other[0]?.url).toBe('/brand/shorscan/safari-pinned-tab.svg');
    const org = (out.structuredData as { '@graph': { '@type': string; logo?: string }[] })['@graph'].find(
      (node) => node['@type'] === 'Organization',
    );
    expect(org?.logo).toBe('https://shorscan.com/brand/shorscan/logo512.png');
  });
});

/**
 * Case-insensitive `shorscan` mentions that stay in an alternate build on
 * purpose: links to the open-source repository.
 */
const ALLOWED_ALTERNATE_MENTIONS: readonly RegExp[] = [/github\.com\/DigitalGuards\/shorscan/gi];

function stripAllowed(text: string): string {
  return ALLOWED_ALTERNATE_MENTIONS.reduce((acc, re) => acc.replace(re, ''), text);
}

describe('alternate site identity (TestScan on explorer.example)', () => {
  let out: Awaited<ReturnType<typeof collectOutputs>>;
  beforeAll(async () => {
    out = await collectOutputs({
      DOMAIN_NAME: 'https://explorer.example',
      NEXT_PUBLIC_DOMAIN_NAME: 'https://explorer.example',
      NEXT_PUBLIC_SITE_NAME: 'TestScan',
    });
  });

  const surfaces = [
    'pages',
    'layoutMetadata',
    'sharedMetadata',
    'structuredData',
    'sitemap',
    'robots',
    'manifest',
    'securityTxt',
    'openapi',
    'footerHtml',
    'searchRedirect',
  ] as const;

  it.each(surfaces)('%s mentions no shorscan', (surface) => {
    const text = stripAllowed(JSON.stringify(out[surface]));
    expect(text.match(/.{0,40}shorscan.{0,40}/gi) ?? []).toEqual([]);
  });

  it.each(surfaces)('%s mentions no zondscan', (surface) => {
    const text = stripAllowed(JSON.stringify(out[surface]));
    expect(text.match(/.{0,40}zondscan.{0,40}/gi) ?? []).toEqual([]);
  });

  it('uses the configured origin and name', () => {
    expect(out.sitemap[0]?.url).toBe('https://explorer.example/');
    expect(out.robots).toContain('Sitemap: https://explorer.example/sitemap.xml');
    expect(out.securityTxt).toContain('Canonical: https://explorer.example/.well-known/security.txt');
    expect(out.securityTxt).toContain('# explorer.example security contact');
    expect(out.manifest).toMatchObject({
      short_name: 'TestScan',
      name: 'TestScan | QRL 2.0 Explorer',
    });
    expect((out.layoutMetadata as { title: string }).title).toBe('TestScan | QRL 2.0 Explorer');
    expect((out.openapi as { servers: { url: string }[] }).servers[0]?.url).toBe(
      'https://explorer.example',
    );
    expect(out.footerHtml).toContain('Test<span class="text-accent">Scan</span>');
    expect(out.searchRedirect).toBe('https://explorer.example/block/1');
  });
});

describe('hardcoded origin guard', () => {
  // Files that may name the default origin. navigation.ts lists the testnet
  // explorer in the network switcher, site.ts holds the default, and
  // openapi.ts swaps the default origin for alternate builds.
  const ALLOWLIST = new Set([
    'lib/navigation.ts',
    'lib/site.ts',
    'lib/openapi.ts',
    'lib/siteIdentity.test.ts',
    'lib/siteIdentityCollect.fixture.ts',
  ]);

  function sourceFiles(dir: string, out: string[] = []): string[] {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') sourceFiles(full, out);
      } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
        out.push(full);
      }
    }
    return out;
  }

  it('finds no hardcoded shorscan.com or zondscan.com in app/ outside the allowlist', () => {
    const appDir = path.resolve(__dirname, '..');
    const offenders = sourceFiles(appDir)
      .filter((file) => !ALLOWLIST.has(path.relative(appDir, file).split(path.sep).join('/')))
      .filter((file) =>
        /https?:\/\/(www\.)?(shorscan|zondscan)\.com/.test(fs.readFileSync(file, 'utf8')),
      )
      .map((file) => path.relative(appDir, file));
    expect(offenders).toEqual([]);
  });
});

describe('generated file routes (force-static)', () => {
  it('serve the pinned robots.txt, security.txt and manifest', async () => {
    const robots = await import('../robots.txt/route');
    const security = await import('../.well-known/security.txt/route');
    const manifest = await import('../manifest.json/route');
    expect(await robots.GET().text()).toBe(fixture.robots);
    expect(await security.GET().text()).toBe(fixture.securityTxt);
    expect(await manifest.GET().json()).toEqual(fixture.manifest);
  });
});

describe('origin resolution', () => {
  it('ignores the runtime DOMAIN_NAME', async () => {
    const out = await collectOutputs({ DOMAIN_NAME: 'http://localhost:3000' });
    expect(out.searchRedirect).toBe('https://shorscan.com/block/1');
    expect(out.sitemap).toEqual(fixture.sitemap);
    expect(out.layoutMetadata).toEqual(fixture.layoutMetadata);
  });

  it('reads NEXT_PUBLIC_DOMAIN_NAME even when DOMAIN_NAME differs', async () => {
    const out = await collectOutputs({
      DOMAIN_NAME: 'http://localhost:3000',
      NEXT_PUBLIC_DOMAIN_NAME: 'https://explorer.example',
    });
    expect(out.searchRedirect).toBe('https://explorer.example/block/1');
  });

  it.each([
    ['https://', DEFAULT_ORIGIN],
    ['', DEFAULT_ORIGIN],
    ['https://bad host.com', DEFAULT_ORIGIN],
    ['localhost', DEFAULT_ORIGIN],
    ['localhost:3000', DEFAULT_ORIGIN],
    ['ftp://explorer.example', DEFAULT_ORIGIN],
    ['javascript:alert(1)', DEFAULT_ORIGIN],
    ['https://explorer.example/', 'https://explorer.example'],
    ['https://explorer.example/path?q=1#h', 'https://explorer.example'],
    ['  https://explorer.example  ', 'https://explorer.example'],
    ['http://localhost:3000', 'http://localhost:3000'],
  ])('resolves %j to %s', async (raw, expected) => {
    const { resolveSiteIdentity } = await import('./site');
    expect(resolveSiteIdentity(raw, undefined).origin).toBe(expected);
  });

  it('never throws at import time on a malformed origin', async () => {
    for (const raw of ['https://', 'https://bad host', '::::']) {
      const out = await collectOutputs({ NEXT_PUBLIC_DOMAIN_NAME: raw });
      expect(out.sitemap).toEqual(fixture.sitemap);
    }
  });
});

describe('translated brand strings', () => {
  const HOME = '{name} home';
  const CHOOSE = 'Choose how {name} looks and how you read the chain. Changes apply immediately.';

  it('renders the default name identically in every language', async () => {
    const { translate } = await import('./i18n');
    const name = { name: 'ShorScan' };
    expect(translate(HOME, 'en', name)).toBe('ShorScan home');
    expect(translate(HOME, 'zh', name)).toBe('ShorScan 首页');
    expect(translate(HOME, 'es', name)).toBe('Inicio de ShorScan');
    expect(translate(HOME, 'ru', name)).toBe('Главная ShorScan');
    expect(translate(CHOOSE, 'es', name)).toBe(
      'Personaliza la apariencia de ShorScan y cómo consultas la cadena. Los cambios se aplican al instante.',
    );
    expect(translate(CHOOSE, 'en', name)).toBe(
      'Choose how ShorScan looks and how you read the chain. Changes apply immediately.',
    );
  });

  it('carries an alternate name into a non-English language', async () => {
    const { translate } = await import('./i18n');
    expect(translate(HOME, 'es', { name: 'TestScan' })).toBe('Inicio de TestScan');
    expect(translate(CHOOSE, 'ru', { name: 'TestScan' })).toBe(
      'Настройте оформление TestScan и отображение данных блокчейна. Изменения применяются сразу.',
    );
  });
});

describe('hardcoded brand name guard', () => {
  // Files that define the default identity or help the tests; they may name it.
  const ALLOWLIST = new Set([
    'lib/site.ts',
    'components/LegacyAnchor.tsx',
    'lib/siteIdentityCollect.fixture.ts',
    'lib/brandCopy.fixture.ts',
  ]);

  // Mentions that stay on purpose, each stripped from a line before matching.
  const ALLOWED_PATTERNS: readonly RegExp[] = [
    // Legacy logo image file names in public/ used only by ZondScan override builds.
    /ZondScan_Logo\w*\.\w+/g,
  ];

  function sourceFiles(dir: string, out: string[] = []): string[] {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') sourceFiles(full, out);
      } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
        out.push(full);
      }
    }
    return out;
  }

  /** Lines that carry code or copy: drops full-line comments and block comments. */
  function codeLines(source: string): { line: string; number: number }[] {
    const result: { line: string; number: number }[] = [];
    let inBlock = false;
    source.split('\n').forEach((line, index) => {
      const trimmed = line.trim();
      if (inBlock) {
        if (trimmed.includes('*/')) inBlock = false;
        return;
      }
      if (trimmed.startsWith('//')) return;
      if (/^(\{)?\/\*.*\*\/(\})?$/.test(trimmed)) return;
      if (trimmed.startsWith('/*') || trimmed.startsWith('{/*')) {
        if (!trimmed.includes('*/')) inBlock = true;
        return;
      }
      result.push({ line, number: index + 1 });
    });
    return result;
  }

  it('finds no literal zondscan in strings or JSX text outside the allowlists', () => {
    const appDir = path.resolve(__dirname, '..');
    const offenders: string[] = [];
    for (const file of sourceFiles(appDir)) {
      const rel = path.relative(appDir, file).split(path.sep).join('/');
      if (ALLOWLIST.has(rel)) continue;
      for (const { line, number } of codeLines(fs.readFileSync(file, 'utf8'))) {
        const stripped = ALLOWED_PATTERNS.reduce((acc, re) => acc.replace(re, ''), line);
        if (/zondscan/i.test(stripped)) offenders.push(`${rel}:${number}: ${line.trim()}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
