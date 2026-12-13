import { defineConfig } from "blume";

// The whole site is Blume: the home page is content/index.mdx, the rest are the repo's Markdown docs,
// copied in by scripts/sync-docs.mjs. The look is Loom's, through theme.css.
export default defineConfig({
  title: "Mordant",
  description: "Open-source memory for AI agents, modelled on how people remember, running on your own machine.",
  logo: { image: { light: "/logo.svg", dark: "/logo-dark.svg", alt: "Mordant" }, text: "" },
  content: { root: "content" },
  github: { owner: "TextorHQ", repo: "mordant" },
  lastModified: false,
  deployment: { site: "https://usemordant.dev" },
  theme: {
    radius: "md",
    fonts: {
      display: { name: "Fraunces", variants: [{ src: "./public/fonts/fraunces-600.woff2", weight: 600 }], fallback: "serif" },
      body: {
        name: "Hanken Grotesk",
        variants: [
          { src: "./public/fonts/hanken-grotesk-400.woff2", weight: 400 },
          { src: "./public/fonts/hanken-grotesk-600.woff2", weight: 600 },
        ],
      },
    },
  },
  navigation: {
    actions: [{ href: "https://textorhq.com", label: "Textor" }],
    cta: { href: "/local", label: "Try it" },
  },
  footer: {
    copyright: "Mordant is a Textor project. AGPL-3.0; the Priming standard is CC BY 4.0.",
    links: [
      { label: "Security", href: "/security" },
      { label: "Contributing", href: "/contributing" },
      { label: "License", href: "https://github.com/TextorHQ/mordant/blob/main/LICENSE" },
    ],
  },
});
