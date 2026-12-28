// Static /docs, /privacy and /updates pages, rendered at build time from ../docs and ../CHANGELOG.md, so the
// Markdown in the repository is the only copy of the text. Only /updates has a script: public/updates.js.
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Marked } from "marked";
import { isUnreleased, latestRelease, ownReleases } from "./own-releases.mjs";

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = resolve(SITE, "..");
const ORIGIN = "https://uselares.dev";
const REPO = "https://github.com/lzugaz/Lares";

/** An allowlist: only the guides named here are published, so a new file in docs/ stays off the site. */
const GUIDES = [
  ["Start here", ["getting-started", "desktop-app"]],
  [
    "Bots",
    ["bots-and-chats", "groups", "routines", "memory", "skills", "approvals", "pages", "tables"],
  ],
  ["Models and voice", ["models", "model-subscriptions", "voice-and-calls", "meetings"]],
  [
    "Computer and apps",
    ["computer", "integrations", "email-and-calendar", "instagram-posting", "messaging-apps"],
  ],
  ["Privacy and data", ["account", "spaces", "bot-secrets", "import-an-agent"]],
];
const SLUGS = GUIDES.flatMap(([, slugs]) => slugs);
const guideFile = (slug) => resolve(ROOT, "docs", `${slug}.md`);
/** Release sections written for people who run a server, not for people who use Lares. */
const OPERATOR_SECTIONS = /upgrade notes/i;

const escapeHtml = (text) =>
  text.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c,
  );
