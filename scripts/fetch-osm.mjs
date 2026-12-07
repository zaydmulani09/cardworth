import { fetchRetry, normalizeUrl, readJSON, sleep, usableSite, writeJSON } from './lib/util.mjs'

const ENDPOINTS = process.env.OSM_ENDPOINTS ? process.env.OSM_ENDPOINTS.split(',') : [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
]

const STATES = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ')
const TERRITORIES = 'PR GU VI AS MP'.split(' ')
const FRESH_DAYS = 25
const BUDGET = Number(process.env.OSM_MINUTES || 45) * 60000

function query(st, territory) {
  const area = territory
    ? `(area["ISO3166-2"="US-${st}"];area["ISO3166-1"="${st}"][admin_level=2];)->.a;`
    : `area["ISO3166-2"="US-${st}"]->.a;`
  return `[out:json][timeout:240];${area}nwr["amenity"="library"](area.a);out center tags qt;`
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

async function fetchState(st, territory) {
  const body = new URLSearchParams({ data: query(st, territory) })
  for (const ep of ENDPOINTS) {
    try {
      const res = await fetchRetry(ep, { method: 'POST', body }, 1, 200000)
      const text = await res.text()
      if (!text.trimStart().startsWith('{')) throw new Error('not JSON')
      const data = JSON.parse(text)
      if (data.remark && /runtime error|timed out|out of memory/i.test(data.remark)) throw new Error(data.remark.slice(0, 120))
      return data.elements || []
    } catch (e) {
      console.log(`  ${st} failed at ${new URL(ep).host}: ${e.message}`)
      await sleep(5000)
    }
  }
  return null
}

async function main() {
  const cache = await readJSON('raw/osm-states.json', {})
  const now = Date.now()
  let fetched = 0
  let failed = 0
  for (const st of [...STATES, ...TERRITORIES]) {
    const old = cache[st]
    if (old && now - Date.parse(old.at) < FRESH_DAYS * 864e5) continue
    if (Date.now() - now > BUDGET) {
      console.log(`${st}: out of time, keeping ${old ? 'the older copy' : 'nothing'}`)
      continue
    }
    const els = await fetchState(st, TERRITORIES.includes(st))
    if (els) {
      cache[st] = { at: new Date().toISOString(), libs: shape(els) }
      fetched++
      console.log(`${st}: ${cache[st].libs.length} libraries`)
      await writeJSON('raw/osm-states.json', cache)
    } else {
      failed++
      console.log(`${st}: no answer, keeping ${old ? 'the older copy' : 'nothing'}`)
    }
    await sleep(2000)
  }
  const out = Object.values(cache).flatMap(s => s.libs)
  await writeJSON('raw/osm.json', out)
  console.log(`osm: ${fetched} states fetched, ${failed} failed, ${out.length} libraries, ${out.filter(o => o.website).length} with a website`)
}

main().catch(e => {
  console.error(e)
  process.exit(1)
})
