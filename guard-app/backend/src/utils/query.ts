/**
 * Mongoose 9 types query filters strictly against schema enums, which rejects
 * dynamically-built filters whose values are plain strings. Filters passed
 * through `filter()` are built from server context and Zod-validated input.
 */
export const filter = (value: Record<string, unknown>) => value as never;
