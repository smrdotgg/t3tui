/// <reference path="./.sst/platform/config.d.ts" />

export default $config({
  app(input) {
    return {
      name: "t3tui",
      removal: input?.stage === "production" ? "retain" : "remove",
      protect: input?.stage === "production",
      home: "cloudflare",
    }
  },
  async run() {
    const site = new sst.cloudflare.StaticSiteV2("Website", {
      build: { command: "npm run build", output: "dist" },
      domain: $app.stage === "production" ? "t3tui.smr.gg" : undefined,
      notFound: "404",
    })
    return { url: site.url }
  },
})
