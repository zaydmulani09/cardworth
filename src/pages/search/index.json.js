import { json } from '../../lib/api.js'
import { STATES, load } from '../../lib/data.js'

const r3 = n => Math.round(n * 1000) / 1000

export function GET() {
  const { libraries } = load()
  const libs = []
  const outs = []
  libraries.forEach((l, i) => {
    libs.push([l.name, l.city || '', l.st, l.slug, l.read ? l.perks.length : l.perks.length || -1, l.pop || 0])
    let placed = false
    for (const o of l.outlets) {
      const named = o[0] && o[0] !== l.name ? o[0] : 0
      if (o[3] == null) {
        if (named) outs.push([named, o[1] || '', i, null, null])
        continue
      }
      outs.push([named, o[1] || '', i, r3(o[3]), r3(o[4])])
      placed = true
    }
    if (!placed && l.geo) outs.push([0, l.city || '', i, r3(l.geo[0]), r3(l.geo[1])])
  })
  return json({ states: STATES, libs, outs })
}
