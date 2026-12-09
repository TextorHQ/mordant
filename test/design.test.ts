import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type Theme = "light" | "dark";
type Color = { light: string; dark: string };
const tokens = JSON.parse(readFileSync("design/tokens.json", "utf8")) as { color: Record<string, Color> };
const themes: Theme[] = ["light", "dark"];
const dyes = ["experience", "knowledge", "capability", "self", "future"];
const text = ["ink", "muted", "accent", "accent-high", "ok", "bad"];

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

function hex(name: string, theme: Theme): string {
  const c = tokens.color[name];
  if (!c) throw new Error(`no colour named ${name}`);
  return c[theme];
}

// Every `--name: light-dark(a, b)` a stylesheet declares.
function declared(path: string): Map<string, Color> {
  const found = new Map<string, Color>();
  for (const m of readFileSync(path, "utf8").matchAll(/--([a-z-]+):\s*light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)/gi)) {
    found.set(m[1]!, { light: m[2]!.toLowerCase(), dark: m[3]!.toLowerCase() });
  }
  return found;
}

describe("design tokens", () => {
  it.each(["src/http/public/app.css", "site/src/styles/tokens.css"])("%s uses the colours in design/tokens.json", (path) => {
    const css = declared(path);
    expect(css.size).toBeGreaterThan(0);
    for (const [name, value] of css) {
      expect(tokens.color[name], `${path} declares --${name}, which design/tokens.json does not name`).toBeDefined();
      expect(value, `--${name} in ${path}`).toEqual({ light: hex(name, "light"), dark: hex(name, "dark") });
    }
  });

  it("the web app declares every dye", () => {
    const css = declared("src/http/public/app.css");
    for (const dye of dyes) expect(css.has(dye), dye).toBe(true);
  });

  it("the native colour files match design/tokens.json", () => {
    execFileSync("node", ["scripts/design-tokens.mjs", "--check"], { stdio: "pipe" });
  });

  it("the logo, favicons and app icon sources match design/tokens.json", () => {
    execFileSync("node", ["scripts/logo.mjs", "--check"], { stdio: "pipe" });
  });

  it.each(themes)("text reads on paper and raised in %s", (theme) => {
    for (const ground of ["paper", "raised"]) {
      for (const name of text) {
        expect(contrast(hex(name, theme), hex(ground, theme)), `${name} on ${ground}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(contrast(hex("on-accent", theme), hex("accent", theme)), "on-accent on accent").toBeGreaterThanOrEqual(4.5);
    expect(contrast(hex("accent-high", theme), hex("accent-low", theme)), "accent-high on accent-low").toBeGreaterThanOrEqual(4.5);
  });

  it.each(themes)("each dye shows as a mark on paper and raised in %s", (theme) => {
    for (const ground of ["paper", "raised"]) {
      for (const dye of dyes) {
        expect(contrast(hex(dye, theme), hex(ground, theme)), `${dye} on ${ground}`).toBeGreaterThanOrEqual(3);
      }
    }
  });
});
