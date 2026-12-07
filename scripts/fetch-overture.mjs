import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fetchRetry, readJSON, writeJSON } from './lib/util.mjs'

const run = promisify(execFile)
const BUCKET = 'https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/'
const VENV = '/tmp/cardworth-duckdb'

async function latestRelease() {
  const res = await fetchRetry(`${BUCKET}?list-type=2&prefix=release/&delimiter=/`, {}, 3, 60000)
  const xml = await res.text()
  return [...xml.matchAll(/<Prefix>release\/(\d{4}-\d{2}-\d{2}\.\d+)\/<\/Prefix>/g)].map(m => m[1]).sort().pop()
}

async function pythonWithDuckdb() {
  try {
    await run('python3', ['-m', 'venv', VENV])
    await run(`${VENV}/bin/pip`, ['install', '-q', 'duckdb'], { timeout: 600000 })
    return `${VENV}/bin/python`
  } catch (e) {
    console.log(`overture: venv failed (${String(e.message || e).slice(0, 80)}), using user install`)
    await run('python3', ['-m', 'pip', 'install', '-q', '--user', '--break-system-packages', 'duckdb'], { timeout: 600000 })
    return 'python3'
  }
}

export async function fetchOverture() {
  const old = await readJSON('raw/overture.json', null)
  const release = await latestRelease()
  if (!release) throw new Error('no Overture release listed')
  if (old?.release === release && old.libs?.length) return old
  const python = await pythonWithDuckdb()
  const { stdout } = await run(python, ['scripts/overture.py', release, 'raw/overture-rows.json'], { timeout: 1800000, maxBuffer: 1 << 24 })
  console.log(stdout.trim())
  const data = { release, at: new Date().toISOString(), libs: await readJSON('raw/overture-rows.json') }
  await writeJSON('raw/overture.json', data)
  return data
}

if (import.meta.url === `file://${process.argv[1]}`) {
  fetchOverture().catch(e => {
    console.error(e)
    process.exit(1)
  })
}
