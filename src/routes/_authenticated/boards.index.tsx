import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listBoards, createBoard, deleteBoard } from "@/lib/boards.functions";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/boards/")({
  component: BoardsPage,
});

function BoardsPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const list = useServerFn(listBoards);
  const create = useServerFn(createBoard);
  const del = useServerFn(deleteBoard);

  const { data, isLoading } = useQuery({
    queryKey: ["boards"],
    queryFn: () => list(),
  });

  const createM = useMutation({
    mutationFn: () => create({ data: { title: "Νέο board" } }),
    onSuccess: (b) => {
      qc.invalidateQueries({ queryKey: ["boards"] });
      navigate({ to: "/boards/$boardId", params: { boardId: b.id } });
    },
    onError: (e: any) => toast.error(e?.message ?? "Σφάλμα"),
  });

  const delM = useMutation({
    mutationFn: (id: string) => del({ data: { id } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["boards"] }),
  });

  return (
    <div className="max-w-5xl mx-auto p-8">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl font-semibold">Τα boards σου</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Κάθε board είναι ένας άπειρος καμβάς με κάρτες και chat.
          </p>
        </div>
        <button
          onClick={() => createM.mutate()}
          disabled={createM.isPending}
          className="rounded-md bg-primary text-primary-foreground px-4 py-2 text-sm font-medium disabled:opacity-50"
        >
          + Νέο board
        </button>
      </div>

      {isLoading ? (
        <p className="text-muted-foreground">Φόρτωση…</p>
      ) : (data?.length ?? 0) === 0 ? (
        <div className="surface-panel p-8 text-center">
          <p className="text-muted-foreground">
            Δεν υπάρχουν boards ακόμη. Δημιούργησε το πρώτο σου.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {data?.map((b) => (
            <div
              key={b.id}
              className="surface-panel p-5 hover:border-primary/50 transition-colors group relative"
            >
              <Link
                to="/boards/$boardId"
                params={{ boardId: b.id }}
                className="block"
              >
                <h3 className="font-medium truncate">{b.title}</h3>
                <p className="text-xs text-muted-foreground mt-2">
                  Τελ. ενημέρωση {new Date(b.updated_at).toLocaleDateString("el-GR")}
                </p>
              </Link>
              <button
                onClick={(e) => {
                  e.preventDefault();
                  if (confirm(`Διαγραφή "${b.title}";`)) delM.mutate(b.id);
                }}
                className="absolute top-3 right-3 opacity-0 group-hover:opacity-100 text-xs text-muted-foreground hover:text-destructive"
              >
                Διαγραφή
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
