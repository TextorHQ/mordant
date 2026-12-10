// Copies the repo's Markdown docs into Starlight's content folder, so the
// files on GitHub stay the only source. Rerun safe: it rewrites the folder.
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const site = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repo = resolve(site, "..");
const out = join(site, "src/content/docs");
const blob = "https://github.com/TextorHQ/mordant/blob/main";

// Sidebar order follows this list.
const pages = [
  { src: "docs/local.md", slug: "local", title: "Try it on your machine", description: "Run Mordant on your own computer with one command, no Docker." },
  { src: "docs/priming.md", slug: "priming", title: "Priming", description: "A proposed open standard for the memory an agent reads before every model turn." },
  { src: "docs/self-hosting.md", slug: "self-hosting", title: "Run it yourself", description: "Run Mordant with Docker on a laptop, server or NAS." },
  { src: "docs/identity.md", slug: "identity", title: "Sign-in and roles", description: "Sign people in with OpenID Connect and learn who holds which role over SCIM." },
  { src: "docs/agents.md", slug: "agents", title: "Connect agents", description: "Point any MCP client or HTTP script at Mordant." },
  { src: "docs/memory-files.md", slug: "memory-files", title: "Memory files", description: "Keep a project's memory in its repository, and read it into your own Mordant." },
  { src: "docs/architecture.md", slug: "architecture", title: "How recall is checked", description: "The recall rule, the data model and where the design is going." },
  { src: "docs/design.md", slug: "design", title: "Design language", description: "How Mordant looks and reads on the web, iOS and Android." },
  { src: "ROADMAP.md", slug: "roadmap", title: "Roadmap", description: "Where Mordant is going, release by release." },
  { src: "CONTRIBUTING.md", slug: "contributing", title: "Contributing", description: "How to report bugs, propose features and send changes." },
  { src: "SECURITY.md", slug: "security", title: "Security", description: "How to report a vulnerability privately." },
];

const bySource = new Map(pages.map((p) => [p.src, p]));

function rewriteLink(target, from) {
  if (/^([a-z]+:|#|\/)/i.test(target)) return target;
  const [path, hash = ""] = target.split("#");
  const file = posix.normalize(posix.join(posix.dirname(from), path));
  if (!existsSync(join(repo, file))) throw new Error(`${from}: broken link to ${target}`);
  const anchor = hash ? `#${hash}` : "";
  const page = bySource.get(file);
  return page ? `/${page.slug}/${anchor}` : `${blob}/${file}${anchor}`;
}

// An image is copied beside the generated page, at the same path, so the relative link still works.
const images = [];
function rewriteImage(target, from) {
  if (/^[a-z]+:/i.test(target)) return target;
  const file = posix.normalize(posix.join(posix.dirname(from), target));
  const rel = posix.relative(posix.dirname(from), file);
  if (!existsSync(join(repo, file)) || rel.startsWith("..")) throw new Error(`${from}: image ${target} must exist beside or below the page`);
  images.push({ from: join(repo, file), to: join(out, rel) });
  return `./${rel}`;
}

function convert(markdown, page) {
  const body = markdown
    .replace(/^# .*\n+/, "")
    .replace(/(!?)\[([^\]]*)\]\(([^)\s]+)\)/g, (_, bang, text, target) =>
      `${bang}[${text}](${bang ? rewriteImage(target, page.src) : rewriteLink(target, page.src)})`);
  const front = [
    "---",
    `title: ${JSON.stringify(page.title)}`,
    `description: ${JSON.stringify(page.description)}`,
    `editUrl: ${JSON.stringify(`https://github.com/TextorHQ/mordant/edit/main/${page.src}`)}`,
    `sidebar: { order: ${pages.indexOf(page)} }`,
    "---",
    "",
  ].join("\n");
  return `${front}<!-- Generated from ${page.src} by site/scripts/sync-docs.mjs. Edit that file. -->\n\n${body}`;
}

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
for (const page of pages) {
  const markdown = await readFile(join(repo, page.src), "utf8");
  await writeFile(join(out, `${page.slug}.md`), convert(markdown, page));
}
for (const image of images) {
  await mkdir(dirname(image.to), { recursive: true });
  await copyFile(image.from, image.to);
}
console.log(`synced ${pages.length} pages and ${images.length} images into ${relative(repo, out)}`);
