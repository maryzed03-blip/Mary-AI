import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { listApiKeys, saveApiKey, deleteApiKey } from "@/lib/ai-keys.functions";
import { getUsageSummary } from "@/lib/usage.functions";

export const Route = createFileRoute("/_authenticated/settings")({
  component: SettingsPage,
});

function SettingsPage() {
  const qc = useQueryClient();
  const list = useServerFn(listApiKeys);
  const save = useServerFn(saveApiKey);
  const del = useServerFn(deleteApiKey);
  const usage = useServerFn(getUsageSummary);

  const { data: keys } = useQuery({ queryKey: ["api-keys"], queryFn: () => list() });
  const { data: use } = useQuery({ queryKey: ["usage"], queryFn: () => usage() });

  const saveM = useMutation({
    mutationFn: (v: { provider: "openai" | "anthropic"; apiKey: string }) =>
      save({ data: v }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["api-keys"] });
      toast.success("Αποθηκεύτηκε");
    },
    onError: (e: any) => toast.error(e?.message ?? "Σφάλμα"),
  });
  const delM = useMutation({
    mutationFn: (provider: "openai" | "anthropic") => del({ data: { provider } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["api-keys"] }),
  });

  return (
    <div className="max-w-3xl mx-auto p-8 space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">Settings</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Τα κλειδιά αποθηκεύονται κρυπτογραφημένα (AES-256-GCM) στον server. Δεν εμφανίζονται ποτέ ξανά μετά την αποθήκευση.
        </p>
      </div>

      <section className="surface-panel p-6 space-y-4">
        <h2 className="font-semibold">API Keys</h2>
        <KeyRow
          provider="openai"
          label="OpenAI"
          hint={keys?.find((k) => k.provider === "openai")?.key_hint}
          onSave={(v) => saveM.mutate({ provider: "openai", apiKey: v })}
          onDelete={() => delM.mutate("openai")}
          placeholder="sk-…"
        />
        <KeyRow
          provider="anthropic"
          label="Anthropic"
          hint={keys?.find((k) => k.provider === "anthropic")?.key_hint}
          onSave={(v) => saveM.mutate({ provider: "anthropic", apiKey: v })}
          onDelete={() => delM.mutate("anthropic")}
          placeholder="sk-ant-…"
        />
        <p className="text-xs text-muted-foreground">
          Το OpenAI key χρειάζεται και για embeddings (indexing των PDF/Word).
        </p>
      </section>

      <section className="surface-panel p-6">
        <h2 className="font-semibold mb-4">Κατανάλωση</h2>
        <div className="grid grid-cols-2 gap-4 mb-6">
          <Stat label="Συνολικό κόστος" value={`$${(use?.totalCost ?? 0).toFixed(4)}`} />
          <Stat label="Συνολικά tokens" value={(use?.totalTokens ?? 0).toLocaleString()} />
        </div>
        {use?.byModel.length ? (
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground text-left">
              <tr>
                <th className="py-2">Model</th>
                <th>Κλήσεις</th>
                <th>Prompt</th>
                <th>Compl.</th>
                <th>Emb.</th>
                <th className="text-right">Κόστος</th>
              </tr>
            </thead>
            <tbody>
              {use.byModel.map((r) => (
                <tr key={`${r.provider}/${r.model}`} className="border-t border-border">
                  <td className="py-2">
                    <span className="text-muted-foreground">{r.provider}·</span>
                    {r.model}
                  </td>
                  <td>{r.calls}</td>
                  <td>{r.prompt.toLocaleString()}</td>
                  <td>{r.completion.toLocaleString()}</td>
                  <td>{r.embedding.toLocaleString()}</td>
                  <td className="text-right">${r.cost.toFixed(5)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-sm text-muted-foreground">Δεν υπάρχει ακόμη χρήση.</p>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-canvas border border-border p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-semibold mt-1">{value}</div>
    </div>
  );
}

function KeyRow({
  label,
  hint,
  onSave,
  onDelete,
  placeholder,
}: {
  provider: "openai" | "anthropic";
  label: string;
  hint?: string;
  onSave: (v: string) => void;
  onDelete: () => void;
  placeholder: string;
}) {
  const [value, setValue] = useState("");
  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <label className="text-sm font-medium">{label}</label>
        {hint && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            Αποθηκευμένο: <code className="bg-canvas px-1.5 py-0.5 rounded">{hint}</code>
            <button
              onClick={onDelete}
              className="text-destructive hover:underline"
            >
              διαγραφή
            </button>
          </div>
        )}
      </div>
      <div className="flex gap-2">
        <input
          type="password"
          placeholder={placeholder}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="flex-1 rounded-md bg-input border border-border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
        />
        <button
          onClick={() => {
            if (!value.trim()) return;
            onSave(value.trim());
            setValue("");
          }}
          className="rounded-md bg-primary text-primary-foreground px-4 text-sm font-medium"
        >
          Αποθήκευση
        </button>
      </div>
    </div>
  );
}
