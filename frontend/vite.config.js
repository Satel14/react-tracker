import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import Beasties from 'beasties';
import { resolveApiUrl } from './src/api/apiBase';
import { injectRankPreload } from './src/api/rankPreloadScript';
import { ROUTE_META, canonicalFor } from './src/helpers/routeMeta';
import { renderHead } from './src/helpers/renderHead';
import { prerenderBody } from './src/helpers/prerenderBody.jsx';
import { CENSUS_DATA_FILES } from './src/helpers/censusDataFiles.js';
import { renderSitemap, SITEMAP_FILE } from './src/helpers/sitemap.js';
import { renderLlmsTxt, LLMS_TXT_FILE } from './src/helpers/llmsTxt.js';
import { codePreloadScript, ownChunks } from './src/helpers/codePreload.js';
import { CENSUS_FROM_PAGE, CENSUS_TAG_ID, censusJson } from './src/helpers/censusInPage.js';
import { contentPolicy } from './src/helpers/contentPolicy.js';

// Writes the sitemap from the route table instead of keeping a hand-written
// copy in public/. The point is <lastmod>: a static file cannot carry a date,
// and the two census pages have one worth carrying -- the daily job commits a
// new reading, so the date maintains itself.
//
// This one throws where the census files only warn. A build that quietly ships
// no sitemap loses the only file Google reads to find pages, and there is no
// degraded version of that to fall back to.
const emitSitemap = () => ({
  name: 'emit-sitemap',
  apply: 'build',
  closeBundle() {
    const xml = renderSitemap();
    const locs = (xml.match(/<loc>/g) || []).length;
    if (locs < 2) {
      throw new Error(`emit-sitemap: refusing to write a sitemap with ${locs} urls`);
    }

    const target = fileURLToPath(new URL(`./build/${SITEMAP_FILE}`, import.meta.url));
    writeFileSync(target, xml);

    // Read it back: this file is served straight off the asset edge, so a
    // truncated write would be invisible until Search Console complained.
    const emitted = readFileSync(target, 'utf8');
    if (emitted !== xml) throw new Error('emit-sitemap: what landed on disk is not what was rendered');
    this.info(`wrote ${SITEMAP_FILE} with ${locs} urls`);
  },
});

// Writes the llms.txt index from the same route table the sitemap comes from.
//
// A warning and not a thrown build, unlike the sitemap: losing this file costs
// an experimental audit, where losing the sitemap costs Google the only list of
// pages it reads. The link guard is still here, because an index with nothing in
// it is a broken file rather than an absent one -- which is exactly the state
// this replaced, when Pages answered /llms.txt with the SPA shell.
const emitLlmsTxt = () => ({
  name: 'emit-llms-txt',
  apply: 'build',
  closeBundle() {
    const body = renderLlmsTxt();
    const links = (body.match(/^- \[/gm) || []).length;
    if (links < 5) {
      this.warn(`emit-llms-txt: only ${links} links, refusing to write`);
      return;
    }

    const target = fileURLToPath(new URL(`./build/${LLMS_TXT_FILE}`, import.meta.url));
    writeFileSync(target, body);

    // Read it back, for the same reason the sitemap does: this file is served
    // straight off the asset edge, so a truncated write is invisible.
    if (readFileSync(target, 'utf8') !== body) {
      throw new Error('emit-llms-txt: what landed on disk is not what was rendered');
    }
    this.info(`wrote ${LLMS_TXT_FILE} with ${links} links`);
  },
});

// Writes the published tier census beside the built site, so the numbers on
// /ranks have a URL a forum post or a wiki page can cite instead of a
// screenshot. Rendered from the same committed snapshot the page itself
// renders, which is what stops the file and the article disagreeing.
//
// A skip rather than a thrown build: an unusable snapshot degrades the section
// to its live read, and that is not worth taking the whole site down for.
// censusSnapshot.test.js is what fails in CI when the committed reading goes
// bad, and the page links these files only when the build wrote them.
const publishCensusData = () => ({
  name: 'publish-census-data',
  apply: 'build',
  closeBundle() {
    if (!CENSUS_DATA_FILES.length) {
      this.warn('publish-census-data: no usable census snapshot, publishing nothing');
      return;
    }
    for (const file of CENSUS_DATA_FILES) {
      const target = fileURLToPath(new URL(`./build/${file.path}`, import.meta.url));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, file.body);
    }
    this.info(`published ${CENSUS_DATA_FILES.length} census data files`);
  },
});