const plain = (html) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(
      /&(amp|lt|gt|quot|#39);/g,
      (_, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[e],
    );
const read = (file) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");

/** GitHub's heading anchors, so links written for GitHub keep working here. */
function slugger() {
  const seen = new Map();
  return (text) => {
    const base = text
      .toLowerCase()
      .trim()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
      .replace(/ /g, "-");
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count ? `${base}-${count}` : base;
  };
}

function headingIds(file) {
  const slug = slugger();
  const marked = new Marked();
  const ids = new Set();
  marked.walkTokens(marked.lexer(read(file)), (token) => {
    if (token.type === "heading") ids.add(slug(plain(marked.parseInline(token.text))));
  });
  return ids;
}

/**
 * Where a link written in `source` should point on the site. Published guides stay on the site,
 * other repository files go to GitHub, and a target that does not exist is `null`.
 */
function resolveLink(href, source) {
  if (/^(https?:|mailto:)/.test(href)) return href;
  const [path, anchor] = href.split("#");
  const target = path ? resolve(dirname(source), path) : source;
  if (!existsSync(target)) return null;
  if (anchor && target.endsWith(".md") && !headingIds(target).has(anchor)) return null;
  const hash = anchor ? `#${anchor}` : "";
  const slug = basename(target, ".md");
  if (SLUGS.includes(slug) && target === guideFile(slug)) {
    return path ? `/docs/${slug}/${hash}` : hash;
  }
  return `${REPO}/blob/main/${relative(ROOT, target).split(sep).join("/")}${hash}`;
}

/** `strict` fails the build on a broken link; release notes keep the words and drop the link. */
function render(markdown, source, { strict, images }) {
  const slug = slugger();
  const marked = new Marked({
    renderer: {
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        return `<h${depth} id="${slug(plain(inner))}">${inner}</h${depth}>\n`;
      },
      link({ href, tokens }) {
        const inner = this.parser.parseInline(tokens);
        const url = resolveLink(href, source);
        if (url === null) {
          if (strict) throw new Error(`Broken link in ${relative(ROOT, source)}: ${href}`);
          return inner;
        }
        const rel = url.startsWith("http") ? ' rel="noopener"' : "";
        return `<a href="${escapeHtml(url)}"${rel}>${inner}</a>`;
      },
      image({ href, text }) {
        const file = resolve(dirname(source), href);
        // The site's content policy only loads its own images, so they are copied in.
        if (/^https?:/.test(href) || !existsSync(file)) {
          throw new Error(`Image in ${relative(ROOT, source)} must be a repository file: ${href}`);
        }
        const name = `docs/img/${basename(file)}`;
        images.set(name, file);
        return `<img src="/${name}" alt="${escapeHtml(text)}" loading="lazy">`;
      },
      blockquote({ tokens }) {
        const body = this.parser.parse(tokens);
        const alert = body.match(/^<p>\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/);
        if (!alert) return `<blockquote>${body}</blockquote>\n`;
        const kind = alert[1].toLowerCase();
        const label = kind[0].toUpperCase() + kind.slice(1);
        return `<aside class="callout callout-${kind}"><strong>${label}</strong><p>${body.slice(alert[0].length)}</aside>\n`;
      },
      table(token) {
        const cell = (c, tag) => `<${tag}>${this.parser.parseInline(c.tokens)}</${tag}>`;
        const head = token.header.map((c) => cell(c, "th")).join("");
        const rows = token.rows
          .map((row) => `<tr>${row.map((c) => cell(c, "td")).join("")}</tr>`)
          .join("");
        return `<div class="table-scroll" tabindex="0"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>\n`;
      },
      // Placeholders such as <name> show as written; comments stay private.
      html({ text }) {
        return text.startsWith("<!--") ? "" : escapeHtml(text);
      },
    },
  });
  return marked.parse(markdown);
}

function guideMeta(slug) {
  const marked = new Marked();
  const tokens = marked.lexer(read(guideFile(slug)));
  const title = tokens.find((t) => t.type === "heading" && t.depth === 1);
  const intro = tokens.find((t) => t.type === "paragraph");
  if (!title || !intro) throw new Error(`docs/${slug}.md needs a title and an opening paragraph`);
  const text = plain(marked.parseInline(intro.text)).replace(/\s+/g, " ");
  return { title: title.text, summary: text.match(/^.*?[.?!](?=\s|$)/)?.[0] ?? text };
}

function releases() {
  return read(resolve(ROOT, "CHANGELOG.md"))
    .split(/^## (?=\[)/m)
    .slice(1)
    .flatMap((section) => {
      const header = section.match(/^\[(\d[^\]]*)\](?: - (\d{4}-\d{2}-\d{2}))?\n/);
      if (!header) return []; // [Unreleased]
      const [intro = "", ...groups] = section.slice(header[0].length).split(/^(?=### )/m);
      const body = [intro, ...groups.filter((g) => !OPERATOR_SECTIONS.test(g.split("\n")[0]))]
        .join("")
        .trim();
      return body ? [{ version: header[1], date: header[2], body }] : [];
    });
}

const longDate = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { dateStyle: "long", timeZone: "UTC" });

/** The mark lives in index.html; reusing it keeps one drawing. */
function mark() {
  const symbol = read(resolve(SITE, "index.html")).match(
    /<symbol id="mark"[\s\S]*?<\/symbol>/,
  )?.[0];
  if (!symbol) throw new Error("index.html no longer defines the #mark symbol");
  return symbol
    .replace('<symbol id="mark"', '<svg class="mark" width="26" height="26" aria-hidden="true"')
    .replace("</symbol>", "</svg>");
}

function page({ path, title, description, css, current, nav, navLabel, main, script }) {
  const link = (href, label) =>
    `<a href="${href}"${current === href ? ' aria-current="page"' : ""}>${label}</a>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
<meta name="theme-color" content="#e3dfd5">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="canonical" href="${ORIGIN}${path}">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${ORIGIN}${path}">
<meta property="og:image" content="${ORIGIN}/og.png">
<link rel="stylesheet" href="${css}">${script ? `\n<script src="${script}" defer></script>` : ""}
</head>
<body class="doc-page">
<a class="skip" href="#main">Skip to content</a>
<header class="doc-top">
<a class="brand" href="/" aria-label="Lares home">${mark()}<span class="brand-word">Lares</span></a>
<nav aria-label="Site">${link("/docs/", "Docs")}${link("/updates/", "Updates")}<a href="${REPO}" rel="noopener">GitHub</a></nav>
</header>
<div class="doc-shell">
<nav class="doc-side" aria-label="${navLabel}">${nav}</nav>
<details class="doc-menu"><summary>${navLabel}</summary><nav aria-label="${navLabel}">${nav}</nav></details>
<main id="main" class="doc-body">${main}</main>
</div>
<footer class="doc-foot">
<a href="/">Home</a><a href="/docs/">Docs</a><a href="/updates/">Updates</a><a href="/privacy/">Privacy</a>
<a href="${REPO}/releases/latest">Download</a><a href="${REPO}" rel="noopener">GitHub</a>
<span>Open source, Apache 2.0</span>
</footer>
</body>
</html>
`;
}

/** Every page, keyed by output file name, plus the images they use. */
function buildPages(css, latest) {
  const images = new Map();
  const pages = new Map();
  const meta = new Map(SLUGS.map((slug) => [slug, guideMeta(slug)]));
  const guideNav = (active) =>
    GUIDES.map(
      ([group, slugs]) =>
        `<h2>${group}</h2><ul>${slugs
          .map(
            (slug) =>
              `<li><a href="/docs/${slug}/"${slug === active ? ' aria-current="page"' : ""}>${escapeHtml(meta.get(slug).title)}</a></li>`,
          )
          .join("")}</ul>`,
    ).join("");

  const cards = GUIDES.map(
    ([group, slugs]) =>
      `<h2>${group}</h2><ul class="doc-index">${slugs
        .map((slug) => {
          const { title, summary } = meta.get(slug);
          return `<li><a href="/docs/${slug}/">${escapeHtml(title)}</a><p>${escapeHtml(summary)}</p></li>`;
        })
        .join("")}</ul>`,
  ).join("");
  pages.set(
    "docs/index.html",
    page({
      path: "/docs/",
      title: "Docs · Lares",
      description: "How to install and use Lares.",
      css,
      current: "/docs/",
      nav: guideNav(),
      navLabel: "All guides",
      main: `<h1>Docs</h1>${cards}`,
    }),
  );

  for (const slug of SLUGS) {
    const { title, summary } = meta.get(slug);
    const source = guideFile(slug);
    pages.set(
      `docs/${slug}/index.html`,
      page({
        path: `/docs/${slug}/`,
        title: `${title} · Lares docs`,
        description: summary,
        css,
        nav: guideNav(slug),
        navLabel: "All guides",
        main: render(read(source), source, { strict: true, images }),
      }),
    );
  }

  const privacy = guideFile("privacy");
  const privacyHtml = render(read(privacy), privacy, { strict: true, images });
  const sections = [...privacyHtml.matchAll(/<h2 id="([^"]*)">(.*?)<\/h2>/g)];
  pages.set(
    "privacy/index.html",
    page({
      path: "/privacy/",
      title: "Privacy · Lares",
      description: "What Lares stores, what it sends, and to whom.",
      css,
      current: "/privacy/",
      nav: `<ul>${sections.map(([, id, text]) => `<li><a href="#${id}">${text}</a></li>`).join("")}</ul>`,
      navLabel: "On this page",
      main: privacyHtml,
    }),
  );

  const list = ownReleases(releases());
  const changelog = resolve(ROOT, "CHANGELOG.md");
  const forVersion = (version) =>
    `data-version="${version}"${isUnreleased(version, latest) ? " hidden" : ""}`;
  const entries = list
    .map(({ version, date, body }) => {
      // Each release repeats "Added" and "Fixed"; their ids would collide on one page.
      const html = render(body, changelog, { strict: false, images }).replace(
        /<h3 id="[^"]*">/g,
        "<h3>",
      );
      const when = date
        ? `<p class="doc-date"><time datetime="${date}">${longDate(date)}</time></p>`
        : "";
      return `<section class="release" ${forVersion(version)}><h2 id="v${version}">Version ${version}</h2>${when}${html}</section>`;
    })
    .join("");
  pages.set(
    "updates/index.html",
    page({
      path: "/updates/",
      title: "Updates · Lares",
      description: "What changed in each release of Lares.",
      css,
      current: "/updates/",
      nav: `<ul>${list.map(({ version }) => `<li ${forVersion(version)}><a href="#v${version}">${version}</a></li>`).join("")}</ul>`,
      navLabel: "Versions",
      main: `<h1>Updates</h1>${entries}`,
      script: "/updates.js",
    }),
  );

  const urls = ["/", ...[...pages.keys()].map((name) => `/${name.replace("index.html", "")}`)];
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((url) => `<url><loc>${ORIGIN}${url}</loc></url>`).join("")}</urlset>
`;
  pages.set("sitemap.xml", sitemap);
  return { pages, images };
}

export function docsPages() {
  return {
    name: "lares-docs",
    config: () => ({
      build: { rolldownOptions: { input: { main: "index.html", docs: "src/docs.css" } } },
    }),
    async generateBundle(_options, bundle) {
      const css = Object.keys(bundle).find((name) => /(^|\/)docs-[\w-]+\.css$/.test(name));
      if (!css) throw new Error("The docs stylesheet was not built");
      const { pages, images } = buildPages(`/${css}`, await latestRelease(REPO));
      for (const [fileName, source] of pages) this.emitFile({ type: "asset", fileName, source });
      for (const [fileName, file] of images) {
        this.emitFile({ type: "asset", fileName, source: readFileSync(file) });
      }
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const path = (req.url ?? "").split("?")[0];
        if (!/^\/(docs|privacy|updates|sitemap\.xml)(\/|$)/.test(path)) return next();
        const { pages, images } = buildPages("/src/docs.css", await latestRelease(REPO));
        const name = path.slice(1).replace(/\/$/, "");
        const image = images.get(name);
        if (image) return res.end(readFileSync(image));
        const html = pages.get(name) ?? pages.get(`${name}/index.html`);
        if (!html) return next();
        res.setHeader("content-type", name.endsWith(".xml") ? "application/xml" : "text/html");
        res.end(html);
      });
    },
  };
}
