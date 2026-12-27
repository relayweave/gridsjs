import type { GridItem, Rect } from "../../layout/types.js"

/** What a person may do with an item right now. */
export interface Abilities {
  readonly move: boolean
  readonly resize: boolean
}

/** Text read out by screen readers. Replace any of it to translate. */
export interface KeyboardMessages<T = unknown> {
  label(item: GridItem<T>): string
  /** Read with the item when it takes focus. Only items that can do something. */
  instructions(can: Abilities, item: GridItem<T>): string
  grabbed(can: Abilities, item: GridItem<T>): string
  moved(rect: Rect, item: GridItem<T>): string
  /** A key press that would change nothing. */
  blocked(item: GridItem<T>): string
  dropped(rect: Rect, item: GridItem<T>): string
  cancelled(item: GridItem<T>): string
  /** Someone else removed or froze the item while it was picked up. */
  interrupted(item: GridItem<T>): string
}

function controls({ move, resize }: Abilities): string {
  const keys =
    move && resize
      ? "Arrow keys move, Shift and arrow keys resize"
      : move
        ? "Arrow keys move"
        : "Shift and arrow keys resize"

  return `${keys}, Enter drops, Escape cancels.`
}

export const MESSAGES: KeyboardMessages = {
  label: (item) => `Widget ${item.id}`,
  instructions: (can) => `Press Enter to pick up. ${controls(can)}`,
  grabbed: (can) => `Picked up. ${controls(can)}`,
  moved: ({ x, y, w, h }) =>
    `Column ${x + 1}, row ${y + 1}, ${w} wide, ${h} high.`,
  blocked: () => "Cannot go further that way.",
  dropped: ({ x, y }) => `Dropped at column ${x + 1}, row ${y + 1}.`,
  cancelled: () => "Cancelled. Back where it was.",
  interrupted: () => "No longer picked up.",
}