// Writes one static shell per fixed route beside the built index.html, so a
// crawler asking for /leaderboards gets that route's title, description and
// canonical instead of the homepage's. Cloudflare Pages serves the flat
// build/leaderboards.html at /leaderboards ahead of its single-page-app
// fallback, which is still what every dynamic route gets.
//
// It lives here rather than in a standalone script because a script run by
// `node` would need the package marked as ESM to import these helpers -- and
// `"type": "module"` changes Rollup's CommonJS interop, which silently turned
// `import CountUp from "react-countup"` into a namespace object and took the
// homepage down. Vite bundles this config with esbuild, so the same imports
// cost nothing here.
const prerenderHead = () => ({
  name: 'prerender-head',
  apply: 'build',
  // closeBundle, not generateBundle: the shell has to be on disk before it can
  // be read, and only the route files are written back.
  closeBundle() {
    const buildDir = new URL('./build/', import.meta.url);
    const shellPath = fileURLToPath(new URL('index.html', buildDir));
    if (!existsSync(shellPath)) {
      throw new Error(`prerender-head: ${shellPath} is missing`);
    }

    // Read once, before writing anything: build/index.html is itself one of the
    // outputs, so re-reading per route would feed the homepage's substitutions
    // into the next route's shell.
    const shell = readFileSync(shellPath, 'utf8');

    const written = ROUTE_META.map((route) => {
      if (route.file === '404.html') {
        // Pages reads a top-level 404.html as "this is not a single-page app"
        // and stops falling back to the shell, which 404s every deep link.
        throw new Error('prerender-head: refusing to write a top-level 404.html');
      }
      // /ranks ships its whole article rather than a heading and a
      // sentence; every other route gets the stub, which is the right amount
      // of static text for an application.
      return { route, html: renderHead(shell, route, prerenderBody(route.path)) };
    });

    for (const { route, html } of written) {
      // A localised route lives one directory down (build/ua/ranks.html), and
      // Rollup has written nothing there for us.
      const target = fileURLToPath(new URL(route.file, buildDir));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, html);
    }

    // Check the output rather than trusting it: a wrong canonical is invisible
    // until Google has already read it.
    for (const { route } of written) {
      const emitted = readFileSync(fileURLToPath(new URL(route.file, buildDir)), 'utf8');
      const canonical = `<link rel="canonical" href="${canonicalFor(route.path)}" />`;
      if (!emitted.includes(canonical)) {
        throw new Error(`prerender-head: ${route.file} is missing ${canonical}`);
      }
      if ((emitted.match(/rel="canonical"/g) || []).length !== 1) {
        throw new Error(`prerender-head: ${route.file} does not have exactly one canonical`);
      }
    }

    this.info(`wrote ${written.length} route shells`);
  },
});

// The four adjusted fallback families the font-fix landed. Named individually
// rather than checked as a single "some rule mentions Inter Fallback" test:
// that weaker check would pass if a future change dropped three of the four
// and left one, and the build would succeed silently -- only the test suite
// would catch it, later.
const FALLBACK_FONT_FAMILIES = ['-apple-system', 'Segoe UI', 'Roboto', 'Arial'];

