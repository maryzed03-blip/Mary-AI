import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation as _useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  StickyNote,
  FileText,
  Globe,
  Instagram,
  Youtube,
  Mic,
  Type,
  MessageSquarePlus,
  Plus,
  Minus,
  Maximize2,
  Undo2,
  Redo2,
  X,
  Pencil,
  Check,
  Send,
  Sparkles,
} from "lucide-react";
import { getBoard } from "@/lib/boards.functions";
import { updateCard, deleteCard, createNoteCard, uploadDocumentCard } from "@/lib/cards.functions";
import { addYoutubeCard } from "@/lib/youtube.functions";
import { addTiktokCard } from "@/lib/tiktok.functions";
import { addInstagramCard } from "@/lib/instagram.functions";
import { addWebsiteCard } from "@/lib/website.functions";
import { uploadVoiceCard } from "@/lib/voice.functions";
import { askChat } from "@/lib/chat.functions";
import { listApiKeys } from "@/lib/ai-keys.functions";
import { MODELS } from "@/lib/pricing";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/boards/$boardId")({
  component: BoardPage,
});

type Card = {
  id: string;
  kind:
    | "note"
    | "pdf"
    | "docx"
    | "generated"
    | "youtube"
    | "tiktok"
    | "instagram"
    | "website"
    | "voice";
  title: string;
  content: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
};

const CARD_TINT: Record<Card["kind"], string> = {
  note: "var(--color-card-note)",
  pdf: "var(--color-card-doc)",
  docx: "var(--color-card-doc)",
  generated: "var(--color-card-ai)",
  youtube: "var(--color-card-doc)",
  tiktok: "var(--color-card-doc)",
  instagram: "var(--color-card-doc)",
  website: "var(--color-card-doc)",
  voice: "var(--color-card-doc)",
};
const CARD_LABEL: Record<Card["kind"], string> = {
  note: "Note",
  pdf: "PDF",
  docx: "Word",
  generated: "AI",
  youtube: "YouTube",
  tiktok: "TikTok",
  instagram: "Instagram",
  website: "Ιστοσελίδα",
  voice: "Voice",
};
const CARD_ICON: Record<Card["kind"], typeof StickyNote> = {
  note: StickyNote,
  pdf: FileText,
  docx: FileText,
  generated: Sparkles,
  youtube: Youtube,
  tiktok: TikTokGlyph as unknown as typeof StickyNote,
  instagram: Instagram,
  website: Globe,
  voice: Mic,
};

