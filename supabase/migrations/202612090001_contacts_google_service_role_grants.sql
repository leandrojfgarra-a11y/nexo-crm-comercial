-- Grants estritamente necessarios ao cliente server-only de Google Contatos.
-- Acesso autenticado/RLS e grants das RPCs permanecem inalterados.
BEGIN;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.google_contacts_accounts TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.google_contact_mappings TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.google_contact_sync_queue TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.google_contact_sync_states TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.google_contact_sync_runs TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.google_contact_conflicts TO service_role;

-- Rate limits sao alterados somente pela RPC SECURITY DEFINER chamada pela sessao.
-- O service client nao acessa essa tabela diretamente.

GRANT SELECT ON TABLE public.crm_contact_categories TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.crm_contacts TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.crm_contact_methods TO service_role;

COMMIT;