// Matches a family name whether the minifier left it quoted
// ("Inter Fallback: Arial") or, as it actually does in the built asset,
// unquoted with the colon escaped (Inter Fallback\: Arial).
const fallbackFamilyPattern = (name) =>
  new RegExp(`Inter Fallback\\\\?:\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);

// Resolves the hashed stylesheet's path relative to `buildUrl` by reading it
// out of the shell rather than hard-coding a hash that changes every build.
const cssAssetPath = (buildUrl) => {
  const shell = readFileSync(fileURLToPath(new URL('index.html', buildUrl)), 'utf8');
  const match = shell.match(/href="([^"]*assets\/index-[^"]*\.css)"/);
  if (!match) throw new Error('cssAssetPath: could not find the built stylesheet link in index.html');
  return match[1].replace(/^\//, '');
};

// Inlines the CSS each prerendered shell actually uses and defers the rest.
//
// A separate plugin from prerender-head, and registered after it, because
// Rollup runs closeBundle hooks in plugin order: the route files have to exist
// on disk before they can be rewritten.
//
// Deferring the full stylesheet leaves no unstyled app on screen: index.jsx
// waits for it before the first render.
const inlineCriticalCss = () => ({
  name: 'inline-critical-css',
  apply: 'build',
  enforce: 'post',
  async closeBundle() {
    // A URL, like prerender-head's, so route files one directory down
    // (build/ua/ranks.html) resolve the same way they are written. `join` is
    // deliberately not used: this file imports only `dirname` from node:path.
    const buildUrl = new URL('./build/', import.meta.url);
    const buildDir = fileURLToPath(buildUrl);
    const routes = ['index.html', ...ROUTE_META.filter((r) => r.body).map((r) => r.file)];

    // The extractor inlines the rules the markup matches, but it does NOT carry
    // @font-face across -- verified. The shell's font stack names
    // "Inter Fallback: …" families, so without their declarations the browser
    // falls back to the unadjusted font for exactly the window before the
    // deferred stylesheet arrives, and the swap reflows the text again.
    const stylesheet = readFileSync(fileURLToPath(new URL(cssAssetPath(buildUrl), buildUrl)), 'utf8');
    const fontFaces = (stylesheet.match(/@font-face\s*{[^}]*}/g) ?? []).join('');
    const missingFamilies = FALLBACK_FONT_FAMILIES.filter((name) => !fallbackFamilyPattern(name).test(fontFaces));
    if (missingFamilies.length > 0) {
      const foundFamilies = FALLBACK_FONT_FAMILIES.filter((name) => !missingFamilies.includes(name));
      throw new Error(
        `inline-critical-css: missing adjusted @font-face rule(s) for ${missingFamilies.join(', ')}` +
          ` (found: ${foundFamilies.length > 0 ? foundFamilies.join(', ') : 'none'})`,
      );
    }

    for (const file of routes) {
      const target = fileURLToPath(new URL(file, buildUrl));
      if (!existsSync(target)) continue;
      const beasties = new Beasties({
        path: buildDir,
        publicPath: '/',
        preload: 'swap',
        pruneSource: false,
        logLevel: 'silent',
      });
      const html = await beasties.process(readFileSync(target, 'utf8'));
      writeFileSync(target, html.replace('</style>', `${fontFaces}</style>`));
    }

    this.info(`inlined critical CSS into ${routes.filter((f) => existsSync(fileURLToPath(new URL(f, buildUrl)))).length} route shells`);
  },
});

// Fills the policy into build/_headers. Last of all and waiting for the others:
// inline-critical-css puts a handler of its own into every page.
const emitContentPolicy = () => {
  let apiUrl = null;

  return {
    name: 'emit-content-policy',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      apiUrl = resolveApiUrl({ mode: config.mode, override: config.env?.VITE_API_URL });
    },
    closeBundle: {
      order: 'post',
      sequential: true,
      handler() {
        const buildDir = new URL('./build/', import.meta.url);
        const read = (file) => readFileSync(fileURLToPath(new URL(file, buildDir)), 'utf8');
        const scripts = readdirSync(fileURLToPath(new URL('assets/', buildDir))).filter((name) => name.endsWith('.js'));
        const policy = contentPolicy({
          pages: ROUTE_META.map((route) => read(route.file)),
          code: scripts.map((name) => read(`assets/${name}`)).join('\n'),
          apiUrl,
        });

        const headers = read('_headers');
        if (headers.split('__CONTENT_POLICY__').length !== 2) {
          throw new Error('emit-content-policy: _headers must name __CONTENT_POLICY__ exactly once');
        }
        // Pages ignores a rule with a longer line.
        if (policy.length > 1900) throw new Error(`emit-content-policy: ${policy.length} characters do not fit one header line`);
        writeFileSync(fileURLToPath(new URL('_headers', buildDir)), headers.replace('__CONTENT_POLICY__', () => policy));
        this.info(`wrote a policy of ${policy.length} characters`);
      },
    },
  };
};

// index.html is the document Pages serves for every /player/:platform/:gameId,
// so an inline script there is the earliest point at which the URL is known --
// earlier than any module, which is the whole point of it.
//
// The API base is resolved here rather than inside the script because the script
// is plain text in the HTML: it cannot read import.meta.env, and guessing from
// the hostname would get the pages.dev twin wrong, where a production build is
// served from somewhere that is not the production host.
const injectRankPreloadPlugin = () => {
  let apiUrl = null;

  return {
    name: 'inject-rank-preload',
    configResolved(config) {
      apiUrl = resolveApiUrl({ mode: config.mode, override: config.env?.VITE_API_URL });
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return injectRankPreload(html, apiUrl);
      },
    },
  };
};

// See censusInPage.js. A virtual module, so Vite's own JSON handling never sees
// the file.
const censusInPage = () => {
  const file = fileURLToPath(new URL('./src/data/tierCensus.json', import.meta.url));
  const snapshot = JSON.parse(readFileSync(file, 'utf8'));
  const moduleId = '\0tier-census';

  return {
    name: 'census-in-page',
    apply: 'build',
    enforce: 'pre',
    resolveId(source) {
      return source.endsWith('/data/tierCensus.json') ? moduleId : null;
    },
    load(id) {
      return id === moduleId ? CENSUS_FROM_PAGE : null;
    },
    // At the end of the body: the app's own script waits for the whole document
    // anyway, and the static text does not have to wait for these numbers.
    transformIndexHtml: () => [{
      tag: 'script',
      attrs: { type: 'application/json', id: CENSUS_TAG_ID },
      injectTo: 'body',
      children: censusJson(snapshot),
    }],
    // Once the files are written: a build that stops earlier is reported by
    // prerender-head as a missing index.html, whatever the reason was.
    writeBundle(_options, bundle) {
      const stamp = snapshot.capturedAt;
      const holding = Object.values(bundle).filter((item) => stamp && item.type === 'chunk' && item.code.includes(stamp));
      if (holding.length) {
        this.error(`census-in-page: the nightly numbers are inside ${holding.map((item) => item.fileName).join(', ')}, which would rename it every day`);
      }
    },
  };
};

// After the bundle, because the file names it writes are known only then.
const injectCodePreload = () => ({
  name: 'inject-code-preload',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(_html, { bundle, chunk }) {
      return [{
        tag: 'script',
        injectTo: 'head',
        children: codePreloadScript({
          player: ownChunks(bundle, chunk, '/src/pages/PlayerPage.jsx'),
          ukrainian: ownChunks(bundle, chunk, '/src/Language/ua.json'),
        }),
      }];
    },
  },
});

export default defineConfig({
  plugins: [
    censusInPage(),
    react(),
    injectRankPreloadPlugin(),
    injectCodePreload(),
    prerenderHead(),
    publishCensusData(),
    emitSitemap(),
    emitLlmsTxt(),
    inlineCriticalCss(),
    emitContentPolicy(),
  ],
  server: {
    port: 3000,
    open: false,
    proxy: {
      '/api': {
        target: 'http://localhost:3003',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'build',
    sourcemap: true,
    rolldownOptions: {
      output: {
        // The libraries of the first page load get a file of their own: the site
        // changes every night, they rarely do. See vite.chunks.test.js.
        codeSplitting: {
          groups: [{ name: 'libs', test: /node_modules/, tags: ['$initial'] }],
        },
      },
    },
  },
  css: {
    preprocessorOptions: {
      scss: {
        silenceDeprecations: ['import', 'global-builtin', 'color-functions'],
      },
    },
  },
  envPrefix: 'VITE_',
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "logic",
          environment: "node",
          globals: true,
          css: false,
          include: [
            "src/helpers/**/*.test.js",
            "src/api/**/*.test.js",
            // The Pages Function. Node, not jsdom: it is a request handler, and
            // the paths it can be tested on are the ones that return before
            // HTMLRewriter -- a global that exists only in the Workers runtime.
            "functions/**/*.test.js",
            "src/Language/**/*.test.js",
            "src/component/charts/replayEngine.test.js",
            "src/testProjects.logic.test.js",
            "src/style/**/*.test.js",
            "src/router/navigationTargets.test.js",
            "src/router/eagerRoutes.test.js",
            // Read build/ output with plain node:fs and node:url -- no DOM
            // needed, and jsdom's global URL mis-resolves a relative file://
            // URL against a Windows drive-letter base (E:\build\... instead of
            // E:\...\frontend\build\...), which would silently skip every case.
            "vite.*.test.js",
          ],
        },
      },
      {
        extends: true,
        test: {
          name: "dom",
          environment: "jsdom",
          globals: true,
          css: false,
          setupFiles: "./src/setupTests.js",
          // The defaults, 5 s and 10 s, run out when other work holds the CPU.
          testTimeout: 30000,
          hookTimeout: 30000,
          include: ["**/*.{test,spec}.?(c|m)[jt]s?(x)"],
          exclude: [
            "node_modules/**",
            "build/**",
            "functions/**",
            "src/helpers/**/*.test.js",
            "src/api/**/*.test.js",
            "src/Language/**/*.test.js",
            "src/component/charts/replayEngine.test.js",
            "src/testProjects.logic.test.js",
            "src/style/**/*.test.js",
            "src/router/navigationTargets.test.js",
            "src/router/eagerRoutes.test.js",
            "vite.*.test.js",
          ],
        },
      },
    ],
  },
});
