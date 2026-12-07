import { json } from '../../lib/api.js'
import { load } from '../../lib/data.js'

export function GET() {
  const { meta, libraries, readCount, withPerks, withSite, perkCounts } = load()
  return json({ ...(meta || {}), libraries: libraries.length, withSite, crawled: readCount, withPerks, perkCounts })
}
