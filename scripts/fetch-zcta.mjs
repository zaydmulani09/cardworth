import { execFileSync } from 'node:child_process'
import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { fetchRetry, parseCSV, writeJSON } from './lib/util.mjs'

function parse(text) {
  const clean = text.replace(/^﻿/, '').replace(/[ \t]+\r?\n/g, '\n')
  const head = clean.slice(0, clean.indexOf('\n'))
  const sep = ['|', '\t', ','].sort((a, b) => head.split(b).length - head.split(a).length)[0]
  const rows = parseCSV(clean, sep)
  if (!rows.length) return {}
  const keys = Object.keys(rows[0])
  const col = re => keys.find(k => re.test(k.trim()))
  const zc = col(/^GEOID$/i)
  const la = col(/^INTPTLAT$/i)
  const lo = col(/^INTPTLONG?$/i)
  const out = {}
  if (!zc || !la || !lo) return out
  for (const r of rows) {
    const z = String(r[zc] ?? '').trim()
    const lat = Number(r[la])
    const lon = Number(r[lo])
    if (/^\d{5}$/.test(z) && Number.isFinite(lat) && Number.isFinite(lon)) out[z] = [+lat.toFixed(4), +lon.toFixed(4)]
  }
  return out
}

async function main() {
  const year = new Date().getUTCFullYear()
  for (const y of [year, year - 1, year - 2, year - 3]) {
    const url = `https://www2.census.gov/geo/docs/maps-data/data/gazetteer/${y}_Gazetteer/${y}_Gaz_zcta_national.zip`
    try {
      const buf = Buffer.from(await (await fetchRetry(url, {}, 2, 180000)).arrayBuffer())
      await writeFile('raw/zcta.zip', buf)
      await rm('raw/zcta', { recursive: true, force: true })
      execFileSync('unzip', ['-o', '-q', 'raw/zcta.zip', '-d', 'raw/zcta'])
      const file = (await readdir('raw/zcta')).find(f => /\.txt$/i.test(f))
      const zips = parse(await readFile(`raw/zcta/${file}`, 'utf8'))
      const n = Object.keys(zips).length
      if (n < 1000) {
        console.log(`zcta ${y}: only ${n} zip codes, trying an older file`)
        continue
      }
      await writeJSON('data/zcta.json', { year: y, zips })
      console.log(`zcta ${y}: ${n} zip codes`)
      return
    } catch (e) {
      console.log('no gazetteer for', y, e.message)
    }
  }
  console.log('zcta: no download, ZIP search keeps the last copy')
}

main().catch(e => {
  console.error(e)
  process.exit(1)
})
