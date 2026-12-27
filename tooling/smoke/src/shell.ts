import { spawnSync } from "node:child_process"

export interface Result {
  ok: boolean
  output: string
}

export function run(command: string, args: string[], cwd: string): Result {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })

  return {
    ok: result.status === 0,
    output: `${result.stdout}${result.stderr}${result.error ?? ""}`.trim(),
  }
}

export const outcomes: { name: string; ok: boolean }[] = []

const MAX_LINES = 30

/**
 * What a failure looks like on screen: package stores and temporary
 * directories have long, meaningless names, and a flood hides the first error.
 */
function readable(output: string): string {
  const lines = output
    .replaceAll(/node_modules\/\.pnpm\/[^/]+\/node_modules\//g, "node_modules/")
    .replaceAll(/file:\/\/\/\S*?\/consumer\//g, "")
    .replaceAll(/\/\S*?\/consumer\//g, "")
    .split("\n")

  return lines.length <= MAX_LINES
    ? lines.join("\n")
    : [
        ...lines.slice(0, MAX_LINES),
        `... ${lines.length - MAX_LINES} more lines`,
      ].join("\n")
}

/** Run a check. A failure is recorded and the remaining checks still run. */
export function check(name: string, step: () => Result): void {
  const { ok, output } = step()

  outcomes.push({ name, ok })
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`)

  if (!ok) console.log(readable(output).replace(/^/gm, "     "))
}
