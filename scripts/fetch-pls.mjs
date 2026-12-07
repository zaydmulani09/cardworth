import { execFileSync } from 'node:child_process'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fetchRetry, num, parseCSV, titleCase, writeJSON } from './lib/util.mjs'

const PAGES = [
  'https://www.imls.gov/research-evaluation/data-collection/public-libraries-survey',
  'https://www.imls.gov/research-evaluation/data-collection/public-libraries-survey/explore-pls-data/pls-data'
]
const KNOWN = ['https://www.imls.gov/sites/default/files/2026-06/pls_fy2024_csv.zip']

async function discover() {
  const found = new Map()
  for (const page of PAGES) {
    try {
      const html = await (await fetchRetry(page, {}, 2, 60000)).text()
      for (const m of html.matchAll(/href="([^"]*?pls_fy(\d{4})_csv\.zip)"/gi)) {
        found.set(new URL(m[1], page).toString(), Number(m[2]))
      }
    } catch (e) {
      console.log('discover failed', page, e.message)
    }
  }
  for (const k of KNOWN) if (!found.has(k)) found.set(k, Number(k.match(/fy(\d{4})/)[1]))
  return [...found.entries()].sort((a, b) => b[1] - a[1])
}

async function walk(dir) {
  const out = []
  for (const name of await readdir(dir)) {
    const p = join(dir, name)
    if ((await stat(p)).isDirectory()) out.push(...(await walk(p)))
    else out.push(p)
  }
  return out
}

const fmtPhone = p => {
  const d = String(p || '').replace(/\D/g, '')
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : null
}
const coord = (lat, lon) => {
  const a = num(lat)
  const b = num(lon)
  if (a === null || b === null || a === 0 || b === 0 || Math.abs(a) > 90 || Math.abs(b) > 180) return null
  return [a, b]
}
const clean = s => (s && !/^-\d$/.test(s) && s !== 'M' ? s : null)

async function main() {
  await mkdir('raw', { recursive: true })
  const candidates = await discover()
  let year = null
  let used = null
  for (const [url, y] of candidates) {
    try {
      console.log('downloading', url)
      const buf = Buffer.from(await (await fetchRetry(url, {}, 3, 300000)).arrayBuffer())
      await writeFile('raw/pls.zip', buf)
      year = y
      used = url
      break
    } catch (e) {
      console.log('failed', url, e.message)
    }
  }
  if (!used) throw new Error('could not download the Public Libraries Survey')
  await rm('raw/pls', { recursive: true, force: true })
  execFileSync('unzip', ['-o', '-q', 'raw/pls.zip', '-d', 'raw/pls'])
  let ae = null
  let outlets = null
  for (const f of await walk('raw/pls')) {
    if (!/\.csv$/i.test(f)) continue
    const text = (await readFile(f)).toString('latin1')
    const head = text.slice(0, 4000).split(/\r?\n/)[0]
    if (/\bFSCSKEY\b/.test(head) && /\bPOPU_LSA\b/.test(head) && /\bCENTLIB\b/.test(head)) ae = parseCSV(text)
    else if (/\bC_OUT_TY\b/.test(head) && /\bFSCSKEY\b/.test(head)) outlets = parseCSV(text)
  }
  if (!ae || !outlets) throw new Error('could not find the library and outlet files in the survey zip')
  const libs = ae
    .map(r => ({
      id: r.FSCSKEY,
      name: titleCase(r.LIBNAME),
      address: titleCase(clean(r.ADDRESS)),
      city: titleCase(clean(r.CITY)),
      zip: clean(r.ZIP),
      st: r.STABR,
      county: titleCase(clean(r.CNTY)),
      phone: fmtPhone(r.PHONE),
      pop: Math.max(0, num(r.POPU_LSA) || 0),
      central: Math.max(0, num(r.CENTLIB) || 0),
      branches: Math.max(0, num(r.BRANLIB) || 0),
      bookmobiles: Math.max(0, num(r.BKMOB) || 0),
      geo: coord(r.LATITUDE, r.LONGITUD)
    }))
    .filter(l => l.id && l.name && l.st)
  const outs = outlets
    .map(r => ({
      id: r.FSCSKEY,
      seq: r.FSCS_SEQ,
      name: titleCase(r.LIBNAME),
      address: titleCase(clean(r.ADDRESS)),
      city: titleCase(clean(r.CITY)),
      zip: clean(r.ZIP),
      type: r.C_OUT_TY,
      geo: coord(r.LATITUDE, r.LONGITUD)
    }))
    .filter(o => o.id && o.name)
  await writeJSON('raw/ae.json', libs)
  await writeJSON('raw/outlets.json', outs)
  await writeJSON('raw/pls-meta.json', { year, url: used, libraries: libs.length, outlets: outs.length })
  console.log(`survey FY${year}: ${libs.length} libraries, ${outs.length} outlets`)
}

main().catch(e => {
  console.error(e)
  process.exit(1)
})
