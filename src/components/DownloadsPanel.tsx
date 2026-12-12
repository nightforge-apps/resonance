import { useState } from "react";
import { Download, Loader2, Square, Trash2, X } from "lucide-react";
import { confirmDialog } from "./Dialog";
import { api } from "../lib/api";
import { usePlayer } from "../store/player";
import { usePlaylists } from "../store/playlists";
import { useSoulseek } from "../store/soulseek";
import { useUi } from "../store/ui";
import { JobStatus, mb } from "../views/SoulseekMissing";

const toastErr = (e: unknown) => usePlayer.getState().pushToast("error", String(e));

/** Active work: downloads not finished, plus songs waiting or being searched for. */
export function useDownloadsBadge(): number {
  const active = useSoulseek((s) => s.jobs.filter((j) => j.state === "queued" || j.state === "downloading").length);
  const searching = useSoulseek((s) => Object.values(s.finds).filter((f) => f.state === "searching" || f.state === "waiting").length);
  return active + searching;
}

/** Slide-over with Soulseek searches in progress and the download queue. */
export function DownloadsPanel() {
  const open = useUi((s) => s.downloadsOpen);
  const toggle = useUi((s) => s.toggleDownloads);
  const jobs = useSoulseek((s) => s.jobs);
  const finds = useSoulseek((s) => s.finds);
  const runs = useSoulseek((s) => s.findRuns);
  const playlists = usePlaylists((s) => s.playlists);
  const [showAll, setShowAll] = useState(false);
  if (!open) return null;

  const searching = Object.values(finds).filter((f) => f.state === "searching" || f.state === "waiting");
  const activeRuns = Object.entries(runs).filter(([, r]) => r.running);
  const ordered = [...jobs].sort((a, b) => b.id - a.id);
  const downloading = ordered.filter((j) => j.state === "downloading");
  const queued = ordered.filter((j) => j.state === "queued");
  const failed = ordered.filter((j) => j.state === "failed");
  const history = ordered.filter((j) => j.state === "done" || j.state === "cancelled");
  const finished = history.length + failed.length;
  const groups = [
    { label: "Downloading", items: downloading },
    { label: "Needs attention", items: failed },
    { label: "Queued", items: queued },
    { label: "History", items: history },
  ];
  const totalSpeed = downloading.reduce((s, j) => s + j.speed, 0);

  return (
    <aside
      className="absolute bottom-0 right-0 top-0 z-30 flex w-[420px] max-w-full flex-col border-l border-line bg-elev/95 shadow-2xl backdrop-blur-xl animate-in"
      aria-label="Downloads"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line p-4">
        <div>
          <h2 className="font-display text-xl font-semibold">Downloads</h2>
          <div className="mt-1 text-xs text-muted">
            {downloading.length} active · {queued.length} queued
            {totalSpeed > 0 && ` · ${mb(totalSpeed)}/s`}
            {searching.length > 0 && ` · searching ${searching.length} song${searching.length === 1 ? "" : "s"}`}
          </div>
        </div>
        <div className="flex items-center gap-1">
          {finished > 0 && (
            <button
              onClick={async () => {
                if (!failed.length || await confirmDialog("Clear history and failed downloads?", "You’ll lose the retry buttons. Saved files stay on disk.", "Clear history")) {
                  api.slskClearFinished().catch(toastErr);
                }
              }}
              title="Remove finished, failed and cancelled downloads from the list"
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] text-muted ring-1 ring-line hover:bg-hover hover:text-fg"
            >
              <Trash2 size={12} /> Clear history
            </button>
          )}
          <button aria-label="Close downloads" onClick={toggle} className="ml-1 rounded-md p-1.5 text-muted hover:bg-hover hover:text-fg">
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {(activeRuns.length > 0 || searching.length > 0) && (
          <div className="mb-3">
            <div className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-faint">Finding songs</div>
            {activeRuns.map(([pid, r]) => {
              const name = playlists.find((p) => p.id === Number(pid))?.name ?? "Playlist";
              return (
                <div key={pid} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[12.5px] hover:bg-hover">
                  <Loader2 size={13} className="shrink-0 animate-spin text-accent" />
                  <button onClick={() => { toggle(); useUi.getState().setView({ kind: "review", id: Number(pid) }); }} className="min-w-0 flex-1 truncate text-left hover:underline">
                    {name}: {Math.min(r.done + 1, r.total)} of {r.total}
                  </button>
                  <button
                    onClick={() => api.stopFind(Number(pid)).catch(toastErr)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] text-muted ring-1 ring-line hover:text-fg"
                  >
                    <Square size={10} /> Stop
                  </button>
                </div>
              );
            })}
            {(showAll ? searching : searching.slice(0, 8)).map((f) => (
              <div key={f.refKey} className="flex items-center gap-2 rounded-lg px-2 py-1 pl-7 text-[12px] text-muted hover:bg-hover">
                <span className="min-w-0 flex-1 truncate">
                  {f.state === "searching" ? "Searching: " : "Waiting: "}
                  <span className="text-fg">{f.title}</span>
                  {f.artists.length > 0 && ` · ${f.artists.join(", ")}`}
                </span>
                <button aria-label={`Cancel search for ${f.title}`} title="Cancel this song's search" onClick={() => api.skipFind(f.refKey).catch(toastErr)} className="rounded p-0.5 text-faint hover:text-fg">
                  <X size={12} />
                </button>
              </div>
            ))}
            {searching.length > 8 && (
              <button className="px-7 py-2 text-xs font-medium text-accent hover:underline" onClick={() => setShowAll(!showAll)}>
                {showAll ? "Show fewer" : `Show all ${searching.length} songs`}
              </button>
            )}
          </div>
        )}

        {!jobs.length && !activeRuns.length && !searching.length && (
          <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
            <Download size={28} className="text-accent" />
            <h3 className="font-semibold">No downloads yet</h3>
            <p className="text-sm text-muted">Search for a song in Sources or use “Get missing songs” in an imported playlist.</p>
            <button className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110"
              onClick={() => { toggle(); useUi.getState().setView({ kind: "sources" }); }}>
              Open Sources
            </button>
          </div>
        )}
        {groups.map(({ label, items }) => items.length > 0 && (
          <section key={label} className="mb-5">
            <h3 className="mb-1 flex items-center gap-2 text-sm font-semibold">
              {label} <span className="tabular text-xs font-normal text-muted">{items.length}</span>
            </h3>
            {items.map((j) => (
              <div key={j.id} className="border-b border-line py-3 last:border-0" title={j.remotePath}>
                <div className="line-clamp-2 text-[13px] font-medium [overflow-wrap:anywhere]">{j.name}</div>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 text-xs text-muted">
                  <span className="truncate">
                    {j.username}
                    {j.state === "downloading" && ` · ${mb(j.bytes)}`}
                    {j.size > 0 && ` ${j.state === "downloading" ? "of" : "·"} ${mb(j.size)}`}
                  </span>
                  <JobStatus job={j} wide />
                </div>
                {j.error && j.state === "failed" && <p className="mt-1 text-xs text-warn [overflow-wrap:anywhere]">{j.error}</p>}
              </div>
            ))}
          </section>
        ))}
      </div>
    </aside>
  );
}
