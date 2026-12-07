import { fetchRetry, normalizeUrl, readJSON, sleep, usableSite, writeJSON } from './lib/util.mjs'

const EP = 'https://query.wikidata.org/sparql'

async function sparql(q) {
  const res = await fetchRetry(EP, {
    method: 'POST',
    headers: { accept: 'application/sparql-results+json', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ query: q })
  }, 4, 300000)
  return (await res.json()).results.bindings
}

const LIBS = `SELECT ?item ?itemLabel ?website ?coord WHERE {
  VALUES ?type { wd:Q28564 wd:Q7075 }
  ?item wdt:P31/wdt:P279? ?type ;
        wdt:P17 wd:Q30 ;
        wdt:P856 ?website ;
        wdt:P625 ?coord .
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}`

async function main() {
  const libs = []
  try {
    const rows = await sparql(LIBS)
    const seen = new Set()
    for (const r of rows) {
      const m = r.coord?.value?.match(/Point\(([-\d.]+) ([-\d.]+)\)/)
      const website = normalizeUrl(r.website?.value)
      if (!m || !website || !usableSite(website)) continue
      const key = r.item.value
      if (seen.has(key)) continue
      seen.add(key)
      libs.push({ qid: key.split('/').pop(), name: r.itemLabel?.value || null, lat: Number(m[2]), lon: Number(m[1]), website })
    }
  } catch (e) {
    console.log('library query failed', e.message)
  }
  const osm = await readJSON('raw/osm.json', [])
  const qids = [...new Set(osm.flatMap(o => o.wd))]
  const qsite = {}
  for (let i = 0; i < qids.length; i += 250) {
    const batch = qids.slice(i, i + 250)
    try {
      const rows = await sparql(`SELECT ?item ?website WHERE { VALUES ?item { ${batch.map(q => 'wd:' + q).join(' ')} } ?item wdt:P856 ?website . }`)
      for (const r of rows) {
        const q = r.item.value.split('/').pop()
        const w = normalizeUrl(r.website.value)
        if (w && usableSite(w) && !qsite[q]) qsite[q] = w
      }
    } catch (e) {
      console.log('qid batch failed', e.message)
    }
    await sleep(1500)
  }
  await writeJSON('raw/wikidata.json', { libs, qsite })
  console.log(`wikidata: ${libs.length} libraries with sites, ${Object.keys(qsite).length} linked items with sites`)
}

main().catch(e => {
  console.error(e)
  process.exit(1)
})
