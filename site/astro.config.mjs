import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://mordant.textorhq.com",
  trailingSlash: "always",
  integrations: [
    starlight({
      title: "Mordant",
      description: "Open-source memory for AI agents that repeats only what each listener may already know.",
      social: [{ icon: "github", label: "GitHub", href: "https://github.com/TextorHQ/mordant" }],
      customCss: ["./src/styles/tokens.css", "./src/styles/docs.css"],
      lastUpdated: false,
    }),
  ],
});
