/**
 * A failure's name for a log line: an error's name or a tagged value's tag, never its message, which can quote what
 * someone wrote or a host's text. An `UnknownError` from `Effect.tryPromise`, or a wrapper with a `cause`, such as
 * `PersistenceUnavailable`, is named by what it wraps when `unwrap` names its tag.
 *
 * @since 0.2.0
 */

/**
 * Names a failure without its message.
 *
 * @private
 * @since 0.2.0
 */
export const errorName = (failure: unknown, unwrap: ReadonlyArray<string> = ["UnknownError"]): string => {
  const identifier = (name: unknown): name is string =>
    typeof name === "string" && /^[A-Za-z@][A-Za-z0-9_./:@-]{0,127}$/.test(name)
  let current = failure
  let seen: Set<object> | undefined
  while (typeof current === "object" && current !== null) {
    const tag = "_tag" in current ? current._tag : undefined
    if (identifier(tag)) {
      if (!unwrap.includes(tag)) return tag
      if (seen?.has(current)) return "object"
      seen ??= new Set()
      seen.add(current)
      current = "cause" in current ? current.cause : undefined
      continue
    }
    const name = "name" in current ? current.name : undefined
    return identifier(name) ? name : "object"
  }
  return typeof current
}
