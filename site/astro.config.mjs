import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://usemordant.dev",
  trailingSlash: "always",
  integrations: [
    starlight({
      title: "Mordant",
      description: "Open-source memory for AI agents, modelled on how people remember, running on your own machine.",
      logo: { light: "./src/assets/logo.svg", dark: "./src/assets/logo-dark.svg", replacesTitle: true },
      favicon: "/favicon.svg",
      social: [{ icon: "github", label: "GitHub", href: "https://github.com/TextorHQ/mordant" }],
      customCss: ["./src/styles/tokens.css", "./src/styles/docs.css"],
      lastUpdated: false,
    }),
  ],
});
