import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "../authoring/tenant-tx.js";
import type { TenantPool } from "../authoring/tenant-tx.js";
import { audienceName, createUiGuideOperations } from "../studio/ui-guide-operations.js";
import { uuid } from "./store.js";
import type { PlatformStore, WidgetInstallation } from "./store.js";

type Scope = Pick<WidgetInstallation, "tenantId" | "applicationId">;
const entry = z.strictObject({
  origin: z.string().url().max(400),
  guideId: z.string().min(1).max(80),
  audience: audienceName.refine(name => name !== "legacy"),
});
const changes = entry.extend({ successSignal: z.string().regex(/^[a-z][A-Za-z0-9.]{0,79}$/u).nullable() });

export function widgetPublications(pool: TenantPool) {
  return {
    available(scope: Scope, origin: string, audience: string) {
      return withTenant(pool, scope.tenantId, async tx => (await tx.query(`
        SELECT DISTINCT ON (binding.guide_id) binding.guide_id AS "guideId", binding.success_signal AS "successSignal",
          binding.guide_version::text AS version
        FROM public.widget_guidance_publications binding
        JOIN public.walkthrough_definitions guide ON guide.tenant_id = binding.tenant_id AND guide.walkthrough_id = binding.guide_id
        WHERE binding.tenant_id = $1 AND binding.application_id = $2 AND binding.origin = $3 AND binding.audience IN ('public', $4)
          AND guide.application_id = $2 AND guide.status = 'published' AND binding.enabled AND guide.updated_at = binding.guide_version
        ORDER BY binding.guide_id, (binding.audience = $4) DESC`, [scope.tenantId, scope.applicationId, origin, audience])).rows as {
        guideId: string; successSignal: string | null; version: string;
      }[]);
    },
    restricted(scope: Scope) {
      return withTenant(pool, scope.tenantId, async tx => new Set((await tx.query(`
        SELECT DISTINCT guide_id FROM public.widget_guidance_publications
        WHERE tenant_id = $1 AND application_id = $2 AND audience <> 'public'`, [scope.tenantId, scope.applicationId])).rows.map(row => String(row.guide_id))));
    },
  };
}

// Registered inside the authenticated platform routes, which verify same-origin writes.
export function registerWidgetPublications(app: FastifyInstance, pool: TenantPool, store: PlatformStore) {
  const path = "/api/platform/tenants/:id/ui-guide-publications";
  const operations = createUiGuideOperations(pool);
  app.get<{ Params: { id: string } }>(path, async (req, reply) => {
    const tenant = uuid.safeParse(req.params.id);
    const query = z.strictObject({ origin: entry.shape.origin }).safeParse(req.query);
    const installation = tenant.success ? await store.lookup(tenant.data) : undefined;
    if (!query.success || !installation?.allowedOrigins.includes(query.data.origin)) return reply.code(404).send({ error: "not_found" });
    return withTenant(pool, installation.tenantId, async tx => ({
      guides: (await tx.query(`SELECT walkthrough_id AS id, definition->>'title' AS title,
        CASE definition->'steps'->(-2)->>'target'
          WHEN 'series.create.submit' THEN 'series.created'
          WHEN 'episode.create.submit' THEN 'episode.created'
        END AS "suggestedSignal"
        FROM public.walkthrough_definitions
        WHERE tenant_id = $1 AND application_id = $2 AND status = 'published' ORDER BY walkthrough_id`,
      [installation.tenantId, installation.applicationId])).rows,
      bindings: (await tx.query(`SELECT binding.guide_id AS "guideId", binding.audience, binding.success_signal AS "successSignal",
        (binding.enabled AND binding.guide_version = guide.updated_at AND guide.status = 'published') AS active
        FROM public.widget_guidance_publications binding
        JOIN public.walkthrough_definitions guide ON guide.tenant_id = binding.tenant_id AND guide.walkthrough_id = binding.guide_id
        WHERE binding.tenant_id = $1 AND binding.application_id = $2 AND binding.origin = $3 ORDER BY binding.guide_id, binding.audience`,
      [installation.tenantId, installation.applicationId, query.data.origin])).rows,
    }));
  });
  app.post<{ Params: { id: string } }>(path, async (req, reply) => {
    const id = uuid.safeParse(req.params.id);
    const input = changes.safeParse(req.body);
    if (!id.success || !input.success) return reply.code(422).send({ error: "invalid_publication" });
    const installation = await store.lookup(id.data);
    const { origin, guideId, audience, successSignal } = input.data;
    if (!installation?.allowedOrigins.includes(origin)) return reply.code(404).send({ error: "not_found" });
    if (audience !== "public" && !await operations.roleConfig(installation, origin)) {
      return reply.code(409).send({ error: "role_key_required" });
    }
    const saved = await withTenant(pool, installation.tenantId, async tx => tx.query(`
      INSERT INTO public.widget_guidance_publications (tenant_id, application_id, origin, guide_id, audience, guide_version, success_signal)
      SELECT tenant_id, application_id, $3, walkthrough_id, $5, updated_at, $6
      FROM public.walkthrough_definitions WHERE tenant_id = $1 AND application_id = $2 AND walkthrough_id = $4 AND status = 'published'
      ON CONFLICT (tenant_id, application_id, origin, guide_id, audience)
      DO UPDATE SET enabled = true, guide_version = EXCLUDED.guide_version, success_signal = EXCLUDED.success_signal`,
    [installation.tenantId, installation.applicationId, origin, guideId, audience, successSignal]));
    return saved.rowCount ? { saved: true } : reply.code(404).send({ error: "guide_not_published" });
  });
  app.delete<{ Params: { id: string } }>(path, async (req, reply) => {
    const id = uuid.safeParse(req.params.id);
    const input = entry.safeParse(req.body);
    const installation = id.success ? await store.lookup(id.data) : undefined;
    if (!input.success || !installation?.allowedOrigins.includes(input.data.origin)) return reply.code(404).send({ error: "not_found" });
    await withTenant(pool, installation.tenantId, tx => tx.query(`
      UPDATE public.widget_guidance_publications SET enabled = false WHERE tenant_id = $1 AND application_id = $2 AND origin = $3 AND guide_id = $4 AND audience = $5`,
    [installation.tenantId, installation.applicationId, input.data.origin, input.data.guideId, input.data.audience]));
    return reply.code(204).send();
  });
}
