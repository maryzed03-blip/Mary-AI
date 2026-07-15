-- Each new enum value added separately (can't be used until committed —
-- these must not be combined with statements that use them in the same tx).
ALTER TYPE public.card_kind ADD VALUE IF NOT EXISTS 'tiktok';
ALTER TYPE public.card_kind ADD VALUE IF NOT EXISTS 'instagram';
ALTER TYPE public.card_kind ADD VALUE IF NOT EXISTS 'website';
ALTER TYPE public.card_kind ADD VALUE IF NOT EXISTS 'voice';
