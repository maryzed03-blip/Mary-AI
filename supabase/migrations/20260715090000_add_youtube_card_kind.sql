-- Add 'youtube' as a card kind. Must be its own transaction/migration
-- (Postgres won't let a new enum value be used in the same transaction it's added in).
ALTER TYPE public.card_kind ADD VALUE IF NOT EXISTS 'youtube';
