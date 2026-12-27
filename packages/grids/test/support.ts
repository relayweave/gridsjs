import type { GridItem, Items, Rect } from "../src/layout/types.js"

/** Small deterministic generator, so a failing seed can be replayed. */
export function randomiser(seed: number): (below: number) => number {
  let state = seed + 1

  return (below) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648

    return Math.floor((state / 2_147_483_648) * below)
  }
}

export function item(
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  extra: Partial<GridItem> = {},
): GridItem {
  return { id, x, y, w, h, ...extra }
}

/**
 * Pairs of items claiming the same cell. Counts cells rather than asking the
 * library's own `overlaps`, which would hide a mistake in it.
 */
export function collisions(items: Items): string[] {
  const owners = new Map<string, string>()
  const pairs = new Set<string>()

  for (const { id, x, y, w, h } of items) {
    for (let cell = 0; cell < w * h; cell++) {
      const key = `${x + (cell % w)}:${y + Math.floor(cell / w)}`
      const owner = owners.get(key)

      if (owner !== undefined) pairs.add(`${owner}/${id}`)
      owners.set(key, id)
    }
  }

  return [...pairs]
}

/** `{ id: [x, y, w, h] }`, which reads well in assertions. */
export function cells(items: Items): Record<string, number[]> {
  return Object.fromEntries(
    items.map(({ id, x, y, w, h }: Rect & { id: string }) => [
      id,
      [x, y, w, h],
    ]),
  )
}
