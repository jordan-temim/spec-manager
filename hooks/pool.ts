// Runs `work` on every item with at most `limit` at a time. Results keep the items' order.
// A limit below one still runs the work, one at a time. Once a run fails, no worker
// starts another, and the runs already under way are waited for: the caller has the
// first error only once nothing is left running behind it.
export async function pool<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  // Infinity, no limit: every item at once. NaN or below one: one at a time
  const width = Number.isNaN(limit) ? 1 : Math.max(1, Math.floor(Math.min(limit, items.length)))
  let next = 0
  // The first error in time, not the first worker's: the later ones often follow from it
  let failure: { error: unknown } | undefined
  const worker = async () => {
    while (!failure && next < items.length) {
      const i = next++
      try {
        results[i] = await work(items[i] as T)
      } catch (error) {
        failure ??= { error }
        return
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, worker))
  if (failure) throw failure.error
  return results
}
