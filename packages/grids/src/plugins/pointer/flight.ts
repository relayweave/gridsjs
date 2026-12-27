import type { Grid, Session } from "../../core/types.js"
import { attempt } from "../../core/guard.js"
import type { NewItem } from "../../layout/types.js"
import { autoScroll, scrollParents } from "./auto-scroll.js"
import { hoverChain } from "./chain.js"
import { type GestureHandlers, trackGesture, type Point } from "./gesture.js"
import { stackAt } from "./hit.js"
import { lift } from "./lift.js"

/** What is being dragged, and where it came from. */
export interface Cargo<T = unknown> {
  /** The item as it is right now: edits made in flight are included. */
  readonly item: NewItem<T>
  readonly from?: { readonly grid: Grid<T>; readonly session: Session<T> }
}

/** A top left corner, in viewport pixels. */
export interface Corner {
  readonly left: number
  readonly top: number
}

/** What the pointer is over: something that took the item, refused it, or nothing. */
export type Whereabouts = "inside" | "refused" | "outside"

/** What a target may ask about the flight it is part of. */
export interface Flight {
  /** Has the item been turned a quarter, by the rotate key? */
  readonly turned: boolean
  /** Everything under a viewport point, topmost first, without the dragged item. */
  at(point: Point): readonly Element[]
}

export interface Hover<T = unknown> {
  /** Aborted when the target can no longer take the item. */
  readonly signal?: AbortSignal | undefined
  /** Follow the pointer. `box` is where the item is, in viewport pixels. */
  move(box: Corner & { readonly right: number }, pointer: Point): void
  rotate?(): void
  /** The pointer went into a target inside this one: hold still meanwhile. */
  pause?(): void
  resume?(): void
  /** Forget the item: it moved elsewhere or the drag was cancelled. */
  leave(next: DropTarget<T> | undefined): void
  /**
   * Accept the item, or return `false` to refuse it, leaving the grid it came
   * from untouched. `box` is where it was let go, in viewport pixels.
   */
  drop(box: Corner): boolean
}

export interface DropTarget<T = unknown> {
  readonly element: HTMLElement
  accepts(cargo: Cargo<T>): boolean
  enter(cargo: Cargo<T>, flight: Flight): Hover<T> | undefined
  /** Keep the target where it is while the flight lasts. Returns how to stop. */
  hold?(): () => void
}

export type Targets<T> = Map<Element, DropTarget<T>>

export interface FlightOptions<T> {
  readonly event: PointerEvent
  /** Receives pointer capture. */
  readonly surface: HTMLElement
  readonly targets: Targets<T>
  readonly threshold: number
  readonly hold: number
  readonly rotateKey?: string | undefined
  /** Called once the gesture is recognised. */
  readonly start: () =>
    | {
        readonly cargo: Cargo<T>
        /** What follows the pointer. */
        readonly element: HTMLElement
        /** What it takes its position and size from, if not itself. */
        readonly source?: HTMLElement
      }
    | undefined
  /**
   * The pointer moved on to somewhere that does, or does not, take the item. With
   * `dropping`, it was let go there, and nothing took it.
   */
  readonly where?: (cargo: Cargo<T>, at: Whereabouts, dropping: boolean) => void
  /** Always called last. `accepted` is false when the item goes back. */
  readonly end: (box: Corner, accepted: boolean) => void
}

/** What follows the pointer, and what it is lifted from. */
type Started<T> = NonNullable<ReturnType<FlightOptions<T>["start"]>>

/**
 * One drag, from press to landing, across any number of targets. Whatever fails
 * on the way, the item ends up landed, back where it came from, or removed, and
 * nothing stays lifted.
 */
export function fly<T>(options: FlightOptions<T>): () => void {
  const { event, surface } = options
  const origin = { x: event.clientX, y: event.clientY }

  return trackGesture({
    event,
    surface,
    threshold: options.threshold,
    hold: options.hold,
    start() {
      const started = options.start()

      if (!started) return undefined

      try {
        return carry(options, started, origin)
      } catch (error) {
        attempt(() => started.cargo.from?.session.cancel(), undefined)
        attempt(() => options.end(corner(origin), false), undefined)

        throw error
      }
    },
  })
}

const corner = ({ x, y }: Point): Corner => ({ left: x, top: y })

function carry<T>(
  options: FlightOptions<T>,
  { cargo, element, source }: Started<T>,
  origin: Point,
): GestureHandlers {
  const { surface, targets } = options
  const document = surface.ownerDocument
  const lifted = lift(element, source)
  // With nowhere else to go, the grid may grow along with the item.
  const others = targets.size > 1 ? [...targets.values()] : []
  const pins = others.map((target) => target.hold?.())
  const rotate = options.rotateKey?.toLowerCase()
  let stack: readonly Element[] | undefined
  let turned = false
  let at: Whereabouts | undefined
  let over = false
  let scrolled: Element = surface
  let scrollers = scrollParents(surface)

  const flight: Flight = {
    get turned() {
      return turned
    },
    at(point) {
      stack ??= stackAt(document, point.x, point.y, lifted.element)

      return stack
    },
  }
  const chain = hoverChain(targets, cargo, flight)

  const turn = (key: KeyboardEvent): void => {
    const plain = !(key.ctrlKey || key.metaKey || key.altKey || key.repeat)

    if (plain && key.key.toLowerCase() === rotate) {
      turned = !turned
      chain.rotate()
    }
  }

  /** Everything every ending has in common, before the item lands. */
  const settle = (): void => {
    lifted.release()

    // Before landing, so that the layout the item lands in is the real one.
    for (const pin of pins) pin?.()
  }

  const land = (accepted: boolean): void => {
    if (over) return
    over = true
    document.removeEventListener("keydown", turn)
    attempt(() => options.end(lifted.box, accepted), undefined)
  }

  const say = (now: Whereabouts, dropping: boolean): void =>
    attempt(() => options.where?.(cargo, now, dropping), undefined)

  if (rotate) document.addEventListener("keydown", turn)

  return {
    move(point) {
      const offset = { x: point.x - origin.x, y: point.y - origin.y }
      const left = lifted.start.left + offset.x
      const top = lifted.start.top + offset.y
      const box = { left, top, right: left + lifted.start.width }

      stack = undefined
      // Read geometry before writing any, so a frame costs one layout.
      const now = chain.place(point, box)

      if (now !== at) say((at = now), false)
      lifted.moveBy(offset)

      const here = chain.target?.element ?? surface

      if (here !== scrolled) scrollers = scrollParents((scrolled = here))

      return autoScroll(point, scrollers)
    },
    drop() {
      settle()
      const held = chain.target !== undefined
      const accepted = chain.drop(lifted.box)

      chain.unwind()

      if (!accepted) say(held || at === "refused" ? "refused" : "outside", true)
      land(accepted)
    },
    cancel() {
      settle()
      chain.unwind()
      attempt(() => cargo.from?.session.cancel(), undefined)
      land(false)
    },
  }
}
