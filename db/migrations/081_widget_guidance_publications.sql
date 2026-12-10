CREATE TABLE public.widget_guidance_publications (
  tenant_id uuid NOT NULL,
  application_id text NOT NULL,
  origin text NOT NULL,
  guide_id text NOT NULL,
  audience text NOT NULL CHECK (audience ~ '^[a-z][a-z0-9-]{0,40}$' AND audience <> 'legacy'),
  guide_version timestamptz NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  success_signal text CHECK (success_signal ~ '^[a-z][A-Za-z0-9.]{0,79}$'),
  PRIMARY KEY (tenant_id, application_id, origin, guide_id, audience),
  FOREIGN KEY (tenant_id, application_id) REFERENCES public.platform_installations (tenant_id, application_id),
  FOREIGN KEY (tenant_id, guide_id) REFERENCES public.walkthrough_definitions (tenant_id, walkthrough_id)
);

ALTER TABLE public.widget_guidance_publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.widget_guidance_publications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON public.widget_guidance_publications
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.widget_guidance_publications TO dap_app;
