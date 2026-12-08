import { fetchOverture } from './fetch-overture.mjs'
import { haversine, hostOf, nameSim, nameTokens, normalizeUrl, readJSON, usableSite, writeJSON } from './lib/util.mjs'

const CELL = 0.02

function grid(points) {
  const g = new Map()
  for (const p of points) {
    const k = `${Math.floor(p.lat / CELL)},${Math.floor(p.lon / CELL)}`
    if (!g.has(k)) g.set(k, [])
    g.get(k).push(p)
  }
  return g
}

function near(g, lat, lon, r) {
  const span = Math.ceil(r / 111000 / CELL) + 1
  const cy = Math.floor(lat / CELL)
  const cx = Math.floor(lon / CELL)
  const out = []
  for (let y = cy - span; y <= cy + span; y++) {
    for (let x = cx - span * 2; x <= cx + span * 2; x++) {
      for (const p of g.get(`${y},${x}`) || []) {
        const d = haversine(lat, lon, p.lat, p.lon)
        if (d <= r) out.push([p, d])
      }
    }
  }
  return out
}

function plausible(url, names) {
  let u
  try {
    u = new URL(url)
  } catch {
    return false
  }
  const path = u.pathname.toLowerCase()
  if (/\/(story|stories|news|article|articles|blog|blogs|obituar|event|events|calendar)\b/.test(path) || /\/20\d\d\/\d{1,2}\//.test(path)) return false
  const host = u.hostname.toLowerCase().replace(/^www\./, '')
  if (/lib/.test(host) || /librar/.test(path)) return true
  const deep = path.split('/').filter(Boolean).length > 1
  const flatHost = host.replace(/[^a-z0-9]/g, '')
  const flatPath = path.replace(/[^a-z0-9]/g, '')
  for (const n of names) {
    const words = String(n || '').toLowerCase().replace(/^the\s+/, '').split(/[^a-z0-9]+/).filter(Boolean)
    const initials = words.map(w => w[0]).join('')
    const toks = nameTokens(n).filter(t => t.length >= 4)
    if ((initials.length >= 3 && flatHost.includes(initials)) || toks.some(t => flatHost.includes(t))) return !deep
    if (toks.some(t => flatPath.includes(t))) return true
  }
  return false
}

async function overture() {
  const saved = await readJSON('raw/overture.json', { libs: [] })
  if (process.env.GITHUB_ACTIONS !== 'true' && !process.env.OVERTURE) return saved
  try {
    return await fetchOverture()
  } catch (e) {
    console.log(`overture: kept the last copy (${String(e.message || e).split('\n')[0].slice(0, 120)})`)
    return saved
  }
}

async function main() {
  const ae = await readJSON('raw/ae.json')
  const outlets = await readJSON('raw/outlets.json')
  const osm = await readJSON('raw/osm.json', [])
  const wd = await readJSON('raw/wikidata.json', { libs: [], qsite: {} })
  const overrides = await readJSON('data/overrides.json', { websites: {} })
  const sys = new Map(ae.map(l => [l.id, l]))

  const targets = []
  for (const o of outlets) {
    if (!o.geo) continue
    targets.push({ id: o.id, name: o.name, sysName: sys.get(o.id)?.name || '', lat: o.geo[0], lon: o.geo[1], central: o.type === 'CE' })
  }
  for (const l of ae) {
    if (l.geo) targets.push({ id: l.id, name: l.name, sysName: l.name, lat: l.geo[0], lon: l.geo[1], central: true })
  }
  const g = grid(targets)

  const points = []
  for (const o of osm) {
    const site = o.website || o.wd.map(q => wd.qsite[q]).find(Boolean)
    if (site && usableSite(site)) points.push({ name: o.name, operator: o.operator, lat: o.lat, lon: o.lon, url: site, src: o.website ? 'osm' : 'osm+wikidata' })
  }
  for (const l of wd.libs) if (usableSite(l.website)) points.push({ name: l.name, lat: l.lat, lon: l.lon, url: l.website, src: 'wikidata' })
  const ov = await overture()
  let ovPoints = 0
  for (const l of ov.libs) {
    const url = (l.websites || []).map(normalizeUrl).find(u => u && usableSite(u))
    if (!url || !Number.isFinite(l.lat) || !Number.isFinite(l.lon)) continue
    points.push({ name: l.name, lat: l.lat, lon: l.lon, url, src: 'overture' })
    ovPoints++
  }

  const votes = new Map()
  let matched = 0
  for (const p of points) {
    let best = null
    for (const [t, d] of near(g, p.lat, p.lon, 1500)) {
      const sim = p.name ? Math.max(nameSim(p.name, t.name), nameSim(p.name, t.sysName), p.operator ? nameSim(p.operator, t.sysName) : 0) : 0
      const ok = p.name ? (d <= 120 && sim >= 0.25) || (d <= 500 && sim >= 0.5) || (d <= 1500 && sim >= 0.85) : d <= 60
      if (!ok) continue
      const score = sim * 2 - d / 1000 + (t.central ? 0.2 : 0)
      if (!best || score > best.score) best = { t, d, sim, score }
    }
    if (!best) continue
    if (p.src === 'overture' && !plausible(p.url, [p.name, best.t.name, best.t.sysName])) continue
    matched++
    const w = (best.t.central ? 3 : 1) + (p.src === 'wikidata' ? 1 : 0) + (p.src === 'overture' ? -0.5 : 0) + (best.sim >= 0.99 ? 1 : 0)
    if (!votes.has(best.t.id)) votes.set(best.t.id, [])
    votes.get(best.t.id).push({ url: p.url, host: hostOf(p.url), w, src: p.src })
  }

  const out = {}
  for (const [id, vs] of votes) {
    const byHost = new Map()
    for (const v of vs) {
      if (!byHost.has(v.host)) byHost.set(v.host, { w: 0, urls: new Map(), src: new Set() })
      const h = byHost.get(v.host)
      h.w += v.w
      h.urls.set(v.url, (h.urls.get(v.url) || 0) + v.w)
      h.src.add(v.src)
    }
    const [, top] = [...byHost.entries()].sort((a, b) => b[1].w - a[1].w)[0]
    const url = [...top.urls.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0]
    out[id] = { url, src: [...top.src].join(','), w: top.w }
  }
  for (const [id, url] of Object.entries(overrides.websites || {})) {
    if (!sys.has(id)) continue
    const u = normalizeUrl(url)
    if (u) out[id] = { url: u, src: 'fix', w: 99 }
    else delete out[id]
  }
  await writeJSON('raw/websites.json', out)
  const bySrc = {}
  for (const v of Object.values(out)) for (const s of v.src.split(',')) bySrc[s] = (bySrc[s] || 0) + 1
  console.log(`match: overture ${ov.release || 'none'} gave ${ovPoints} points, websites by source ${JSON.stringify(bySrc)}`)
  console.log(`match: ${points.length} points, ${matched} matched, ${Object.keys(out).length} of ${ae.length} libraries have a website`)
}

main().catch(e => {
  console.error(e)
  process.exit(1)
})
