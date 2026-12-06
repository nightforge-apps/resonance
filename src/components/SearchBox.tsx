import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { forwardRef, useEffect, useState } from "react";
import { useUi } from "../store/ui";

/** Back/forward navigation + library search (debounced, live). */
export const NavSearch = forwardRef<HTMLInputElement>(function NavSearch(_, ref) {
  const view = useUi((s) => s.view);
  const setView = useUi((s) => s.setView);
  const canBack = useUi((s) => s.back.length > 0);
  const canFwd = useUi((s) => s.forward.length > 0);
  const [q, setQ] = useState(view.kind === "search" ? view.q : "");

  useEffect(() => {
    if (view.kind !== "search") setQ("");
  }, [view.kind]);

  useEffect(() => {
    const h = setTimeout(() => {
      const cur = useUi.getState().view;
      if (q.trim()) {
        // Replace while typing so history doesn't fill with partial queries.
        setView({ kind: "search", q }, cur.kind === "search");
      } else if (cur.kind === "search") {
        useUi.getState().goBack();
      }
    }, 140);
    return () => clearTimeout(h);
  }, [q]);

  return (
    <div className="flex w-full min-w-0 max-w-[440px] items-center gap-1">
      <button
        aria-label="Back"
        title="Back (Alt+←)"
        disabled={!canBack}
        onClick={() => useUi.getState().goBack()}
        className="rounded-md p-1 text-muted hover:bg-hover hover:text-fg disabled:opacity-30"
      >
        <ChevronLeft size={17} />
      </button>
      <button
        aria-label="Forward"
        title="Forward (Alt+→)"
        disabled={!canFwd}
        onClick={() => useUi.getState().goForward()}
        className="rounded-md p-1 text-muted hover:bg-hover hover:text-fg disabled:opacity-30"
      >
        <ChevronRight size={17} />
      </button>
      <div className="relative ml-1 min-w-0 flex-1 sm:ml-2">
        <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
        <input
          ref={ref}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setQ("");
              (e.target as HTMLInputElement).blur();
            }
          }}
          aria-label="Search library"
          title="Search library (Ctrl+F)"
          placeholder="Search"
          spellCheck={false}
          className="h-7 w-full rounded-md bg-panel pl-8 pr-6 text-[12.5px] text-fg outline-none ring-1 ring-line placeholder:text-faint focus:ring-accent sm:pr-14"
        />
        {q ? (
          <button
            aria-label="Clear search"
            onClick={() => setQ("")}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-faint hover:text-fg"
          >
            <X size={13} />
          </button>
        ) : (
          <button
            type="button"
            aria-label="Open command palette (Ctrl+K)"
            title="Command palette (Ctrl+K)"
            onClick={() => useUi.getState().setCommandPaletteOpen(true)}
            className="absolute right-1.5 top-1/2 hidden -translate-y-1/2 rounded bg-bg px-1.5 py-0.5 text-[10.5px] font-medium text-faint ring-1 ring-line transition-colors hover:bg-hover hover:text-fg sm:block"
          >
            Ctrl K
          </button>
        )}
      </div>
    </div>
  );
});
