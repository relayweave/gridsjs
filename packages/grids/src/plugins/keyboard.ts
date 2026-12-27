import type { GridPlugin } from "../core/types.js"
import type { GridItem } from "../layout/types.js"
import { abilities, canAct, Control } from "./keyboard/control.js"
import {
  type Abilities,
  type KeyboardMessages,
  MESSAGES,
} from "./keyboard/messages.js"

export type { Abilities, KeyboardMessages }

export interface KeyboardOptions<T = unknown> {
  messages?: Partial<KeyboardMessages<T>>
}

const ATTRIBUTES = ["tabindex", "role", "aria-label", "aria-description"]

/**
 * Move and resize items from the keyboard, with screen reader announcements.
 * Enter or Space picks an item up and drops it, arrow keys move it, Shift and
 * arrow keys resize it, Escape puts it back. Items that cannot be moved or
 * resized, and every item of a readonly grid, are left out of the tab order.
 *
 * To reach other grids, groups or a bin without dragging, see `/move`.
 */
export function keyboard<T = unknown>(
  options: KeyboardOptions<T> = {},
): GridPlugin<T> {
  const messages: KeyboardMessages<T> = { ...MESSAGES, ...options.messages }

  return {
    name: "keyboard",
    setup(grid, hooks) {
      const control = new Control(grid, messages)
      const refreshers = new Set<() => void>()

      grid.element.addEventListener("keydown", control.press)
      grid.element.addEventListener("focusout", control.leave)
      // Readonly can change under every item at once.
      const unwatch = grid.on("settings", () => {
        for (const refresh of refreshers) refresh()
      })

      hooks.onItem((first, surface) => {
        let item: GridItem<T> = first
        const refresh = (): void => {
          const can = abilities(grid, item)

          surface.setAttribute("role", "group")
          surface.setAttribute("aria-label", messages.label(item))

          // Only items that can do something are focusable and promise anything.
          if (canAct(can)) {
            surface.setAttribute("tabindex", "0")
            surface.setAttribute(
              "aria-description",
              messages.instructions(can, item),
            )
          } else {
            surface.removeAttribute("tabindex")
            surface.removeAttribute("aria-description")
          }
        }

        refreshers.add(refresh)
        refresh()

        return {
          update(next) {
            item = next
            refresh()
          },
          destroy() {
            refreshers.delete(refresh)

            for (const name of ATTRIBUTES) surface.removeAttribute(name)
          },
        }
      })

      return () => {
        grid.element.removeEventListener("keydown", control.press)
        grid.element.removeEventListener("focusout", control.leave)
        unwatch()
        control.destroy()
      }
    },
  }
}
