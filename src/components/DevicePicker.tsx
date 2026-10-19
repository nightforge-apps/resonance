import { Check, ChevronDown, Headphones, Pencil, Plus, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import type { Headphone, Settings } from "../lib/types";
import { usePlayer } from "../store/player";
import { SEP, useMenu, type MenuItem } from "./ContextMenu";
import { confirmDialog, promptText } from "./Dialog";

const NONE: Headphone[] = [];
const toastErr = (e: unknown) => usePlayer.getState().pushToast("error", String(e));
const apply = (p: Promise<Settings>) => p.then((s) => usePlayer.getState().setSettings(s)).catch(toastErr);

async function addDevice() {
  const name = await promptText("Save as device", "", "Save", "Saves the current EQ and output device under this name.");
  if (name) await apply(api.saveHeadphone(name));
}

async function renameDevice(from: string) {
  const to = await promptText("Rename device", from, "Rename");
  if (to && to !== from) await apply(api.renameHeadphone(from, to));
}

async function deleteDevice(name: string) {
  if (!(await confirmDialog(`Delete device "${name}"?`, "The current EQ and output stay as they are."))) return;
  await apply(api.deleteHeadphone(name));
}

/**
 * Dropdown for the listening device in use (e.g. IEMs at home, headphones at work). Choosing one
 * applies its EQ and output device; while one is chosen, EQ and output changes are saved into it.
 */
export function DevicePicker({ compact = false }: { compact?: boolean }) {
  const headphones = usePlayer((s) => s.settings?.headphones ?? NONE);
  const active = usePlayer((s) => s.settings?.activeHeadphone ?? null);

  const open = (e: React.MouseEvent<HTMLButtonElement>) => {
    const items: MenuItem[] = headphones.map((h) => ({
      label: h.name,
      icon: h.name === active ? <Check size={14} className="text-accent" /> : <Headphones size={14} />,
      onClick: () => h.name !== active && apply(api.selectHeadphone(h.name)),
    }));
    if (active) items.push({ label: "No device", icon: <span />, onClick: () => apply(api.selectHeadphone(null)) });
    if (items.length) items.push(SEP);
    items.push({ label: active ? "Save as new device…" : "Save current EQ as device…", icon: <Plus size={14} />, onClick: addDevice });
    if (active) {
      items.push(
        { label: `Rename "${active}"…`, icon: <Pencil size={14} />, onClick: () => renameDevice(active) },
        { label: `Delete "${active}"`, icon: <Trash2 size={14} />, danger: true, onClick: () => deleteDevice(active) },
      );
    }
    const r = e.currentTarget.getBoundingClientRect();
    // Open above the button in the player bar, below it elsewhere. The menu keeps itself on screen.
    const height = items.reduce((h, it) => h + (it.separator ? 9 : 32), 12);
    useMenu.getState().show(r.left, compact ? r.top - height - 4 : r.bottom + 4, items);
  };

  if (compact && !active) {
    return (
      <button
        onClick={open}
        aria-label="Listening device"
        title="Choose a listening device"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-fg"
      >
        <Headphones size={17} />
      </button>
    );
  }

  return (
    <button
      onClick={open}
      title={active ? `Device: ${active}. EQ changes are saved to it.` : "Choose a listening device"}
      className={`flex min-w-0 items-center gap-1.5 rounded-full text-muted ring-1 ring-line transition-colors hover:bg-hover hover:text-fg ${
        compact ? "h-8 max-w-[140px] shrink-0 px-2.5 text-[12px]" : "h-9 max-w-[260px] bg-panel px-3.5 text-[13px]"
      }`}
    >
      <Headphones size={compact ? 14 : 15} className={`shrink-0 ${active ? "text-accent" : ""}`} />
      <span className={`truncate ${active ? "text-fg" : ""}`}>{active ?? "No device"}</span>
      <ChevronDown size={13} className="shrink-0 opacity-70" />
    </button>
  );
}
