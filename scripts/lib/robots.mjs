export function parseRobots(txt) {
  const groups = []
  let cur = null
  let lastWasAgent = false
  for (const raw of String(txt).split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim()
    if (!line) continue
    const i = line.indexOf(':')
    if (i < 0) continue
    const key = line.slice(0, i).trim().toLowerCase()
    const val = line.slice(i + 1).trim()
    if (key === 'user-agent') {
      if (!lastWasAgent) {
        cur = { agents: [], rules: [] }
        groups.push(cur)
      }
      cur.agents.push(val.toLowerCase())
      lastWasAgent = true
    } else {
      lastWasAgent = false
      if (!cur) continue
      if (key === 'allow' || key === 'disallow') cur.rules.push({ allow: key === 'allow', path: val })
    }
  }
  return groups
}

function toRe(path) {
  const anchored = path.endsWith('$')
  const body = (anchored ? path.slice(0, -1) : path)
    .split('*')
    .map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*')
  return new RegExp('^' + body + (anchored ? '$' : ''))
}

export function robotsAllows(groups, agent, path) {
  const a = agent.toLowerCase()
  let g = groups.filter(x => x.agents.some(n => n !== '*' && a.includes(n)))
  if (!g.length) g = groups.filter(x => x.agents.includes('*'))
  if (!g.length) return true
  let best = null
  for (const r of g.flatMap(x => x.rules)) {
    if (r.path === '') continue
    if (toRe(r.path).test(path)) {
      const len = r.path.length
      if (!best || len > best.len || (len === best.len && r.allow)) best = { len, allow: r.allow }
    }
  }
  return best ? best.allow : true
}
