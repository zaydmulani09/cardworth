import { fetchRetry, normalizeUrl, usableSite, writeJSON } from './lib/util.mjs'

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
]

const QUERY = `[out:json][timeout:900][maxsize:2000000000];
(area["ISO3166-1"="US"][admin_level=2];area["ISO3166-2"="US-PR"];)->.a;
nwr["amenity"="library"](area.a);
out center tags qt;`

async function main() {
  let data = null
  for (const ep of ENDPOINTS) {
    try {
      console.log('overpass', ep)
      const res = await fetchRetry(ep, { method: 'POST', body: new URLSearchParams({ data: QUERY }) }, 3, 1000000)
      data = await res.json()
      if (data?.elements?.length > 1000) break
      console.log('too few elements', data?.elements?.length)
      data = null
    } catch (e) {
      console.log('failed', ep, e.message)
    }
  }
  if (!data) throw new Error('could not reach OpenStreetMap')
  const out = []
  for (const el of data.elements) {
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
  await writeJSON('raw/osm.json', out)
  console.log(`osm: ${out.length} libraries, ${out.filter(o => o.website).length} with a website`)
}

main().catch(e => {
  console.error(e)
  process.exit(1)
})
