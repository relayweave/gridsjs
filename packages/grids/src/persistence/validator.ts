/** The part of the Standard Schema contract that Zod, Valibot and ArkType share. */
export interface StandardSchema<T> {
  readonly "~standard": {
    readonly version: 1
    readonly vendor: string
    readonly validate: (
      value: unknown,
    ) => SchemaResult<T> | Promise<SchemaResult<T>>
  }
}

type SchemaResult<T> =
  | { readonly value: T; readonly issues?: undefined }
  | { readonly issues: readonly { readonly message: string }[] }

/** A Standard Schema, or a function that returns the parsed value or throws. */
export type Validator<T> = StandardSchema<T> | ((value: unknown) => T)

/** Claiming a type for stored data takes a validator that proves it. */
export type Checked<T> = unknown extends T
  ? unknown
  : { readonly data: Validator<T> }

export type Validated<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string }

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message

  return typeof error === "string" ? error : "rejected"
}

/** A promise, whose failure nobody else will look at. */
function isPromise(value: unknown): value is PromiseLike<unknown> {
  const { then } = Object(value) as { then?: unknown }

  if (typeof then !== "function") return false
  Promise.resolve(value).catch(() => {})

  return true
}

const refused = (message: string): Validated<never> => ({ ok: false, message })

const ASYNC = "validation must be synchronous"

export function validate<T>(
  validator: Validator<T>,
  value: unknown,
): Validated<T> {
  try {
    // Some libraries make schemas callable, so look for the contract first.
    if (!("~standard" in validator)) {
      const parsed = validator(value)

      return isPromise(parsed) ? refused(ASYNC) : { ok: true, value: parsed }
    }

    const result = validator["~standard"].validate(value)

    if (isPromise(result)) return refused(ASYNC)

    return result.issues
      ? refused(result.issues.map((issue) => issue.message).join("; "))
      : { ok: true, value: result.value }
  } catch (error) {
    return refused(messageOf(error))
  }
}
