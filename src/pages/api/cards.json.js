import { json } from '../../lib/api.js'
import { load } from '../../lib/data.js'

export function GET() {
  return json(load().cards)
}
