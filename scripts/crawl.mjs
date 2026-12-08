import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { gunzipSync, gzipSync } from 'node:zlib'
import { anyNameRe } from './lib/detect.mjs'
import { extract } from './lib/html.mjs'
import { parseRobots, robotsAllows } from './lib/robots.mjs'
import { UA, hostOf, pool, readJSON, sleep, writeJSON } from './lib/util.mjs'

export const VERSION = 2
const MAX_PAGES = Number(process.env.CRAWL_MAX_PAGES || 14)
const CONCURRENCY = Number(process.env.CRAWL_CONCURRENCY || 32)
const DEADLINE = Date.now() + Number(process.env.CRAWL_MINUTES || 300) * 60000
const PUBLISH_EVERY = (Number(process.env.CRAWL_PUBLISH_MINUTES) || (process.env.GITHUB_ACTIONS === 'true' ? 40 : 0)) * 60000
const MAX_AGE = Number(process.env.CRAWL_MAX_AGE_DAYS || 25) * 86400000
const SITE_MS = Number(process.env.CRAWL_SITE_MINUTES || 4) * 60000
const DELAY = 700
const MAX_BYTES = 3 * 1024 * 1024

const STRONG = /\b(e-?resources?|electronic resources?|online resources?|digital (library|resources?|collections?|content|media|services|branch|materials|downloads?)|databases?|research (and|&) learn|e-?library|e-?media|e-?content|downloadables?|online learning|learn(ing)? online|virtual (library|branch)|resources? a-z|a-z (list|resources|databases)|free (online|digital) (resources|services)|stream(ing)? (and|&) download)\b/i
const MEDIUM = /\b(research|e-?books?|audiobooks?|e-?audio|stream(ing)?|digital|magazines|newspapers|languages?|learning|online|download|eresources|resources|24\/7|kids|teens|tools)\b/i
const STRONG_PATH = /(e-?resources?|electronic-resources|online-resources|digital-(library|resources|branch|content|media)|databases?|elibrary|emedia|econtent|downloadables?|az\.php|\/az(\/|$)|a-z|research-and-learn|research-learn|online-learning|virtual-(library|branch))/i
const MEDIUM_PATH = /(research|ebooks?|audiobooks?|stream|digital|online|learn|download|resources)/i
const SKIP_TEXT = /\b(log ?in|sign ?in|my account|register|calendar|events?|donat|volunteer|jobs?|employment|board|meetings?|agendas?|minutes|polic(y|ies)|news|blog|press|staff|contact|hours|directions|locations?|room|newsletter|annual report|budget|privacy|accessibility|faq|renew|pay|fines?|holds?|search the catalog)\b/i
const SKIP_URL = /\.(pdf|docx?|xlsx?|pptx?|jpe?g|png|gif|webp|svg|zip|mp3|mp4|mov|ics|xml|rss)(\?|$)|\/(wp-login|login|logout|account|cart|calendar|events?)(\/|$|\?)|[?&](replytocom|share|print)=/i
const SHARED = /^(sites\.google\.com|.*\.wixsite\.com|.*\.weebly\.com|.*\.wordpress\.com|.*\.squarespace\.com|.*\.blogspot\.com)$/
const PUBLIC_SUFFIX = /^([a-z]{2}\.us|(lib|k12|ci|co|cc|tec|state|dst|gen|mus|pvt|isa|nsn)\.[a-z]{2}\.us|[a-z]{2,6})$/
const SOCIAL = /(^|\.)(facebook|instagram|twitter|x|youtube|tiktok|pinterest|flickr|linktr|google|goo|apple|vimeo|yelp|tripadvisor)\.(com|ee|gl)$/

function scoreLink(href, text) {
  let u
  try {
    u = new URL(href)
  } catch {
    return 0
  }
  if (SKIP_URL.test(href)) return 0
  if (/\/\d{4}\/\d{2}\//.test(u.pathname)) return 0
  let s = 0
  if (STRONG.test(text)) s += 5
  else if (MEDIUM.test(text)) s += 2
  if (STRONG_PATH.test(u.pathname + u.search)) s += 4
  else if (MEDIUM_PATH.test(u.pathname)) s += 1
  if (/libguides\.com$/i.test(u.hostname) && /az|database/i.test(u.pathname)) s += 4
  if (SKIP_TEXT.test(text) && s < 5) return 0
  return s
}

function pageIsRes(url, title, item) {
  if (item.depth > 0 && item.score >= 5) return true
  let path = ''
  try {
    path = new URL(url).pathname + new URL(url).search
  } catch {}
  return STRONG_PATH.test(path) || STRONG.test(title)
}

const hostState = new Map()
function withHost(host, fn) {
  const st = hostState.get(host) || { chain: Promise.resolve(), last: 0 }
  hostState.set(host, st)
  const run = st.chain.then(async () => {
    const wait = st.last + DELAY - Date.now()
    if (wait > 0) await sleep(wait)
    try {
      return await fn()
    } finally {
      st.last = Date.now()
    }
  })
  st.chain = run.catch(() => {})
  return run
}

async function rawFetch(url, timeout = 20000) {
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', 'accept-language': 'en-US,en;q=0.8' },
    signal: AbortSignal.timeout(timeout)
  })
  const type = res.headers.get('content-type') || ''
  if (!res.ok || (type && !/html|xml|text\/plain/i.test(type))) {
    try {
      await res.body?.cancel()
    } catch {}
    return { status: res.status, url: res.url, type, html: null }
  }
  const reader = res.body.getReader()
  const chunks = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    size += value.length
    if (size > MAX_BYTES) {
      try {
        await reader.cancel()
      } catch {}
      break
    }
  }
  const buf = Buffer.concat(chunks)
  const cs = (type.match(/charset=([\w-]+)/i) || [])[1]
  let html
  try {
    html = new TextDecoder(cs && /1252|8859|latin/i.test(cs) ? 'windows-1252' : 'utf-8').decode(buf)
  } catch {
    html = buf.toString('utf8')
  }
  return { status: res.status, url: res.url, type, html }
}

