import type { ItemInput } from "@relayweave/grids"

export interface Widget {
  readonly title: string
  readonly note: string
}

export const demoItems: readonly ItemInput<Widget>[] = [
  {
    id: "throughput",
    x: 0,
    y: 0,
    w: 5,
    h: 2,
    data: {
      title: "Throughput",
      note: "Drag me anywhere, or focus and press Enter.",
    },
  },
  {
    id: "latency",
    x: 5,
    y: 0,
    w: 4,
    h: 2,
    data: { title: "Latency", note: "Drag my corner to resize." },
  },
  {
    id: "pinned",
    x: 9,
    y: 0,
    w: 3,
    h: 2,
    locked: true,
    draggable: false,
    resizable: false,
    data: { title: "Pinned", note: "Locked in place." },
  },
  {
    id: "queue",
    x: 0,
    y: 2,
    w: 3,
    h: 2,
    minW: 2,
    maxW: 6,
    data: { title: "Queue", note: "Between 2 and 6 columns wide." },
  },
]
