const PARAMS = new Set(['url', 'qurl', 'target', 'dest', 'destination', 'u', 'link', 'to', 'redirect', 'goto', 'returnurl', 'resource'])

export function compile(catalog) {
  return catalog.perks.map(p => ({
    ...p,
    hostList: p.hosts || [],
    pathRe: p.path ? new RegExp(p.path, 'i') : null,
    accessRe: p.access ? new RegExp(p.access, 'i') : null,
    avoidRe: p.avoid ? new RegExp(p.avoid, 'i') : null,
    nameRes: (p.names || []).map(r => new RegExp(r, 'i')),
    brandRes: (p.brand || []).map(r => new RegExp(r, 'i')),
    short: p.short || 70
  }))
}

export function anyNameRe(catalog) {
  const parts = catalog.perks.flatMap(p => [...(p.names || []), ...(p.brand || [])])
  return new RegExp(parts.map(s => `(?:${s})`).join('|'), 'i')
}

export function unwrap(href) {
  const out = [{ url: href, proxied: false }]
  let cur = href
  for (let depth = 0; depth < 3; depth++) {
    let u
    try {
      u = new URL(cur)
    } catch {
      break
    }
    let next = null
    for (const [k, v] of u.searchParams) {
      if (PARAMS.has(k.toLowerCase()) && /^https?(:|%3a)/i.test(v)) {
        next = v
        break
      }
    }
    if (!next) {
      const m = u.pathname.match(/\/login\/?(?:url=)?(https?:\/\/.+)$/i)
      if (m) next = m[1] + u.search
    }
    if (!next) break
    if (/^https?%3a/i.test(next)) {
      try {
        next = decodeURIComponent(next)
      } catch {}
    }
    out.push({ url: next, proxied: true })
    cur = next
  }
  for (const o of [...out]) {
    let u
    try {
      u = new URL(o.url)
    } catch {
      continue
    }
    const m = u.hostname.toLowerCase().match(/^([a-z0-9-]+)\.(?:[a-z0-9-]+\.)*?(?:ezproxy|ezp|libproxy|proxy|ezaccess|eproxy|ezp-prod\d*|idm\.oclc)[.-]/)
    if (m && m[1].includes('-')) out.push({ url: `https://${m[1].replace(/-/g, '.')}${u.pathname}${u.search}`, proxied: true })
  }
  return out
}

export function detect(rec, perks) {
  const found = new Map()
  const pages = rec.pages || []
  for (const [href, text, pi] of rec.links || []) {
    const page = pages[pi] || pages[0] || { url: rec.final || rec.seed, res: false }
    const cands = unwrap(href)
    for (const p of perks) {
      if (p.avoidRe && (p.avoidRe.test(text || '') || cands.some(c => p.avoidRe.test(c.url)))) continue
      let hit = null
      if (p.hostList.length) {
        for (const c of cands) {
          let u
          try {
            u = new URL(c.url)
          } catch {
            continue
          }
          const h = u.hostname.toLowerCase()
          if (!p.hostList.some(x => h === x || h.endsWith('.' + x))) continue
          if (p.pathRe && !p.pathRe.test(u.pathname)) continue
          if (p.strict && !(c.proxied || page.res || (p.accessRe && p.accessRe.test(c.url)))) continue
          hit = { how: 'link', href, page: page.url }
          break
        }
      }
      if (!hit && text && text.length <= p.short) {
        if (p.brandRes.some(r => r.test(text)) || (page.res && p.nameRes.some(r => r.test(text)))) hit = { how: 'name', href, page: page.url }
      }
      if (hit) {
        const prev = found.get(p.id)
        if (!prev || (prev.how === 'name' && hit.how === 'link') || (prev.how === hit.how && page.res && !prev.res)) found.set(p.id, { ...hit, res: !!page.res })
      }
    }
  }
  return found
}
