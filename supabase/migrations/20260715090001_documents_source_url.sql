-- Documents can now originate from a URL (e.g. YouTube) instead of an uploaded file.
ALTER TABLE public.documents ALTER COLUMN storage_path DROP NOT NULL;
ALTER TABLE public.documents ALTER COLUMN mime DROP NOT NULL;
ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'file'
  CHECK (source_type IN ('file', 'youtube'));
ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS source_url TEXT;
