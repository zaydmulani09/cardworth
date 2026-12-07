import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { json } from '../../../lib/api.js'

let shards

function load() {
  if (shards) return shards
  shards = new Map()
  const file = join(process.cwd(), 'data/zcta.json')
  if (!existsSync(file)) return shards
  const { zips } = JSON.parse(readFileSync(file, 'utf8'))
  for (const [z, p] of Object.entries(zips || {})) {
    const k = z.slice(0, 3)
    if (!shards.has(k)) shards.set(k, {})
    shards.get(k)[z] = p
  }
  return shards
}

export function getStaticPaths() {
  return [...load().keys()].map(p => ({ params: { p } }))
}

export function GET({ params }) {
  return json(load().get(params.p) || {})
}
