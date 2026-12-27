// @vitest-environment node
import { expect, it } from "vitest"
import { render } from "svelte/server"
import Plain from "./Plain.svelte"

it("renders on the server with the height reserved and no items yet", () => {
  const { body } = render(Plain)

  expect(body).toContain("--rg-reserved")
  expect(body).toContain('class="board"')
  expect(body).not.toContain("rg-item")
})
