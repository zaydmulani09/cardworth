import { json } from '../../lib/api.js'
import { load } from '../../lib/data.js'

export function GET() {
  const { prices } = load()
  return json({ checked: prices.checked, items: prices.items.map(({ libraries, ...i }) => i) })
}
