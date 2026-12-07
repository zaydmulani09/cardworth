import { execFileSync } from 'node:child_process'
import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { fetchRetry, parseCSV, writeJSON } from './lib/util.mjs'

async function main() {
  const year = new Date().getUTCFullYear()
  let got = null
  for (const y of [year, year - 1, year - 2, year - 3]) {
    const url = `https://www2.census.gov/geo/docs/maps-data/data/gazetteer/${y}_Gazetteer/${y}_Gaz_zcta_national.zip`
    try {
      const buf = Buffer.from(await (await fetchRetry(url, {}, 2, 180000)).arrayBuffer())
      await writeFile('raw/zcta.zip', buf)
      got = y
      break
    } catch (e) {
      console.log('no gazetteer for', y, e.message)
    }
  }
  if (!got) throw new Error('could not download ZIP code centroids')
  await rm('raw/zcta', { recursive: true, force: true })
  execFileSync('unzip', ['-o', '-q', 'raw/zcta.zip', '-d', 'raw/zcta'])
  const file = (await readdir('raw/zcta')).find(f => /\.txt$/i.test(f))
  const rows = parseCSV((await readFile(`raw/zcta/${file}`, 'utf8')).replace(/[ \t]+\r?\n/g, '\n'), '\t')
  const out = {}
  for (const r of rows) {
    const z = r.GEOID
    const lat = Number(r.INTPTLAT)
    const lon = Number(r.INTPTLONG ?? r['INTPTLONG'.padEnd(10)])
    if (/^\d{5}$/.test(z) && Number.isFinite(lat) && Number.isFinite(lon)) out[z] = [+lat.toFixed(4), +lon.toFixed(4)]
  }
  await writeJSON('data/zcta.json', { year: got, zips: out })
  console.log(`zcta ${got}: ${Object.keys(out).length} zip codes`)
}

main().catch(e => {
  console.error(e)
  process.exit(1)
})