function BoardPage() {
  const { boardId } = Route.useParams();
  const qc = useQueryClient();
  const get = useServerFn(getBoard);
  const createNote = useServerFn(createNoteCard);
  const uploadDoc = useServerFn(uploadDocumentCard);
  const addYoutube = useServerFn(addYoutubeCard);
  const addTiktok = useServerFn(addTiktokCard);
  const addInstagram = useServerFn(addInstagramCard);
  const addWebsite = useServerFn(addWebsiteCard);
  const uploadVoice = useServerFn(uploadVoiceCard);
  const patchCard = useServerFn(updateCard);
  const delCard = useServerFn(deleteCard);
  const listKeys = useServerFn(listApiKeys);
  const ask = useServerFn(askChat);

  const { data } = useQuery({
    queryKey: ["board", boardId],
    queryFn: () => get({ data: { id: boardId } }),
  });
  const { data: keys } = useQuery({ queryKey: ["api-keys"], queryFn: () => listKeys() });

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [uploading, setUploading] = useState(false);
  const [voiceUploading, setVoiceUploading] = useState(false);
  const [urlDialogKind, setUrlDialogKind] = useState<
    "youtube" | "tiktok" | "instagram" | "website" | null
  >(null);
  const [urlValue, setUrlValue] = useState("");
  const [urlLoading, setUrlLoading] = useState(false);

  // Chat lives on the canvas as a floating card (world coords)
  const [chat, setChat] = useState({ x: 640, y: 120, w: 440, h: 520, visible: true });

  const cards = (data?.cards ?? []) as Card[];

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };

  const worldFromScreen = (sx: number, sy: number) => ({
    x: (sx - pan.x) / zoom,
    y: (sy - pan.y) / zoom,
  });

  const addNote = async () => {
    const { x, y } = worldFromScreen(260, 160);
    await createNote({
      data: { boardId, x, y, title: "Σημείωση", content: "" },
    });
    qc.invalidateQueries({ queryKey: ["board", boardId] });
  };

  const onFile = async (file: File) => {
    if (!keys?.find((k) => k.provider === "openai")) {
      toast.error("Πρόσθεσε OpenAI API key στα Settings πρώτα.");
      return;
    }
    setUploading(true);
    try {
      const arr = new Uint8Array(await file.arrayBuffer());
      let bin = "";
      for (let i = 0; i < arr.byteLength; i++) bin += String.fromCharCode(arr[i]);
      const base64 = btoa(bin);
      const { x, y } = worldFromScreen(260, 160);
      const r = await uploadDoc({
        data: {
          boardId,
          filename: file.name,
          mime:
            file.type ||
            (file.name.endsWith(".pdf")
              ? "application/pdf"
              : "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
          base64,
          x,
          y,
        },
      });
      toast.success(`Δημιουργήθηκαν ${r.chunkCount} chunks.`);
      qc.invalidateQueries({ queryKey: ["board", boardId] });
    } catch (e: any) {
      toast.error(e?.message ?? "Σφάλμα upload");
    } finally {
      setUploading(false);
    }
  };

  const onSubmitUrl = async () => {
    if (!urlValue.trim() || !urlDialogKind) return;
    if (!keys?.find((k) => k.provider === "openai")) {
      toast.error("Πρόσθεσε OpenAI API key στα Settings πρώτα.");
      return;
    }
    setUrlLoading(true);
    try {
      const { x, y } = worldFromScreen(260, 160);
      const payload = { boardId, url: urlValue.trim(), x, y };
      const r = await (urlDialogKind === "youtube"
        ? addYoutube({ data: payload })
        : urlDialogKind === "tiktok"
          ? addTiktok({ data: payload })
          : urlDialogKind === "instagram"
            ? addInstagram({ data: payload })
            : addWebsite({ data: payload }));
      toast.success(`Έτοιμο — ${r.chunkCount} chunks.`);
      setUrlValue("");
      setUrlDialogKind(null);
      qc.invalidateQueries({ queryKey: ["board", boardId] });
    } catch (e: any) {
      toast.error(e?.message ?? "Σφάλμα");
    } finally {
      setUrlLoading(false);
    }
  };

  const onVoiceFile = async (file: File) => {
    if (!keys?.find((k) => k.provider === "openai")) {
      toast.error("Πρόσθεσε OpenAI API key στα Settings πρώτα.");
      return;
    }
    setVoiceUploading(true);
    try {
      const arr = new Uint8Array(await file.arrayBuffer());
      let bin = "";
      for (let i = 0; i < arr.byteLength; i++) bin += String.fromCharCode(arr[i]);
      const base64 = btoa(bin);
      const { x, y } = worldFromScreen(260, 160);
      const r = await uploadVoice({
        data: { boardId, filename: file.name, mime: file.type || "audio/mpeg", base64, x, y },
      });
      toast.success(`Μεταγραφή έτοιμη — ${r.chunkCount} chunks.`);
      qc.invalidateQueries({ queryKey: ["board", boardId] });
    } catch (e: any) {
      toast.error(e?.message ?? "Σφάλμα μεταγραφής");
    } finally {
      setVoiceUploading(false);
    }
  };

  const canvasRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<
    | { kind: "card"; id: string; startX: number; startY: number; cardX: number; cardY: number }
    | { kind: "chat"; startX: number; startY: number; cardX: number; cardY: number }
    | null
  >(null);
  const panRef = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(
    null,
  );

  const onCardMouseDown = (e: React.MouseEvent, card: Card) => {
    e.stopPropagation();
    dragRef.current = {
      kind: "card",
      id: card.id,
      startX: e.clientX,
      startY: e.clientY,
      cardX: card.x,
      cardY: card.y,
    };
  };
  const onChatMouseDown = (e: React.MouseEvent) => {
    e.stopPropagation();
    dragRef.current = {
      kind: "chat",
      startX: e.clientX,
      startY: e.clientY,
      cardX: chat.x,
      cardY: chat.y,
    };
  };
  const onCanvasMouseDown = (e: React.MouseEvent) => {
    panRef.current = { startX: e.clientX, startY: e.clientY, panX: pan.x, panY: pan.y };
    setSelected(new Set());
  };

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const d = dragRef.current;
      if (d?.kind === "card") {
        const nx = d.cardX + (e.clientX - d.startX) / zoom;
        const ny = d.cardY + (e.clientY - d.startY) / zoom;
        qc.setQueryData(["board", boardId], (old: any) => {
          if (!old) return old;
          return {
            ...old,
            cards: old.cards.map((c: Card) => (c.id === d.id ? { ...c, x: nx, y: ny } : c)),
          };
        });
      } else if (d?.kind === "chat") {
        const nx = d.cardX + (e.clientX - d.startX) / zoom;
        const ny = d.cardY + (e.clientY - d.startY) / zoom;
        setChat((c) => ({ ...c, x: nx, y: ny }));
      } else if (panRef.current) {
        const p = panRef.current;
        setPan({ x: p.panX + (e.clientX - p.startX), y: p.panY + (e.clientY - p.startY) });
      }
    };
    const onUp = async () => {
      const d = dragRef.current;
      if (d?.kind === "card") {
        dragRef.current = null;
        const c = (qc.getQueryData(["board", boardId]) as any)?.cards.find(
          (c: Card) => c.id === d.id,
        );
        if (c) await patchCard({ data: { id: c.id, x: c.x, y: c.y } });
      }
      dragRef.current = null;
      panRef.current = null;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [zoom, qc, boardId, patchCard]);

  const onWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      setZoom((z) => Math.max(0.3, Math.min(2, z - e.deltaY * 0.001)));
    }
  };

  // Compute connection lines from each selected card to chat card (in world coords)
  const connections = useMemo(() => {
    if (!chat.visible) return [];
    const cx = chat.x;
    const cy = chat.y + chat.h / 2;
    return cards
      .filter((c) => selected.has(c.id))
      .map((c) => ({
        id: c.id,
        x1: c.x + c.w,
        y1: c.y + c.h / 2,
        x2: cx,
        y2: cy,
      }));
  }, [cards, selected, chat]);

  // Extent for SVG overlay (large canvas)
  const EXT = 8000;

  return (
    <div className="flex h-full bg-canvas">
      {/* Left icon sidebar */}
      <aside className="w-14 border-r border-border bg-surface flex flex-col items-center py-3 gap-1">
        <SidebarBtn label="Chat" onClick={() => setChat((c) => ({ ...c, visible: !c.visible }))}>
          <MessageSquarePlus className="w-5 h-5" />
        </SidebarBtn>
        <div className="w-8 h-px bg-border my-1" />
        <SidebarBtn label="TikTok" onClick={() => setUrlDialogKind("tiktok")}>
          <TikTokGlyph />
        </SidebarBtn>
        <SidebarBtn label="YouTube" onClick={() => setUrlDialogKind("youtube")}>
          <Youtube className="w-5 h-5" />
        </SidebarBtn>
        <SidebarBtn label="Instagram" onClick={() => setUrlDialogKind("instagram")}>
          <Instagram className="w-5 h-5" />
        </SidebarBtn>
        <SidebarBtn label="Ιστοσελίδα" onClick={() => setUrlDialogKind("website")}>
          <Globe className="w-5 h-5" />
        </SidebarBtn>
        <div className="w-8 h-px bg-border my-1" />
        <label
          title="Ανέβασμα PDF/Word"
          className={`w-10 h-10 flex items-center justify-center rounded-md hover:bg-accent cursor-pointer text-muted-foreground hover:text-foreground ${uploading ? "opacity-50" : ""}`}
        >
          <FileText className="w-5 h-5" />
          <input
            type="file"
            accept=".pdf,.docx,application/pdf"
            className="hidden"
            disabled={uploading}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onFile(f);
              e.target.value = "";
            }}
          />
        </label>
        <label
          title="Ανέβασμα φωνητικού (mp3/wav/m4a…)"
          className={`w-10 h-10 flex items-center justify-center rounded-md hover:bg-accent cursor-pointer text-muted-foreground hover:text-foreground ${voiceUploading ? "opacity-50" : ""}`}
        >
          <Mic className="w-5 h-5" />
          <input
            type="file"
            accept="audio/*,.mp3,.wav,.m4a,.webm,.ogg"
            className="hidden"
            disabled={voiceUploading}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onVoiceFile(f);
              e.target.value = "";
            }}
          />
        </label>
        <SidebarBtn label="Σημείωση" onClick={addNote}>
          <Type className="w-5 h-5" />
        </SidebarBtn>
      </aside>

      {/* Canvas */}
      <div className="flex-1 relative overflow-hidden">
        <div
          ref={canvasRef}
          onMouseDown={onCanvasMouseDown}
          onWheel={onWheel}
          className="w-full h-full canvas-grid-bg cursor-grab active:cursor-grabbing overflow-hidden select-none"
        >
          <div
            className="absolute origin-top-left"
            style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
          >
            {/* Connection lines */}
            <svg
              width={EXT}
              height={EXT}
              className="absolute top-0 left-0 pointer-events-none"
              style={{ overflow: "visible" }}
            >
              {connections.map((c) => {
                const dx = Math.abs(c.x2 - c.x1);
                const path = `M ${c.x1} ${c.y1} C ${c.x1 + dx / 2} ${c.y1}, ${c.x2 - dx / 2} ${c.y2}, ${c.x2} ${c.y2}`;
                return (
                  <g key={c.id}>
                    <path
                      d={path}
                      fill="none"
                      stroke="var(--color-primary)"
                      strokeWidth={1.5}
                      strokeDasharray="6 5"
                      opacity={0.7}
                    />
                    <circle cx={c.x1} cy={c.y1} r={4} fill="var(--color-primary)" />
                    <circle cx={c.x2} cy={c.y2} r={4} fill="var(--color-primary)" />
                  </g>
                );
              })}
            </svg>

            {cards.map((c) => (
              <CardView
                key={c.id}
                card={c}
                selected={selected.has(c.id)}
                onSelect={() => toggleSelect(c.id)}
                onMouseDown={(e) => onCardMouseDown(e, c)}
                onDelete={async () => {
                  if (!confirm(`Διαγραφή "${c.title}";`)) return;
                  await delCard({ data: { id: c.id } });
                  qc.invalidateQueries({ queryKey: ["board", boardId] });
                }}
                onEdit={async (patch) => {
                  await patchCard({ data: { id: c.id, ...patch } });
                  qc.invalidateQueries({ queryKey: ["board", boardId] });
                }}
              />
            ))}

            {chat.visible && (
              <ChatCard
                x={chat.x}
                y={chat.y}
                w={chat.w}
                h={chat.h}
                onMouseDown={onChatMouseDown}
                onClose={() => setChat((c) => ({ ...c, visible: false }))}
                selectedCardIds={Array.from(selected)}
                cards={cards}
                hasOpenAI={!!keys?.find((k) => k.provider === "openai")}
                hasAnthropic={!!keys?.find((k) => k.provider === "anthropic")}
                onAsk={async (args) => {
                  const r = await ask({ data: { boardId, ...args } });
                  if (args.saveAsCard) qc.invalidateQueries({ queryKey: ["board", boardId] });
                  return r;
                }}
              />
            )}
          </div>
        </div>

        {/* Bottom-right controls */}
        <div className="absolute bottom-4 right-4 z-20 flex items-center gap-1 float-panel px-1.5 py-1 text-muted-foreground">
          <IconBtn label="Undo" disabled>
            <Undo2 className="w-4 h-4" />
          </IconBtn>
          <IconBtn label="Redo" disabled>
            <Redo2 className="w-4 h-4" />
          </IconBtn>
          <div className="w-px h-5 bg-border mx-1" />
          <IconBtn label="Zoom in" onClick={() => setZoom((z) => Math.min(2, z + 0.1))}>
            <Plus className="w-4 h-4" />
          </IconBtn>
          <span className="text-xs w-10 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
          <IconBtn label="Zoom out" onClick={() => setZoom((z) => Math.max(0.3, z - 0.1))}>
            <Minus className="w-4 h-4" />
          </IconBtn>
          <IconBtn
            label="Reset"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
          >
            <Maximize2 className="w-4 h-4" />
          </IconBtn>
        </div>
      </div>

      <Dialog
        open={urlDialogKind !== null}
        onOpenChange={(open) => !open && setUrlDialogKind(null)}
      >
        <DialogContent>
          {urlDialogKind && (
            <>
              <DialogHeader>
                <DialogTitle>{URL_DIALOG_CONFIG[urlDialogKind].title}</DialogTitle>
              </DialogHeader>
              <p className="text-xs text-muted-foreground -mt-2">
                {URL_DIALOG_CONFIG[urlDialogKind].desc}
              </p>
              <Input
                autoFocus
                placeholder={URL_DIALOG_CONFIG[urlDialogKind].placeholder}
                value={urlValue}
                onChange={(e) => setUrlValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !urlLoading) onSubmitUrl();
                }}
              />
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => setUrlDialogKind(null)}
                  disabled={urlLoading}
                >
                  Άκυρο
                </Button>
                <Button onClick={onSubmitUrl} disabled={urlLoading || !urlValue.trim()}>
                  {urlLoading ? "Επεξεργασία…" : "Πρόσθεσε"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

const URL_DIALOG_CONFIG = {
  youtube: {
    title: "Πρόσθεσε βίντεο YouTube",
    placeholder: "https://www.youtube.com/watch?v=…",
    desc: "Παίρνουμε τη μεταγραφή (υπότιτλους) και τη μετατρέπουμε σε κάρτα που μπορείς να ρωτάς.",
  },
  tiktok: {
    title: "Πρόσθεσε βίντεο TikTok",
    placeholder: "https://www.tiktok.com/@user/video/…",
    desc: "Κατεβάζουμε το βίντεο και το μεταγράφουμε (Whisper). Best-effort — μπορεί να αποτύχει αν το TikTok μπλοκάρει το αίτημα.",
  },
  instagram: {
    title: "Πρόσθεσε Instagram post/reel",
    placeholder: "https://www.instagram.com/reel/…",
    desc: "Best-effort: παίρνουμε λεζάντα, και αν είναι δημόσιο, το βίντεο για μεταγραφή. Το Instagram συχνά απαιτεί σύνδεση, οπότε αυτό αποτυγχάνει πιο συχνά από τα άλλα.",
  },
  website: {
    title: "Πρόσθεσε ιστοσελίδα",
    placeholder: "https://example.com/article",
    desc: "Εξάγουμε το κύριο κείμενο του άρθρου (χωρίς μενού/διαφημίσεις) και το ευρετηριάζουμε.",
  },
} as const;

function SidebarBtn({
  children,
  label,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      title={label}
      onClick={onClick}
      disabled={disabled}
      className="w-10 h-10 flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted-foreground"
    >
      {children}
    </button>
  );
}

function IconBtn({
  children,
  label,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      title={label}
      onClick={onClick}
      disabled={disabled}
      className="w-7 h-7 flex items-center justify-center rounded hover:bg-accent hover:text-foreground disabled:opacity-40 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}

function TikTokGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor">
      <path d="M16.5 3c.3 1.7 1.3 3.1 2.8 3.8v2.3c-1.1 0-2.1-.3-3-.9v6.2a5.6 5.6 0 1 1-5.6-5.6c.2 0 .4 0 .6.1v2.4a3.2 3.2 0 1 0 2.6 3.1V3h2.6z" />
    </svg>
  );
}

function CardView({
  card,
  selected,
  onSelect,
  onMouseDown,
  onDelete,
  onEdit,
}: {
  card: Card;
  selected: boolean;
  onSelect: () => void;
  onMouseDown: (e: React.MouseEvent) => void;
  onDelete: () => void;
  onEdit: (patch: { title?: string; content?: string }) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(card.title);
  const [content, setContent] = useState(card.content ?? "");
  useEffect(() => {
    setTitle(card.title);
    setContent(card.content ?? "");
  }, [card.id, card.title, card.content]);

  const canEdit = card.kind === "note" || card.kind === "generated";
  const Icon = CARD_ICON[card.kind];

  return (
    <div
      className={`absolute rounded-xl border bg-card overflow-hidden shadow-card ${
        selected ? "ring-2 ring-primary border-transparent" : "border-border"
      }`}
      style={{ left: card.x, top: card.y, width: card.w, height: card.h }}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
    >
      <div
        className="h-9 px-3 flex items-center justify-between cursor-move text-xs border-b border-border/60"
        style={{ background: CARD_TINT[card.kind] }}
        onMouseDown={onMouseDown}
      >
        <div className="flex items-center gap-2 min-w-0 text-foreground/80">
          <Icon className="w-3.5 h-3.5 flex-shrink-0" />
          {editing ? (
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => onEdit({ title })}
              className="bg-transparent outline-none flex-1 min-w-0 font-medium"
            />
          ) : (
            <span className="truncate font-medium">{card.title}</span>
          )}
          <span className="text-foreground/50">· {CARD_LABEL[card.kind]}</span>
        </div>
        <div className="flex items-center gap-1 text-foreground/60">
          {canEdit && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                if (editing) onEdit({ title, content });
                setEditing(!editing);
              }}
              className="hover:text-foreground p-0.5"
            >
              {editing ? <Check className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
            </button>
          )}
          <button
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            className="hover:text-destructive p-0.5"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      <div className="p-3 h-[calc(100%-2.25rem)] overflow-auto text-sm">
        {canEdit && editing ? (
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            onBlur={() => onEdit({ content })}
            className="w-full h-full bg-transparent outline-none resize-none"
            placeholder={card.kind === "note" ? "Γράψε σημειώσεις…" : ""}
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
          />
        ) : (
          <pre className="whitespace-pre-wrap font-sans text-foreground/85">
            {card.content ?? (card.kind === "note" ? "(κενή σημείωση)" : "")}
          </pre>
        )}
      </div>
    </div>
  );
}

