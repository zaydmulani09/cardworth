import { json } from '../../lib/api.js'
import { load } from '../../lib/data.js'

export function GET() {
  const { categories, perks, perkCounts } = load()
  return json({
    categories,
    perks: perks.map(p => ({ id: p.id, name: p.name, by: p.by || null, category: p.cat, blurb: p.blurb, hosts: p.hosts || [], libraries: perkCounts[p.id] || 0 }))
  })
}
