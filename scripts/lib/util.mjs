import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export const UA = 'CardWorthBot/1.0 (+https://github.com/zaydmulani09/cardworth)'

export const sleep = ms => new Promise(r => setTimeout(r, ms))

export async function readJSON(path, fallback) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (e) {
    if (fallback !== undefined) return fallback
    throw e
  }
}

export async function writeJSON(path, data, pretty = false) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, pretty ? JSON.stringify(data, null, 2) + '\n' : JSON.stringify(data))
}

export async function fetchRetry(url, opts = {}, tries = 4, timeout = 120000) {
  let last
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        ...opts,
        headers: { 'user-agent': UA, ...(opts.headers || {}) },
        signal: AbortSignal.timeout(timeout)
      })
      if (res.ok) return res
      last = new Error(`${res.status} ${res.statusText} for ${url}`)
      if (res.status < 500 && res.status !== 429) break
    } catch (e) {
      last = e
    }
    await sleep(3000 * (i + 1) ** 2)
  }
  throw last
}

export function parseCSV(text, sep = ',') {
  const rows = []
  let row = []
  let field = ''
  let q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else q = false
      } else field += c
    } else if (c === '"') q = true
    else if (c === sep) {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      field = ''
      if (row.length > 1 || row[0] !== '') rows.push(row)
      row = []
    } else field += c
  }
  if (field !== '' || row.length) {
    row.push(field)
    rows.push(row)
  }
  const head = rows.shift().map(h => h.trim().replace(/^﻿/, ''))
  return rows.map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])))
}

export function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371000
  const toRad = d => (d * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}

export function slugify(s) {
  return String(s)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '')
}

const STOP = new Set([
  'the', 'of', 'and', 'public', 'library', 'libraries', 'branch', 'memorial', 'free', 'district', 'system',
  'association', 'inc', 'at', 'a', 'center', 'centre', 'regional', 'community', 'municipal', 'city', 'town',
  'township', 'village', 'county', 'twp', 'pl', 'lib', 'bibliotheca', 'biblioteca'
])

export function nameTokens(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\bst\.?\s/g, 'saint ')
    .replace(/\bmt\.?\s/g, 'mount ')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(t => t && !STOP.has(t))
}

export function nameSim(a, b) {
  const A = new Set(nameTokens(a))
  const B = new Set(nameTokens(b))
  if (!A.size || !B.size) return 0
  let inter = 0
  for (const t of A) if (B.has(t)) inter++
  return inter / Math.min(A.size, B.size)
}

export function num(v) {
  if (v === undefined || v === null || v === '') return null
  const n = Number(String(v).replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

export function titleCase(s) {
  if (!s) return s
  if (s !== s.toUpperCase()) return s
  const small = new Set(['of', 'and', 'the', 'in', 'at', 'for', 'on', 'de', 'la', 'del', 'y'])
  return s
    .toLowerCase()
    .split(/(\s+|-|\/)/)
    .map((w, i) => {
      if (/^\s+$|^-$|^\//.test(w)) return w
      if (i > 0 && small.has(w)) return w
      if (/^(ii|iii|iv|vi|vii|viii|ix|xi)$/.test(w)) return w.toUpperCase()
      if (/^mc[a-z]/.test(w)) return 'Mc' + w[2].toUpperCase() + w.slice(3)
      if (/^o'[a-z]/.test(w)) return "O'" + w[2].toUpperCase() + w.slice(3)
      return w.charAt(0).toUpperCase() + w.slice(1)
    })
    .join('')
}

export function normalizeUrl(u) {
  if (!u) return null
  let s = String(u).trim().split(/[;\s]/)[0]
  if (!s) return null
  if (!/^https?:\/\//i.test(s)) {
    if (/^\/\//.test(s)) s = 'https:' + s
    else s = 'https://' + s.replace(/^\/+/, '')
  }
  try {
    const url = new URL(s)
    if (!/^https?:$/.test(url.protocol)) return null
    if (!url.hostname.includes('.')) return null
    url.hash = ''
    url.hostname = url.hostname.toLowerCase()
    return url.toString()
  } catch {
    return null
  }
}

export function hostOf(u) {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\d?\./, '')
  } catch {
    return ''
  }
}

const BAD_HOSTS = [
  'facebook.com', 'fb.com', 'instagram.com', 'twitter.com', 'x.com', 'youtube.com', 'tiktok.com', 'linkedin.com',
  'yelp.com', 'google.com', 'goo.gl', 'maps.app.goo.gl', 'bit.ly', 'wikipedia.org', 'wikidata.org',
  'tripadvisor.com', 'foursquare.com', 'nextdoor.com', 'pinterest.com', 'linktr.ee', 'mapquest.com',
  'openstreetmap.org', 'apple.com', 'bing.com', 'littlefreelibrary.org', 'beacons.ai', 'linkin.bio',
  'librarytechnology.org'
]

const DIRECTORY_PAGES = /nlc\.nebraska\.gov\/scripts\/libraries\//i

export function usableSite(u) {
  const h = hostOf(u)
  if (!h) return false
  if (h === 'sites.google.com') return true
  if (DIRECTORY_PAGES.test(u)) return false
  return !BAD_HOSTS.some(b => h === b || h.endsWith('.' + b))
}

export async function pool(items, size, fn) {
  let i = 0
  const workers = Array.from({ length: size }, async () => {
    while (i < items.length) {
      const idx = i++
      await fn(items[idx], idx)
    }
  })
  await Promise.all(workers)
}
