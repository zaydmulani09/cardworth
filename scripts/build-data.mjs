import { mkdir, readdir, rm } from 'node:fs/promises'
import { loadRecord, VERSION } from './crawl.mjs'
import { compile, detect } from './lib/detect.mjs'
import { readJSON, slugify, writeJSON } from './lib/util.mjs'

async function main() {
  const ae = await readJSON('raw/ae.json')
  const outlets = await readJSON('raw/outlets.json')
  const sites = await readJSON('raw/websites.json', {})
  const pls = await readJSON('raw/pls-meta.json', {})
  const zcta = await readJSON('data/zcta.json', { year: null })
  const catalog = await readJSON('catalog/perks.json')
  const overrides = await readJSON('data/overrides.json', {})
  const perks = compile(catalog)
  const known = new Set(perks.map(p => p.id))

  const byLib = new Map()
  for (const o of outlets) {
    if (!byLib.has(o.id)) byLib.set(o.id, [])
    byLib.get(o.id).push(o)
  }

  const states = new Map()
  const perkCounts = Object.fromEntries(perks.map(p => [p.id, 0]))
  const recCache = new Map()
  let withSite = 0
  let crawled = 0
  let withPerks = 0
  const now = new Date().toISOString().slice(0, 10)

  for (const l of ae) {
    const outs = (byLib.get(l.id) || [])
      .filter(o => o.type !== 'BM')
      .sort((a, b) => (a.type === 'CE' ? -1 : 0) - (b.type === 'CE' ? -1 : 0) || a.name.localeCompare(b.name))
    const geo = l.geo || outs.find(o => o.geo)?.geo || null
    const site = sites[l.id] || null
    let rec = null
    if (site) {
      withSite++
      if (!recCache.has(site.url)) recCache.set(site.url, await loadRecord(site.url))
      rec = recCache.get(site.url)
    }
    const pages = []
    const found = []
    if (rec && rec.status === 'ok') {
      crawled++
      for (const [id, hit] of detect(rec, perks)) {
        let pi = pages.indexOf(hit.page)
        if (pi < 0) pi = pages.push(hit.page) - 1
        found.push([id, hit.href, pi, hit.how === 'link' ? 'l' : 'n'])
      }
    }
    const fix = overrides.perks?.[l.id]
    if (fix) {
      for (const id of fix.remove || []) {
        const i = found.findIndex(f => f[0] === id)
        if (i >= 0) found.splice(i, 1)
      }
      for (const a of fix.add || []) {
        if (!known.has(a.id) || found.some(f => f[0] === a.id)) continue
        let pi = pages.indexOf(a.page)
        if (pi < 0) pi = pages.push(a.page) - 1
        found.push([a.id, a.href || a.page, pi, 'f'])
      }
    }
    found.sort((a, b) => perks.findIndex(p => p.id === a[0]) - perks.findIndex(p => p.id === b[0]))
    if (found.length) withPerks++
    for (const f of found) perkCounts[f[0]]++
    const crawl = site
      ? { status: rec ? rec.status : 'pending', at: rec ? rec.at.slice(0, 10) : null, pages: rec ? rec.pages.length : 0, final: rec?.final || null, err: rec?.err || null }
      : null
    const entry = {
      id: l.id,
      name: l.name,
      st: l.st,
      city: l.city,
      county: l.county,
      address: l.address,
      zip: l.zip,
      phone: l.phone,
      pop: l.pop,
      branches: l.branches,
      bookmobiles: l.bookmobiles,
      geo: geo ? [+geo[0].toFixed(5), +geo[1].toFixed(5)] : null,
      outlets: outs.map(o => [o.name, o.city, o.type, o.geo ? +o.geo[0].toFixed(4) : null, o.geo ? +o.geo[1].toFixed(4) : null, o.zip]),
      site: site ? { url: site.url, src: site.src } : null,
      crawl,
      pages,
      perks: found
    }
    if (!states.has(l.st)) states.set(l.st, [])
    states.get(l.st).push(entry)
  }

  await mkdir('data/libraries', { recursive: true })
  for (const f of await readdir('data/libraries')) await rm(`data/libraries/${f}`)
  for (const [st, list] of states) {
    const used = new Map()
    list.sort((a, b) => a.name.localeCompare(b.name) || (a.city || '').localeCompare(b.city || ''))
    for (const e of list) {
      let s = slugify(e.name) || slugify(e.id)
      if (used.has(s)) s = slugify(`${e.name} ${e.city || ''}`)
      if (used.has(s)) s = slugify(`${e.name} ${e.id}`)
      used.set(s, true)
      e.slug = s
    }
    await writeJSON(`data/libraries/${st}.json`, list)
  }
  const meta = {
    updated: now,
    survey: { year: pls.year || null, url: pls.url || null },
    zcta: zcta.year,
    crawlVersion: VERSION,
    libraries: ae.length,
    withSite,
    crawled,
    withPerks,
    perkCounts
  }
  await writeJSON('data/meta.json', meta, true)
  console.log(`build: ${ae.length} libraries, ${withSite} with a site, ${crawled} read, ${withPerks} with perks`)
  const top = Object.entries(perkCounts).sort((a, b) => b[1] - a[1])
  console.log(top.map(([k, v]) => `${k}=${v}`).join(' '))
  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFile } = await import('node:fs/promises')
    await appendFile(
      process.env.GITHUB_STEP_SUMMARY,
      `## Data refresh\n\n${ae.length} libraries, ${withSite} with a website, ${crawled} sites read, ${withPerks} with perks found.\n\n| Perk | Libraries |\n|---|---|\n${top.map(([k, v]) => `| ${k} | ${v} |`).join('\n')}\n`
    )
  }
}

main().catch(e => {
  console.error(e)
  process.exit(1)
})
