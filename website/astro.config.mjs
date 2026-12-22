import { defineConfig } from "astro/config"

// One HTML file, with its styles in it.
export default defineConfig({
  site: "https://t3tui.smr.gg",
  build: { inlineStylesheets: "always" },
  devToolbar: { enabled: false },
})
