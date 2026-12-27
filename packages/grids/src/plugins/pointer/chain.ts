import { attempt } from "../../core/guard.js"
import type {
  Cargo,
  Corner,
  DropTarget,
  Flight,
  Hover,
  Targets,
  Whereabouts,
} from "./flight.js"
import type { Point } from "./gesture.js"
import { composedParent, isWithin } from "./hit.js"

interface Link<T> {
  readonly target: DropTarget<T>
  readonly hover: Hover<T>
}

function covers(element: Element, { x, y }: Point): boolean {
  const { left, top, right, bottom } = element.getBoundingClientRect()

  return x >= left && x < right && y >= top && y < bottom
}

/**
 * The grid an item came from, while the item is being pulled below its last row:
 * that is how people add rows. It has to still touch the grid.
 */
function extendedHome<T>(
  { x, y }: Point,
  { top }: Corner,
  targets: Targets<T>,
  { from }: Cargo<T>,
): DropTarget<T> | undefined {
  if (!from) return undefined
  const { left, right, bottom } = from.grid.element.getBoundingClientRect()
  const below = x >= left && x < right && y >= bottom && top <= bottom

  return below ? targets.get(from.grid.element) : undefined
}

/**
 * The target under a point: the topmost one that covers it and takes the item.
 * Whatever sticks out of a target does not count as the target.
 */
function targetAt<T>(
  point: Point,
  targets: Targets<T>,
  cargo: Cargo<T>,
  flight: Flight,
): { target?: DropTarget<T>; refused: boolean } {
  for (const element of flight.at(point)) {
    let refused = false

    for (
      let node: Element | null = element;
      node;
      node = composedParent(node)
    ) {
      const target = targets.get(node)

      if (!target || !covers(node, point)) continue

      if (target.accepts(cargo)) return { target, refused: false }
      refused = true
    }

    if (refused) return { refused }
  }

  return { refused: false }
}

/**
 * The targets an item hovers over. They can sit inside each other: the item is
 * over the whole chain at once, but only the innermost follows the pointer. The
 * rest keep their layout still, so that moving into a nested target cannot pull
 * it out from under the pointer.
 */
export function hoverChain<T>(
  targets: Targets<T>,
  cargo: Cargo<T>,
  flight: Flight,
) {
  const links: Link<T>[] = []

  const leave = (link: Link<T>, next?: DropTarget<T>): void =>
    attempt(() => link.hover.leave(next), undefined)

  /** Leave everything, innermost first. */
  const unwind = (next?: DropTarget<T>): void => {
    for (const link of links.splice(0).toReversed()) leave(link, next)
  }

  /** Leave what does not hold `next`, then go into `next`. */
  const arrive = (next: DropTarget<T> | undefined): void => {
    for (let top = links.at(-1); top; top = links.at(-1)) {
      if (next && isWithin(top.target.element, next.element)) break
      links.pop()
      leave(top, next)
    }

    const top = links.at(-1)

    if (!next) return

    if (top?.target === next) return void top.hover.resume?.()
    top?.hover.pause?.()
    const hover = attempt(() => next.enter(cargo, flight), undefined)

    // A refusal means nowhere: never a half-entered pile of targets.
    if (hover) links.push({ target: next, hover })
    else unwind(next)
  }

  return {
    /** The target that follows the pointer. */
    get target(): DropTarget<T> | undefined {
      return links.at(-1)?.target
    },
    /** Follow the pointer, and say what it is over. */
    place(point: Point, box: Corner & { readonly right: number }): Whereabouts {
      const dead = links.findIndex(({ hover }) => hover.signal?.aborted)

      for (const link of dead < 0 ? [] : links.splice(dead)) leave(link)
      const hit = targetAt(point, targets, cargo, flight)
      const { refused } = hit
      const target = refused
        ? undefined
        : (hit.target ?? extendedHome(point, box, targets, cargo))

      if (target !== links.at(-1)?.target) arrive(target)
      links.at(-1)?.hover.move(box, point)

      if (links.length > 0) return "inside"

      return target || refused ? "refused" : "outside"
    },
    rotate: (): void => links.at(-1)?.hover.rotate?.(),
    /** Let go over the innermost target. `false` when there is none, or it refuses. */
    drop: (box: Corner): boolean => {
      const top = links.at(-1)

      return top ? attempt(() => top.hover.drop(box), false) : false
    },
    unwind,
  }
}
