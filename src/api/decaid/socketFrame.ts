/** Only malformed JSON is ignored. A throwing handler is logged instead of being
 * swallowed with the parse error, so failures like a missing browser API stay visible. */
export function dispatchSocketFrame<T>(path: string, raw: unknown, onData: (data: T) => void, log: Pick<Console, 'error'> = console) {
  let data: T
  try { data = JSON.parse(String(raw)) as T }
  catch { return false }
  try { onData(data) }
  catch (error) {
    log.error(`[bestpresso] ${path} handler failed`, error)
    return false
  }
  return true
}
