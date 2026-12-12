import { isMicrosoftStore } from "../lib/edition";
import { open } from "@tauri-apps/plugin-dialog";
import { ChevronDown, Pin, EyeOff, FileInput, Link2, Play, Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { openMenu } from "../components/ContextMenu";
import { PrimaryButton, SecondaryButton } from "../components/EmptyState";
import { PlaylistCover } from "../components/PlaylistCover";
import { openPlaylistEditor } from "../components/PlaylistEditor";
import { openLinkImport } from "../components/LinkImportDialog";
import { ViewHeader } from "../components/ViewHeader";
import { playTracks } from "../lib/actions";
import { api } from "../lib/api";
import type { Playlist, SmartMix } from "../lib/types";
import { useLibrary } from "../store/library";
import { usePlayer } from "../store/player";
import { setPinned, usePlaylists } from "../store/playlists";
import { useUi } from "../store/ui";
import { mixPreviewCovers } from "./MixView";
import { playlistItemMenu, playPlaylist } from "./PlaylistView";

export async function importPlaylist() {
  const picked = await open({
    multiple: true,
    title: "Import playlist",
    filters: [
      { name: "Playlists (M3U, PLS, XSPF, WPL)", extensions: ["m3u", "m3u8", "pls", "xspf", "wpl"] },
      { name: "Undertone CSV export", extensions: ["csv"] },
    ],
  });
  if (!picked) return;
  for (const p of Array.isArray(picked) ? picked : [picked]) {
    try {
      const r = await api.importPlaylist(p);
      const notes = [
        r.missing ? `${r.missing} file(s) not found` : "",
        r.skipped ? `${r.skipped} stream(s) or web link(s) left out` : "",
        r.review ? `${r.review} need${r.review === 1 ? "s" : ""} a decision (Export unmatched report)` : "",
      ].filter(Boolean);
      usePlayer
        .getState()
        .pushToast(
          r.missing ? "error" : "info",
          `${r.updated ? "Updated" : "Imported"} "${r.name}": ${r.total} songs${notes.length ? `, ${notes.join(", ")}` : ""}.`,
        );
      useUi.getState().setView({ kind: "playlist", id: r.id });
    } catch (e) {
      usePlayer.getState().pushToast("error", String(e));
    }
  }
}

function PlaylistCard({ p }: { p: Playlist }) {
  const setView = useUi((s) => s.setView);
  return (
    <div
      data-motion-hover
      onClick={() => setView({ kind: "playlist", id: p.id })}
      onContextMenu={(e) => openMenu(e, playlistItemMenu(p))}
      className="group min-w-0 cursor-pointer rounded-lg p-2.5 transition-colors duration-200 hover:bg-hover"
    >
      <div className="relative aspect-square w-full">
        <PlaylistCover playlist={p} motion="tile" className="h-full w-full shadow-[0_8px_24px_-8px_rgba(0,0,0,0.5)]" iconSize={48} />
        <button
          aria-label={`Play ${p.name}`}
          onClick={(e) => {
            e.stopPropagation();
            playPlaylist(p.id, 0, false);
          }}
          className="absolute bottom-2 right-2 flex h-11 w-11 translate-y-1.5 items-center justify-center rounded-full bg-accent text-on-accent opacity-0 shadow-lg transition-all duration-200 hover:scale-105 group-hover:translate-y-0 group-hover:opacity-100 focus-visible:opacity-100"
        >
          <Play size={18} fill="currentColor" strokeWidth={0} className="translate-x-px" />
        </button>
      </div>
      <div className="mt-2.5 flex items-center gap-1.5 text-[13.5px] font-medium">
        <span className="min-w-0 truncate">{p.name}</span>
        <button
          title={p.pinned ? "Unpin playlist" : "Pin to top"}
          aria-label={`Pin ${p.name} to top`}
          aria-pressed={p.pinned}
          onClick={(e) => {
            e.stopPropagation();
            setPinned(p, !p.pinned);
          }}
          className={`ml-auto shrink-0 rounded-full p-1.5 hover:bg-hover hover:text-accent ${p.pinned ? "text-accent" : "text-muted"}`}
        >
          <Pin size={15} fill={p.pinned ? "currentColor" : "none"} />
        </button>
        {p.hidden && (
          <span title="Hidden from the sidebar" className="shrink-0 text-faint">
            <EyeOff size={13} aria-label="Hidden from the sidebar" />
          </span>
        )}
      </div>
      <div className="truncate text-[12.5px] text-muted">
        {p.description || `${p.trackCount} song${p.trackCount === 1 ? "" : "s"}`}
      </div>
    </div>
  );
}

const MIN_MIX_TRACKS = 5;

function MixCard({ mix }: { mix: SmartMix }) {
  const setView = useUi((s) => s.setView);
  const cover = useMemo(() => ({ coverId: null, previewCovers: mixPreviewCovers(mix.tracks) }), [mix.tracks]);
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg p-2 hover:bg-hover">
      <button onClick={() => setView({ kind: "mix", id: mix.id })} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <PlaylistCover playlist={cover} className="size-12 shrink-0" iconSize={20} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{mix.title}</span>
          <span className="text-xs text-muted">{mix.tracks.length} songs</span>
        </span>
      </button>
      <button aria-label={`Play ${mix.title}`} onClick={() => playTracks(mix.tracks, 0)}
        className="rounded-full p-2.5 text-muted hover:bg-hover hover:text-fg">
        <Play size={15} fill="currentColor" />
      </button>
    </div>
  );
}

