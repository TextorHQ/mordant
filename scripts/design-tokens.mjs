#!/usr/bin/env node
// Writes Mordant's design files. Run with --check to fail when they are stale.
// - The dyes, from design/tokens.json, as native colour files.
// - Loom's colours, fonts and tokens, copied from @textorhq/loom: native colour files beside the dyes,
//   and tokens.css (as loom.css) with the fonts for the web app, which serves one flat folder.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { color } = JSON.parse(readFileSync(join(root, "design/tokens.json"), "utf8"));
const check = process.argv.includes("--check");
const loom = join(root, "node_modules/@textorhq/loom");

const pascal = (name) => name.replace(/(^|-)(\w)/g, (_, __, c) => c.toUpperCase());
const snake = (name) => name.replaceAll("-", "_");
// Dyes take a prefix so that Xcode's generated symbol for the self family is not `Color.self`,
// which Swift already owns.
const iosName = (name) => `Dye${pascal(name)}`;

function components(hex) {
  const part = (i) => `0x${hex.slice(i, i + 2).toUpperCase()}`;
  return { "color-space": "srgb", components: { red: part(1), green: part(3), blue: part(5), alpha: "1.000" } };
}

function colorset({ light, dark }) {
  return {
    colors: [
      { idiom: "universal", color: components(light) },
      { idiom: "universal", appearances: [{ appearance: "luminosity", value: "dark" }], color: components(dark) },
    ],
    info: { author: "xcode", version: 1 },
  };
}

function androidXml(theme) {
  const rows = Object.entries(color).map(([name, c]) => `    <color name="mordant_${snake(name)}">${c[theme].toUpperCase()}</color>`);
  return `<?xml version="1.0" encoding="utf-8"?>\n<!-- Generated from design/tokens.json by scripts/design-tokens.mjs. Do not edit. -->\n<resources>\n${rows.join("\n")}\n</resources>\n`;
}

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
// Every file under dir, as [path relative to dir, contents].
function tree(dir, base = dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? tree(full, base) : [[full.slice(base.length + 1), readFileSync(full)]];
  });
}

const files = new Map([
  ["design/ios/Mordant.xcassets/Contents.json", json({ info: { author: "xcode", version: 1 } })],
  ["design/android/res/values/mordant_colors.xml", androidXml("light")],
  ["design/android/res/values-night/mordant_colors.xml", androidXml("dark")],
]);
for (const [name, c] of Object.entries(color)) {
  files.set(`design/ios/Mordant.xcassets/${iosName(name)}.colorset/Contents.json`, json(colorset(c)));
}
// Loom's colour sets go in the same catalogue (LoomPaper, AccentColor and so on), and its colour
// resources in the same res folder (loom_paper and so on), so the apps need no second source.
for (const [path, bytes] of tree(join(loom, "dist/ios/Loom.xcassets"))) {
  if (path !== "Contents.json") files.set(`design/ios/Mordant.xcassets/${path}`, bytes);
}
for (const [path, bytes] of tree(join(loom, "dist/android/res"))) files.set(`design/android/res/${path}`, bytes);
files.set("src/http/public/loom.css", readFileSync(join(loom, "dist/tokens.css")));
for (const [path, bytes] of tree(join(loom, "fonts"))) files.set(`src/http/public/${path}`, bytes);

const stale = [];
// A colour set that nothing writes any more is stale too.
const catalogue = "design/ios/Mordant.xcassets";
for (const entry of readdirSync(join(root, catalogue))) {
  const path = `${catalogue}/${entry}/Contents.json`;
  if (entry.endsWith(".colorset") && !files.has(path)) {
    if (check) stale.push(path);
    else rmSync(join(root, catalogue, entry), { recursive: true });
  }
}
for (const [path, text] of files) {
  const full = join(root, path);
  if (check) {
    if (!existsSync(full) || !readFileSync(full).equals(Buffer.from(text))) stale.push(path);
  } else {
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  }
}
if (stale.length > 0) {
  console.error(`Stale design files. Run "npm run design" and commit:\n${stale.join("\n")}`);
  process.exit(1);
}
console.log(check ? "Design files are up to date." : `Wrote ${files.size} design files.`);
