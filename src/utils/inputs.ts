import * as core from '@actions/core'
import * as z from 'zod/mini'

/** The URL schemes Kubb Studio records for a build the `publish` command pushed. */
const PUBLISHED_URL = /^(?:https?|s3|gs):\/\/\S+$/

/** An action input, which is `''` when unset, as undefined. */
function optional<T extends z.ZodMiniType>(schema: T) {
  return z.pipe(
    z.transform((value: unknown) => (value === '' ? undefined : value)),
    z.optional(schema),
  )
}

const versionSchema = z.object({
  packageVersion: optional(z.string()),
  bump: optional(z.enum(['patch', 'minor', 'major'], { error: (issue) => `bump must be patch, minor or major, got ${String(issue.input)}` })),
})

/**
 * Where the build goes. Kubb Studio stores it when `publish` and `published-url` are both unset. With both set, the
 * `publish` command pushes it to your own npm registry, S3, or GCS bucket, and Studio records only `published-url`.
 */
const targetSchema = z.union(
  [
    z.object({ publish: optional(z.undefined()), publishedUrl: optional(z.undefined()) }),
    z.object({
      publish: z.string().check(z.minLength(1, { error: 'Set publish together with published-url: it is the command that pushes the build' })),
      publishedUrl: z
        .string()
        .check(z.regex(PUBLISHED_URL, { error: 'Set published-url together with publish, to a URL that starts with https://, http://, s3:// or gs://' })),
    }),
  ],
  { error: 'Set publish and published-url together' },
)

const buildInputsSchema = z.intersection(versionSchema, targetSchema)

export type BuildInputs = z.infer<typeof buildInputsSchema>
export type Bump = NonNullable<BuildInputs['bump']>

/** The inputs of a build run. Throws with every invalid input before the run asks for a key or installs. */
export function buildInputs(): BuildInputs {
  const result = buildInputsSchema.safeParse({
    packageVersion: core.getInput('package-version'),
    bump: core.getInput('bump'),
    publish: core.getInput('publish'),
    publishedUrl: core.getInput('published-url'),
  })
  if (!result.success) throw new Error(result.error.issues.map((issue) => issue.message).join('\n'))

  return result.data
}
