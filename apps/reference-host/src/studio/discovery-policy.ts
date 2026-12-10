import { z } from "zod";
import type { Environment } from "../config.js";

const page = /^\/[A-Za-z0-9._~/%-]*(?:#!?\/[A-Za-z0-9._~/%-]*)?$/u;
const field = z.strictObject({
  page: z.string().max(200).regex(page),
  marker: z.string().regex(/^[A-Za-z][A-Za-z0-9.]{0,79}$/u),
  kind: z.enum(["fill", "select"]),
  value: z.string().min(1).max(120).regex(/^[^\p{Cc}\p{Cf}]+$/u),
});

const policies = z.array(z.strictObject({
  origin: z.url().refine(value => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return url.origin === value && ["http:", "https:"].includes(url.protocol) &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  }),
  sessionRefreshPath: z.string().max(200).regex(/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/u).optional(),
  fields: z.array(field).max(32).default([]),
})).max(20);

export type DiscoveryField = z.infer<typeof field>;
export type DiscoveryPolicy = z.infer<typeof policies>[number];

export function discoveryPolicies(env: Environment): ReadonlyMap<string, DiscoveryPolicy> {
  const raw = env.DAP_STUDIO_DEV_EXPLORATION;
  if (env.NODE_ENV !== "development" || !raw) return new Map();
  let parsed: unknown;
  try { parsed = JSON.parse(raw); }
  catch { throw new Error("DAP_STUDIO_DEV_EXPLORATION must be valid JSON"); }
  const result = policies.safeParse(parsed);
  if (!result.success) throw new Error("DAP_STUDIO_DEV_EXPLORATION contains an invalid policy");
  const byOrigin = new Map<string, DiscoveryPolicy>();
  for (const policy of result.data) {
    const targets = policy.fields.map(({ page, marker }) => JSON.stringify([page, marker]));
    if (byOrigin.has(policy.origin) || new Set(targets).size !== targets.length) {
      throw new Error("DAP_STUDIO_DEV_EXPLORATION contains a duplicate origin or field");
    }
    byOrigin.set(policy.origin, policy);
  }
  return byOrigin;
}
