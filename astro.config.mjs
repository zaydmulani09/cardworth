import sitemap from '@astrojs/sitemap'
import { defineConfig } from 'astro/config'

const host = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.SITE_HOST

export default defineConfig({
  site: host ? `https://${host}` : 'http://localhost:4321',
  trailingSlash: 'always',
  build: { format: 'directory', concurrency: 4 },
  compressHTML: true,
  integrations: [sitemap({ filter: page => !/\/404\/?$/.test(page) })]
})