function ChatCard({
  x,
  y,
  w,
  h,
  onMouseDown,
  onClose,
  selectedCardIds,
  cards,
  hasOpenAI,
  hasAnthropic,
  onAsk,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  onMouseDown: (e: React.MouseEvent) => void;
  onClose: () => void;
  selectedCardIds: string[];
  cards: Card[];
  hasOpenAI: boolean;
  hasAnthropic: boolean;
  onAsk: (args: {
    conversationId: string | null;
    provider: "openai" | "anthropic";
    model: string;
    cardIds: string[];
    question: string;
    history: { role: "user" | "assistant"; content: string }[];
    saveAsCard: boolean;
  }) => Promise<any>;
}) {
  const availableModels = MODELS.filter(
    (m) => (m.provider === "openai" && hasOpenAI) || (m.provider === "anthropic" && hasAnthropic),
  );
  const [modelId, setModelId] = useState(availableModels[0]?.id ?? "gpt-4o-mini");
  useEffect(() => {
    if (!availableModels.find((m) => m.id === modelId) && availableModels[0]) {
      setModelId(availableModels[0].id);
    }
  }, [availableModels, modelId]);

  const model = MODELS.find((m) => m.id === modelId);
  const [messages, setMessages] = useState<{ role: "user" | "assistant"; content: string }[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [saveAsCard, setSaveAsCard] = useState(false);
  const [loading, setLoading] = useState(false);
  const [lastCost, setLastCost] = useState<{ cost: number; tokens: number } | null>(null);

  const selectedCards = cards.filter((c) => selectedCardIds.includes(c.id));

  const send = async () => {
    if (!input.trim() || !model) return;
    const q = input.trim();
    setInput("");
    setMessages((m) => [...m, { role: "user", content: q }]);
    setLoading(true);
    try {
      const r = await onAsk({
        conversationId,
        provider: model.provider,
        model: model.id,
        cardIds: selectedCardIds,
        question: q,
        history: messages,
        saveAsCard,
      });
      setConversationId(r.conversationId);
      setMessages((m) => [...m, { role: "assistant", content: r.answer }]);
      setLastCost({
        cost: r.costUsd,
        tokens: r.promptTokens + r.completionTokens + r.embeddingTokens,
      });
    } catch (e: any) {
      toast.error(e?.message ?? "Σφάλμα chat");
      setMessages((m) => m.slice(0, -1));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="absolute rounded-xl border border-border bg-card overflow-hidden flex flex-col"
      style={{
        left: x,
        top: y,
        width: w,
        height: h,
        boxShadow: "var(--shadow-float)",
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="h-9 px-3 flex items-center justify-between cursor-move text-xs border-b border-border/60"
        style={{ background: "var(--color-card-chat)" }}
        onMouseDown={onMouseDown}
      >
        <div className="flex items-center gap-2 font-medium text-foreground/80">
          <Sparkles className="w-3.5 h-3.5" />
          Chat
        </div>
        <button onClick={onClose} className="text-foreground/60 hover:text-foreground p-0.5">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="px-3 py-2 border-b border-border text-xs text-muted-foreground">
        {selectedCards.length === 0
          ? "Δεν έχεις επιλέξει κάρτες. Θα απαντήσει από γενική γνώση."
          : `Πηγές: ${selectedCards.map((c) => c.title).join(", ")}`}
      </div>

      <div className="flex-1 min-h-0 overflow-auto p-3 space-y-3 text-sm">
        {messages.length === 0 && (
          <div className="text-muted-foreground text-xs">
            Επίλεξε κάρτες από τον καμβά (θα εμφανιστούν γραμμές σύνδεσης) και ρώτησε.
          </div>
        )}
        {messages.map((m, i) => (
          <div
            key={i}
            className={`rounded-lg p-3 ${
              m.role === "user" ? "bg-accent" : "bg-muted border border-border"
            }`}
          >
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
              {m.role === "user" ? "Εσύ" : "AI"}
            </div>
            <div className="whitespace-pre-wrap">{m.content}</div>
          </div>
        ))}
        {loading && <div className="text-muted-foreground text-xs">Σκέφτεται…</div>}
      </div>

      <div className="p-2 border-t border-border">
        {lastCost && (
          <div className="text-[10px] text-muted-foreground mb-1.5 px-1">
            Τελευταία: {lastCost.tokens.toLocaleString()} tokens · ${lastCost.cost.toFixed(5)}
          </div>
        )}
        <div className="flex items-center gap-2 mb-2 px-1">
          <select
            value={modelId}
            onChange={(e) => setModelId(e.target.value)}
            className="text-xs bg-input border border-border rounded px-2 py-1 flex-1"
            disabled={availableModels.length === 0}
          >
            {availableModels.length === 0 ? (
              <option>Πρόσθεσε API key</option>
            ) : (
              availableModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.provider} · {m.label}
                </option>
              ))
            )}
          </select>
          <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <input
              type="checkbox"
              checked={saveAsCard}
              onChange={(e) => setSaveAsCard(e.target.checked)}
            />
            ως κάρτα
          </label>
        </div>
        <div className="flex gap-2 items-end">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            placeholder="Ρώτησε ό,τι θες…"
            rows={2}
            className="flex-1 bg-input border border-border rounded-md px-2 py-1.5 text-sm resize-none outline-none focus:ring-2 focus:ring-primary/30"
          />
          <button
            onClick={send}
            disabled={loading || !input.trim() || !model}
            className="h-9 w-9 flex items-center justify-center rounded-md bg-primary text-primary-foreground disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