export function PlaylistsView() {
  const playlists = usePlaylists((s) => s.playlists);
  const pinned = playlists.filter((p) => p.pinned);
  const others = playlists.filter((p) => !p.pinned);
  const hasOthers = pinned.length > 0 && others.length > 0;
  const [expanded, setExpanded] = useState(true);
  const libVersion = useLibrary((s) => s.byId);
  const [mixes, setMixes] = useState<SmartMix[]>([]);

  useEffect(() => {
    let alive = true;
    api
      .smartMixes()
      .then((all) => alive && setMixes(all.filter((m) => m.tracks.length >= MIN_MIX_TRACKS)))
      .catch(() => alive && setMixes([]));
    return () => {
      alive = false;
    };
  }, [libVersion]);

  return (
    <div className="h-full overflow-y-auto">
      <ViewHeader
        title="Playlists"
        subtitle={`${playlists.length} playlist${playlists.length === 1 ? "" : "s"}`}
        actions={
          <>
            <PrimaryButton onClick={() => openPlaylistEditor(null)}><Plus size={16} /> Create playlist</PrimaryButton>
            {!isMicrosoftStore && (
              <SecondaryButton onClick={openLinkImport} title="Spotify, YouTube or Apple Music link">
                <Link2 size={15} /> Import from link
              </SecondaryButton>
            )}
            <SecondaryButton onClick={importPlaylist} title="M3U, PLS, XSPF, WPL or CSV file">
              <FileInput size={15} /> Import file
            </SecondaryButton>
          </>
        }
      />
      <section className="pb-6">
        <h2 className="px-8 pb-2 font-display text-[17px] font-semibold">{pinned.length ? "Pinned playlists" : "Your playlists"}</h2>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(184px,1fr))] gap-1 px-6">
          {(pinned.length ? pinned : playlists).map((p) => <PlaylistCard key={p.id} p={p} />)}
        </div>
        {!playlists.length && <p className="px-8 text-sm text-muted">Create or import a playlist to get started.</p>}
      </section>
      {(!!mixes.length || hasOthers) && (
        <section className="mx-8 border-t border-line pb-8">
          <button onClick={() => setExpanded(!expanded)} aria-expanded={expanded}
            className="flex w-full items-center gap-2 py-4 text-sm font-semibold text-muted hover:text-fg">
            {hasOthers ? "Other playlists" : "Made for you"}
            <ChevronDown size={16} className={expanded ? "" : "-rotate-90"} />
          </button>
          {expanded && (
            <>
              {hasOthers && (
                <div className="-mx-2 grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-1">
                  {others.map((p) => <PlaylistCard key={p.id} p={p} />)}
                </div>
              )}
              {!!mixes.length && (
                <>
                  {hasOthers && <h3 className="mb-2 mt-5 text-sm font-semibold text-muted">Made for you</h3>}
                  <div className="-mx-2 grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-2">
                    {mixes.map((mix) => <MixCard key={mix.id} mix={mix} />)}
                  </div>
                </>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
