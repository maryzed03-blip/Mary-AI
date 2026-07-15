import { createFileRoute, Outlet, redirect, Link, useNavigate } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) throw redirect({ to: "/auth" });
    return { user: data.user };
  },
  component: AuthLayout,
});

function AuthLayout() {
  const navigate = useNavigate();
  const signOut = async () => {
    await supabase.auth.signOut();
    navigate({ to: "/auth" });
  };
  return (
    <div className="min-h-screen flex flex-col">
      <header className="flex items-center justify-between px-4 h-12 border-b border-border bg-surface">
        <div className="flex items-center gap-6">
          <Link to="/boards" className="font-semibold text-sm">
            Canvas AI
          </Link>
          <nav className="flex items-center gap-4 text-sm text-muted-foreground">
            <Link to="/boards" className="hover:text-foreground [&.active]:text-foreground">
              Boards
            </Link>
            <Link to="/settings" className="hover:text-foreground [&.active]:text-foreground">
              Settings
            </Link>
          </nav>
        </div>
        <button
          onClick={signOut}
          className="text-sm text-muted-foreground hover:text-foreground"
        >
          Έξοδος
        </button>
      </header>
      <main className="flex-1 min-h-0">
        <Outlet />
      </main>
    </div>
  );
}
