const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-', rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', hellip: '...', reg: '', trade: '', copy: '' }

export function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''
    }
    return ENT[e.toLowerCase()] ?? m
  })
}

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))
  return m ? decode(m[1] ?? m[2] ?? m[3] ?? '') : null
}

function textOf(inner) {
  return decode(
    inner
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<img\b[^>]*>/gi, t => ` ${attr(t, 'alt') || attr(t, 'title') || ''} `)
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160)
}

function resolve(href, base) {
  if (!href) return null
  const h = href.trim()
  if (!h || /^(#|mailto:|tel:|javascript:|data:|sms:)/i.test(h)) return null
  try {
    const u = new URL(h, base)
    if (!/^https?:$/.test(u.protocol)) return null
    u.hash = ''
    return u.toString()
  } catch {
    return null
  }
}

export function extract(page, pageUrl) {
  const html = page.length > 1500000 ? page.slice(0, 1500000) : page
  const head = html.slice(0, 200000)
  const baseTag = head.match(/<base\b[^>]*>/i)
  let base = pageUrl
  if (baseTag) {
    const b = attr(baseTag[0], 'href')
    try {
      if (b) base = new URL(b, pageUrl).toString()
    } catch {}
  }
  const t = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  const title = t ? decode(t[1]).replace(/\s+/g, ' ').trim().slice(0, 200) : ''
  let refresh = null
  for (const m of head.matchAll(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh[^>]*>/gi)) {
    const c = attr(m[0], 'content') || ''
    const u = c.match(/url\s*=\s*['"]?([^'";]+)/i)
    if (u) refresh = resolve(u[1], base)
  }
  const links = []
  const lower = html.toLowerCase()
  const re = /<a\b/gi
  let m
  while ((m = re.exec(html)) && links.length < 5000) {
    const end = html.indexOf('>', m.index)
    if (end < 0) break
    re.lastIndex = end + 1
    if (end - m.index > 4000) continue
    const tag = html.slice(m.index, end + 1)
    const near = lower.slice(end, end + 6000).indexOf('</a')
    const inner = near > 0 ? html.slice(end + 1, end + near) : ''
    const href = resolve(attr(tag, 'href'), base)
    if (!href) continue
    let text = textOf(inner)
    if (!text) text = (attr(tag, 'aria-label') || attr(tag, 'title') || '').replace(/\s+/g, ' ').trim().slice(0, 160)
    links.push([href, text])
  }
  for (const f of html.matchAll(/<iframe\b[^>]*>/gi)) {
    const src = resolve(attr(f[0], 'src'), base)
    if (src) links.push([src, ''])
  }
  return { title, refresh, links }
}