async function get(url) {
  try {
    return await rawFetch(url)
  } catch (e) {
    if (url.startsWith('https://')) {
      try {
        return await rawFetch('http://' + url.slice(8))
      } catch {}
    }
    return { status: 0, url, err: String(e?.cause?.code || e?.name || e?.message || e).slice(0, 80), html: null }
  }
}

const robotsCache = new Map()
async function robotsFor(origin) {
  if (!robotsCache.has(origin)) {
    robotsCache.set(
      origin,
      (async () => {
        try {
          const host = new URL(origin).hostname
          const r = await withHost(host, () => rawFetch(origin + '/robots.txt', 10000))
          if (r.status >= 400 && r.status < 500) return []
          if (!r.html) return []
          return parseRobots(r.html)
        } catch {
          return []
        }
      })()
    )
  }
  return robotsCache.get(origin)
}

async function allowed(url) {
  try {
    const u = new URL(url)
    const groups = await robotsFor(u.origin)
    return robotsAllows(groups, 'CardWorthBot', u.pathname + u.search)
  } catch {
    return false
  }
}

const norm = u => {
  try {
    const x = new URL(u)
    x.hash = ''
    return (x.hostname.replace(/^www\./, '') + x.pathname.replace(/\/+$/, '') + x.search).toLowerCase()
  } catch {
    return u
  }
}

export async function crawlSite(seed, nameRe) {
  const started = Date.now()
  const rec = { v: VERSION, seed, at: new Date().toISOString(), status: 'ok', final: null, pages: [], links: [], err: null }
  const seen = new Set()
  const queue = [{ url: seed, score: 100, depth: 0 }]
  const sh = hostOf(seed)
  if (!SHARED.test(sh)) {
    try {
      const u = new URL(seed)
      if (u.pathname.length > 1) queue.push({ url: u.origin + '/', score: /lib|bibl/i.test(sh) ? 90 : 50, depth: 0 })
    } catch {}
  }
  let base = sh
  let prefix = ''
  const inScope = href => {
    try {
      const u = new URL(href)
      const h = u.hostname.toLowerCase().replace(/^www\d?\./, '')
      if (/libguides\.com$/.test(h)) return true
      if (SHARED.test(base)) return h === base && u.pathname.toLowerCase().startsWith(prefix)
      if (h === base || h.endsWith('.' + base)) return true
      return base.endsWith('.' + h) && h.split('.').length >= 2 && !PUBLIC_SUFFIX.test(h)
    } catch {
      return false
    }
  }
  const linkKeys = new Set()
  let blocked = 0
  let failed = 0
  while (queue.length && rec.pages.length < MAX_PAGES && Date.now() < DEADLINE && Date.now() - started < SITE_MS) {
    queue.sort((a, b) => b.score - a.score)
    const item = queue.shift()
    const key = norm(item.url)
    if (seen.has(key)) continue
    seen.add(key)
    if (!(await allowed(item.url))) {
      blocked++
      continue
    }
    let host
    try {
      host = new URL(item.url).hostname
    } catch {
      continue
    }
    let r = await withHost(host, () => get(item.url))
    if (r.html && rec.pages.length === 0) {
      const ex = extract(r.html.slice(0, 20000), r.url)
      if (ex.refresh && norm(ex.refresh) !== norm(r.url) && ex.links.length < 5) {
        const nh = new URL(ex.refresh).hostname
        r = await withHost(nh, () => get(ex.refresh))
      }
    }
    if (!r.html) {
      failed++
      if (!rec.pages.length && item.depth === 0) rec.err = r.err || `http ${r.status}`
      continue
    }
    seen.add(norm(r.url))
    if (!rec.final) {
      rec.final = r.url
      base = hostOf(r.url) || base
      if (SHARED.test(base)) {
        const segs = new URL(r.url).pathname.toLowerCase().split('/').filter(Boolean)
        prefix = '/' + segs.slice(0, base === 'sites.google.com' ? 2 : 0).join('/')
      }
    }
    const ex = extract(r.html, r.url)
    const res = pageIsRes(r.url, ex.title, item)
    const pi = rec.pages.length
    rec.pages.push({ url: r.url, title: ex.title, res })
    for (const [href, text] of ex.links) {
      const scope = inScope(href)
      const h = hostOf(href)
      if (!scope && !SOCIAL.test(h)) {
        const k = href + '|' + text
        if (!linkKeys.has(k) && rec.links.length < 4000) {
          linkKeys.add(k)
          rec.links.push([href, text, pi])
        }
      } else if (scope && text && nameRe.test(text)) {
        const k = href + '|' + text
        if (!linkKeys.has(k) && rec.links.length < 4000) {
          linkKeys.add(k)
          rec.links.push([href, text, pi])
        }
      }
      if (scope && item.depth < 2) {
        const s = scoreLink(href, text)
        const min = item.depth === 0 ? 2 : 5
        if (s >= min && queue.length < 400 && !seen.has(norm(href))) queue.push({ url: href, score: s, depth: item.depth + 1 })
      }
    }
  }
  if (!rec.pages.length) rec.status = blocked && !failed ? 'robots' : 'error'
  rec.ms = Date.now() - started
  return rec
}

