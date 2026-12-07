import { clean, json } from '../../../lib/api.js'
import { load } from '../../../lib/data.js'

export function getStaticPaths() {
  return Object.keys(load().states).map(st => ({ params: { st: st.toLowerCase() }, props: { st } }))
}

export function GET({ props }) {
  return json(load().states[props.st].map(clean))
}
