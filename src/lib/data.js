import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const root = process.cwd()

function read(path, fallback) {
  const file = join(root, path)
  if (!existsSync(file)) return fallback
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

export const REPO = 'https://github.com/zaydmulani09/cardworth'

export const STATES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut',
  DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois',
  IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana',
  NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York',
  NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania',
  RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah',
  VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
  PR: 'Puerto Rico', GU: 'Guam', VI: 'U.S. Virgin Islands', AS: 'American Samoa', MP: 'Northern Mariana Islands'
}

export const stateName = st => STATES[st] || st

const PER_YEAR = { month: 12, '4 weeks': 13, year: 1 }

export const annual = item => Math.round(item.amount * (PER_YEAR[item.per] || 12) * 100) / 100

export const money = (n, cents = false) =>
  '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 })

export const count = n => Number(n).toLocaleString('en-US')

export const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0)

export const libUrl = l => `/library/${l.st.toLowerCase()}/${l.slug}/`

export const perkUrl = id => `/perk/${id}/`

export const stateUrl = st => `/state/${st.toLowerCase()}/`

export function niceDate(iso) {
  if (!iso) return ''
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`)
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

export function shortUrl(u) {
  try {
    const x = new URL(u)
    const path = x.pathname.replace(/\/$/, '')
    return x.hostname.replace(/^www\./, '') + (path ? path : '')
  } catch {
    return u
  }
}

export function distanceMiles(a, b) {
  const r = Math.PI / 180
  const dLat = (b[0] - a[0]) * r
  const dLon = (b[1] - a[1]) * r
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLon / 2) ** 2
  return 3958.8 * 2 * Math.asin(Math.sqrt(h))
}

export function issueUrl(title, body) {
  const q = new URLSearchParams({ title, body })
  return `${REPO}/issues/new?${q}`
}

let cache

export function load() {
  if (cache) return cache
  const catalog = read('catalog/perks.json', { categories: [], perks: [] })
  const prices = read('catalog/prices.json', { items: [] })
  const cards = read('catalog/cards.json', { nationwide: [], statewide: [] })
  const meta = read('data/meta.json', null)
  const states = {}
  const dir = join(root, 'data/libraries')
  if (existsSync(dir)) {
    for (const f of readdirSync(dir).sort()) {
      if (!/^[A-Z]{2}\.json$/.test(f)) continue
      const list = read(`data/libraries/${f}`, [])
      if (list.length) states[f.slice(0, 2)] = list
    }
  }
  const perkById = new Map(catalog.perks.map(p => [p.id, p]))
  const catById = new Map(catalog.categories.map(c => [c.id, c]))
  const order = new Map(catalog.perks.map((p, i) => [p.id, i]))
  const libraries = []
  for (const list of Object.values(states)) {
    for (const l of list) {
      l.perks = (l.perks || []).filter(p => perkById.has(p[0]))
      l.read = l.crawl?.status === 'ok'
      l.ids = new Set(l.perks.map(p => p[0]))
      libraries.push(l)
    }
  }
  const readCount = libraries.filter(l => l.read).length
  const perkCounts = Object.fromEntries(catalog.perks.map(p => [p.id, 0]))
  for (const l of libraries) for (const id of l.ids) perkCounts[id]++
  const items = prices.items.map(i => ({ ...i, yearly: annual(i) }))
  for (const i of items) {
    i.libraries = libraries.filter(l => i.replacedBy.some(id => l.ids.has(id))).length
  }
  cache = {
    meta,
    hasData: libraries.length > 0,
    catalog,
    perks: catalog.perks,
    categories: catalog.categories,
    perkById,
    catById,
    order,
    prices: { ...prices, items },
    cards,
    states,
    libraries,
    readCount,
    perkCounts,
    withPerks: libraries.filter(l => l.ids.size).length,
    withSite: libraries.filter(l => l.site).length
  }
  return cache
}

export function coveredItems(lib) {
  const { prices } = load()
  return prices.items
    .map(i => ({ ...i, by: i.replacedBy.filter(id => lib.ids.has(id)) }))
    .filter(i => i.by.length)
}

export function worth(items) {
  return Math.round(items.filter(i => i.default).reduce((s, i) => s + i.yearly, 0))
}

export function groupPerks(lib) {
  const { categories, perkById } = load()
  const groups = []
  for (const c of categories) {
    const rows = lib.perks
      .filter(p => perkById.get(p[0]).cat === c.id)
      .map(([id, href, page, how]) => ({ perk: perkById.get(id), href, page: lib.pages[page], how }))
    if (rows.length) groups.push({ cat: c, rows })
  }
  return groups
}

export function nearby(lib, n = 5) {
  const { states } = load()
  if (!lib.geo) return []
  return (states[lib.st] || [])
    .filter(o => o !== lib && o.geo)
    .map(o => ({ lib: o, mi: distanceMiles(lib.geo, o.geo) }))
    .sort((a, b) => a.mi - b.mi)
    .slice(0, n)
}

export function cardsFor(st) {
  const { cards } = load()
  return { statewide: cards.statewide.filter(c => c.st === st), nationwide: cards.nationwide }
}

export function statusLine(lib) {
  if (!lib.site) return { kind: 'nosite', text: 'We could not find a website for this library in public directories yet.' }
  const c = lib.crawl
  if (!c || c.status === 'pending') return { kind: 'pending', text: 'We have not read this library\'s website yet. It is in line for the next refresh.' }
  if (c.status === 'robots') return { kind: 'robots', text: 'This library\'s website asks automated readers like ours not to visit, so we did not read it.' }
  if (c.status === 'error') return { kind: 'error', text: `We could not load this library's website${c.at ? ` on ${niceDate(c.at)}` : ''}. We will try again at the next refresh.` }
  if (!lib.perks.length) return { kind: 'none', text: `We read ${c.pages} ${c.pages === 1 ? 'page' : 'pages'} of their website and did not spot any of the services we track. Many libraries list them on a page we could not reach, so check their site too.` }
  return { kind: 'ok', text: `Found on ${c.pages} ${c.pages === 1 ? 'page' : 'pages'} of their website, read ${niceDate(c.at)}.` }
}
