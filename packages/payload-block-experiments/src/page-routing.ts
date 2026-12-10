/** Edge-compatible page assignment, using the same visitor identity as block experiments. */
export type PageVariant = {
  bucket: string
  rewritePath: string
  passPercentage: number
}

function localPath(path: string): boolean {
  if (!path.startsWith('/') || path.startsWith('//') || /[\\?#]/.test(path)) return false
  try {
    const decoded = decodeURIComponent(path)
    return !decoded.startsWith('//') && !/[\\?#\u0000-\u001f]/.test(decoded) &&
      !decoded.split('/').some(segment => segment === '.' || segment === '..')
  } catch {
    return false
  }
}

/** The unused allocation belongs to the original page. Invalid manifests fail closed. */
export async function selectPageVariant(
  experimentKey: string,
  visitor: string,
  variants: readonly PageVariant[],
): Promise<PageVariant | undefined> {
  if (!visitor || !experimentKey || !variants.length) return undefined
  const buckets = new Set<string>()
  const paths = new Set<string>()
  let total = 0
  for (const variant of variants) {
    if (!variant.bucket || buckets.has(variant.bucket) ||
        !localPath(variant.rewritePath) || paths.has(variant.rewritePath) ||
        !Number.isFinite(variant.passPercentage) || variant.passPercentage < 0 ||
        variant.passPercentage > 100) return undefined
    buckets.add(variant.bucket)
    paths.add(variant.rewritePath)
    total += variant.passPercentage
  }
  if (total > 100 + 1e-9) return undefined
  const sorted = [...variants].sort((a, b) => a.bucket < b.bucket ? -1 : a.bucket > b.bucket ? 1 : 0)
  const bytes = new TextEncoder().encode(JSON.stringify(['page-experiment-v1', experimentKey, visitor]))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const draw = new DataView(digest).getUint32(0) / 2 ** 32 * 100
  let edge = 0
  return sorted.find(variant => (edge += variant.passPercentage) > draw)
}
