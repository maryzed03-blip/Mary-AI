import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

const providerSchema = z.enum(["openai", "anthropic"]);

// Save/replace an API key (encrypted server-side).
export const saveApiKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ provider: providerSchema, apiKey: z.string().min(10).max(500) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { encryptString, keyHint } = await import("@/lib/crypto.server");
    const enc = encryptString(data.apiKey);
    const hint = keyHint(data.apiKey);
    const { error } = await (context.supabase as any).from("api_keys").upsert(
      {
        user_id: context.userId,
        provider: data.provider,
        ciphertext: enc.ciphertext,
        iv: enc.iv,
        tag: enc.tag,
        key_hint: hint,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,provider" },
    );
    if (error) throw new Error(error.message);
    return { ok: true, hint };
  });

export const listApiKeys = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await (context.supabase as any)
      .from("api_keys")
      .select("provider, key_hint, updated_at")
      .order("provider");
    if (error) throw new Error(error.message);
    return data as Array<{ provider: "openai" | "anthropic"; key_hint: string; updated_at: string }>;
  });

export const deleteApiKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ provider: providerSchema }).parse(input))
  .handler(async ({ data, context }) => {
    const { error } = await (context.supabase as any)
      .from("api_keys")
      .delete()
      .eq("provider", data.provider);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// Server-only helper — resolve decrypted API key for a user & provider.
export async function getUserApiKey(
  supabase: any,
  provider: "openai" | "anthropic",
): Promise<string | null> {
  const { data, error } = await supabase
    .from("api_keys")
    .select("ciphertext, iv, tag")
    .eq("provider", provider)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const { decryptString } = await import("@/lib/crypto.server");
  return decryptString(data);
}
