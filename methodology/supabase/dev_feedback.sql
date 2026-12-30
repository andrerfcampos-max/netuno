-- ============================================================================
-- Módulo Exportável: Mensagens ao Desenvolvedor (dev_feedback)
-- Execute no SQL Editor do Supabase para habilitar relatos, respostas e anexos.
-- ============================================================================

-- 1. Tabela de Mensagens ao Desenvolvedor
CREATE TABLE IF NOT EXISTS public.dev_feedback (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('bug', 'improvement', 'data_correction', 'question')),
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved', 'approved', 'wont_fix')),
  description TEXT NOT NULL,
  sender_name TEXT NOT NULL DEFAULT 'Testador Remoto',
  sender_role TEXT NOT NULL DEFAULT 'Equipe / Usuário',
  page_context TEXT,
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  replies JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.dev_feedback ENABLE ROW LEVEL SECURITY;

-- Testadores remotos podem ler, enviar novos relatos e responder/atualizar acompanhamento
CREATE POLICY "Leitura publica de feedback" ON public.dev_feedback FOR SELECT USING (true);
CREATE POLICY "Envio publico de feedback" ON public.dev_feedback FOR INSERT WITH CHECK (true);
CREATE POLICY "Atualizacao publica de feedback" ON public.dev_feedback FOR UPDATE USING (true);
CREATE POLICY "Exclusao publica de feedback" ON public.dev_feedback FOR DELETE USING (true);

-- 2. Bucket de Storage para Prints, Áudios e Arquivos do Feedback
INSERT INTO storage.buckets (id, name, public)
VALUES ('dev-feedback-files', 'dev-feedback-files', true)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Leitura publica de anexos feedback"
ON storage.objects FOR SELECT
USING (bucket_id = 'dev-feedback-files');

CREATE POLICY "Upload publico de anexos feedback"
ON storage.objects FOR INSERT
WITH CHECK (bucket_id = 'dev-feedback-files');

CREATE POLICY "Exclusao publica de anexos feedback"
ON storage.objects FOR DELETE
USING (bucket_id = 'dev-feedback-files');

-- 3. Permissões explícitas para roles anon e authenticated
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.dev_feedback TO anon, authenticated;
