/**
 * A picture of `element` that cannot be mistaken for it: no ids, so nothing is
 * found twice, and no names, so a copied radio does not join the real group and
 * uncheck it. Canvases keep what was drawn on them; nothing in it can be used.
 */
export function pictureOf(element: HTMLElement): HTMLElement {
  const copy = element.cloneNode(true) as HTMLElement

  for (const node of [
    copy,
    ...copy.querySelectorAll("[id],[name],[autoplay]"),
  ]) {
    for (const attribute of ["id", "name", "autoplay"]) {
      node.removeAttribute(attribute)
    }
  }

  const canvases = element.querySelectorAll("canvas")

  copy.querySelectorAll("canvas").forEach((canvas, index) => {
    const original = canvases[index]!

    if (original.width > 0 && original.height > 0) {
      canvas.getContext("2d")?.drawImage(original, 0, 0)
    }
  })
  copy.inert = true

  return copy
}

/**
 * A holder above `element`, in the same place in the page so that it keeps the
 * same styles and the same dialog or fullscreen layer. The holder is what moves;
 * the browser's default look for floating elements stays off the picture inside.
 */
export function hold(element: HTMLElement, picture: HTMLElement): HTMLElement {
  const holder = element.ownerDocument.createElement("div")

  holder.dataset["rgGhost"] = ""
  Object.assign(picture.style, {
    margin: "0",
    boxSizing: "border-box",
    width: "100%",
    height: "100%",
  })
  holder.append(picture)
  element.after(holder)

  return holder
}
