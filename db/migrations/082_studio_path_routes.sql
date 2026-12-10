ALTER TABLE public.studio_registry_routes
  DROP CONSTRAINT studio_registry_routes_page_check,
  ADD CONSTRAINT studio_registry_routes_page_check CHECK (
    char_length(page) <= 120
    AND page ~ '^/((#/)?[A-Za-z0-9._~-]+(/[A-Za-z0-9._~-]+)*)?$'
  );
