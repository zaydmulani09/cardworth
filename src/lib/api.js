export const json = data =>
  new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json; charset=utf-8' } })

export function clean(l) {
  const { ids, read, ...rest } = l
  return rest
}