export const keyFor = url => createHash('sha1').update(url).digest('hex').slice(0, 20)

export async function loadRecord(url) {
  try {
    return JSON.parse(gunzipSync(await readFile(`raw/crawl/${keyFor(url)}.json.gz`)).toString('utf8'))
  } catch {
    return null
  }
}

const run = promisify(execFile)
const BOT = ['-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com']

function withTimeout(promise, ms) {
  let t
  const limit = new Promise((_, reject) => {
    t = setTimeout(() => reject(new Error('site timeout')), ms)
  })
  return Promise.race([promise, limit]).finally(() => clearTimeout(t))
}

async function publish() {
  try {
    await run('node', ['scripts/build-data.mjs'], { maxBuffer: 1 << 26 })
    await run('git', ['add', 'data'])
    const staged = await run('git', ['diff', '--cached', '--quiet']).then(() => false, () => true)
    if (!staged) return
    await run('git', [...BOT, 'commit', '-q', '-m', 'Refresh library data'])
    await run('git', [...BOT, 'pull', '--rebase', '-X', 'theirs', '-q'])
    await run('git', ['push', '-q'])
    console.log('crawl: published data so far')
  } catch (e) {
    await run('git', ['rebase', '--abort']).catch(() => {})
    console.log(`crawl: publish skipped (${String(e.message || e).split('\n')[0].slice(0, 120)})`)
  }
}

async function main() {
  await mkdir('raw/crawl', { recursive: true })
  const catalog = await readJSON('catalog/perks.json')
  const nameRe = anyNameRe(catalog)
  const sites = await readJSON('raw/websites.json')
  const urls = [...new Set(Object.values(sites).map(s => s.url))]
  const todo = []
  for (const url of urls) {
    const f = `raw/crawl/${keyFor(url)}.json.gz`
    try {
      const st = await stat(f)
      const rec = await loadRecord(url)
      if (rec && rec.v === VERSION && Date.now() - st.mtimeMs < MAX_AGE && rec.status !== 'error') continue
    } catch {}
    todo.push(url)
  }
  console.log(`crawl: ${urls.length} sites, ${todo.length} to fetch`)
  let done = 0
  let ok = 0
  let publishing = null
  const publishNow = () => {
    if (publishing) return
    publishing = publish().finally(() => {
      publishing = null
    })
  }
  let timer = null
  if (PUBLISH_EVERY) {
    publishNow()
    timer = setInterval(publishNow, PUBLISH_EVERY)
  }
  await pool(todo, CONCURRENCY, async url => {
    if (Date.now() > DEADLINE) return
    let rec
    try {
      rec = await withTimeout(crawlSite(url, nameRe), SITE_MS + 120000)
    } catch (e) {
      rec = { v: VERSION, seed: url, at: new Date().toISOString(), status: 'error', pages: [], links: [], err: String(e.message || e).slice(0, 80) }
    }
    await writeFile(`raw/crawl/${keyFor(url)}.json.gz`, gzipSync(JSON.stringify(rec)))
    done++
    if (rec.status === 'ok') ok++
    if (done % 200 === 0) console.log(`crawl: ${done}/${todo.length} done, ${ok} ok, ${Math.round(process.memoryUsage().rss / 1048576)} MB`)
  })
  if (timer) clearInterval(timer)
  if (publishing) await publishing
  await writeJSON('raw/crawl-summary.json', { sites: urls.length, fetched: done, ok, at: new Date().toISOString() })
  console.log(`crawl finished: ${done} fetched, ${ok} ok`)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then(
    () => process.exit(0),
    e => {
      console.error(e)
      process.exit(1)
    }
  )
}
