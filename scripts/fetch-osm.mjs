import { fetchRetry, normalizeUrl, readJSON, sleep, usableSite, writeJSON } from './lib/util.mjs'

const ENDPOINTS = process.env.OSM_ENDPOINTS ? process.env.OSM_ENDPOINTS.split(',') : [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
]

const FRESH_DAYS = 25
const BUDGET = Number(process.env.OSM_MINUTES || 45) * 60000
const PER_TILE = 300

function tiles(points) {
  const out = []
  const split = (s, w, size, pts) => {
    if (!pts.length) return
    if (pts.length <= PER_TILE || size <= 0.5) return out.push(`${s},${w},${size}`)
    const h = size / 2
    for (const [ds, dw] of [[0, 0], [0, h], [h, 0], [h, h]]) {
      const a = s + ds
      const b = w + dw
      split(a, b, h, pts.filter(([lat, lon]) => lat >= a && lat < a + h && lon >= b && lon < b + h))
    }
  }
  const top = new Map()
  for (const p of points) {
    const k = `${Math.floor(p[0] / 8) * 8},${Math.floor(p[1] / 8) * 8}`
    if (!top.has(k)) top.set(k, [])
    top.get(k).push(p)
  }
  for (const [k, pts] of top) {
    const [s, w] = k.split(',').map(Number)
    split(s, w, 8, pts)
  }
  return out
}

function query(key) {
  const [s, w, size] = key.split(',').map(Number)
  const west = Math.max(-180, w)
  const east = Math.min(180, w + size)
  const north = Math.min(90, s + size)
  return `[out:json][timeout:150][bbox:${Math.max(-90, s)},${west},${north},${east}];nwr["amenity"="library"];out center tags qt;`
}

function shape(elements) {
  const out = []
  for (const el of elements) {
    const t = el.tags || {}
    const lat = el.lat ?? el.center?.lat
    const lon = el.lon ?? el.center?.lon
    if (lat === undefined || lon === undefined) continue
    const sites = [t.website, t['contact:website'], t.url, t['operator:website']]
      .map(normalizeUrl)
      .filter(u => u && usableSite(u))
    const wd = [t.wikidata, t['operator:wikidata'], t['brand:wikidata']]
      .flatMap(v => String(v || '').split(';'))
      .map(s => s.trim())
      .filter(s => /^Q\d+$/.test(s))
    if (!t.name && !sites.length) continue
    out.push({ osm: `${el.type[0]}${el.id}`, lat, lon, name: t.name || null, operator: t.operator || null, website: sites[0] || null, wd })
  }
  return out
}

async function fetchTile(key, turn) {
  const body = new URLSearchParams({ data: query(key) })
  for (let j = 0; j < ENDPOINTS.length; j++) {
    const ep = ENDPOINTS[(turn + j) % ENDPOINTS.length]
    try {
      const res = await fetchRetry(ep, { method: 'POST', body }, 1, 170000)
      const text = await res.text()
      if (!text.trimStart().startsWith('{')) throw new Error('not JSON')
      const data = JSON.parse(text)
      if (data.remark && /runtime error|timed out|out of memory/i.test(data.remark)) throw new Error(data.remark.slice(0, 120))
      return data.elements || []
    } catch (e) {
      console.log(`  ${key} failed at ${new URL(ep).host}: ${String(e.message || e).slice(0, 80)}`)
      await sleep(3000)
    }
  }
  return null
}

async function main() {
  const ae = await readJSON('raw/ae.json')
  const outlets = await readJSON('raw/outlets.json', [])
  const points = [...outlets.map(o => o.geo), ...ae.map(l => l.geo)].filter(Boolean)
  const keys = tiles(points)
  const cache = await readJSON('raw/osm-tiles.json', {})
  const start = Date.now()
  let todo = keys.filter(k => !(cache[k] && start - Date.parse(cache[k].at) < FRESH_DAYS * 864e5))
  console.log(`osm: ${keys.length} tiles, ${todo.length} to fetch`)
  let turn = 0
  let pass = 0
  while (todo.length && Date.now() - start < BUDGET) {
    pass++
    const left = []
    for (const k of todo) {
      if (Date.now() - start > BUDGET) {
        left.push(k)
        continue
      }
      const els = await fetchTile(k, turn++)
      if (els) {
        cache[k] = { at: new Date().toISOString(), libs: shape(els) }
        await writeJSON('raw/osm-tiles.json', cache)
      } else left.push(k)
      await sleep(1500)
    }
    console.log(`osm: pass ${pass} got ${todo.length - left.length} tiles, ${left.length} left`)
    todo = left
    if (todo.length) await sleep(15000)
  }
  const states = await readJSON('raw/osm-states.json', {})
  const seen = new Set()
  const out = []
  for (const group of [...Object.values(cache), ...Object.values(states)]) {
    for (const l of group.libs) {
      if (seen.has(l.osm)) continue
      seen.add(l.osm)
      out.push(l)
    }
  }
  await writeJSON('raw/osm.json', out)
  console.log(`osm: ${keys.length - todo.length} of ${keys.length} tiles, ${out.length} libraries, ${out.filter(o => o.website).length} with a website`)
}

main().catch(e => {
  console.error(e)
  process.exit(1)
})
