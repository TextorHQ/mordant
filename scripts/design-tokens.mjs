#!/usr/bin/env node
// Writes the native colour files from design/tokens.json. Run with --check to fail when they are stale.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { color } = JSON.parse(readFileSync(join(root, "design/tokens.json"), "utf8"));
const check = process.argv.includes("--check");

const pascal = (name) => name.replace(/(^|-)(\w)/g, (_, __, c) => c.toUpperCase());
const snake = (name) => name.replaceAll("-", "_");
// iOS reads the app tint from the colour set named AccentColor. Dyes take a prefix so that
// Xcode's generated symbol for the self family is not `Color.self`, which Swift already owns.
function iosName(name) {
  if (name === "accent") return "AccentColor";
  return color[name].dye ? `Dye${pascal(name)}` : pascal(name);
}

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
const files = new Map([
  ["design/ios/Mordant.xcassets/Contents.json", json({ info: { author: "xcode", version: 1 } })],
  ["design/android/res/values/mordant_colors.xml", androidXml("light")],
  ["design/android/res/values-night/mordant_colors.xml", androidXml("dark")],
]);
for (const [name, c] of Object.entries(color)) {
  files.set(`design/ios/Mordant.xcassets/${iosName(name)}.colorset/Contents.json`, json(colorset(c)));
}

const stale = [];
for (const [path, text] of files) {
  const full = join(root, path);
  if (check) {
    if (!existsSync(full) || readFileSync(full, "utf8") !== text) stale.push(path);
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
