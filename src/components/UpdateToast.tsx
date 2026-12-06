import { Download, Loader2, X } from "lucide-react";
import { isMobile } from "../lib/platform";
import { useAndroidUpdater } from "../store/androidUpdater";
import { useUpdater } from "../store/updater";

export function UpdateToast() {
  return isMobile ? <AndroidUpdateToast /> : <DesktopUpdateToast />;
}

function DesktopUpdateToast() {
  const { phase, update, progress, error, dismissed, install, dismiss } = useUpdater();
  if (!update || dismissed) return null;
  const busy = phase === "checking" || phase === "downloading" || phase === "installing";
  const message = {
    checking: "Checking for updates…",
    downloading: progress === null ? "Downloading…" : `Downloading ${Math.round(progress * 100)}%`,
    installing: "Installing… Undertone will restart.",
    error,
    idle: null,
    available: null,
    none: null,
  }[phase];

  return <UpdateNotice version={update.version} message={message} busy={busy} updateLabel="Update and restart" install={install} dismiss={dismiss} />;
}

function AndroidUpdateToast() {
  const { phase, update, error, dismissed, install, dismiss } = useAndroidUpdater();
  if (!update || dismissed) return null;
  const busy = phase === "checking" || phase === "downloading";
  const message = {
    checking: "Checking for updates…",
    downloading: "Preparing the update…",
    permission: "Allow installs from Undertone, then tap Update again.",
    installer: "Confirm the update in Android’s installer.",
    error,
    idle: null,
    available: null,
    none: null,
  }[phase];

  return <UpdateNotice version={update.version} message={message} busy={busy} updateLabel="Install update" install={install} dismiss={dismiss} />;
}

function UpdateNotice({ version, message, busy, updateLabel, install, dismiss }: {
  version: string;
  message: string | null;
  busy: boolean;
  updateLabel: string;
  install: () => void;
  dismiss: () => void;
}) {
  return (
    <div className="pointer-events-auto fixed right-3 top-12 flex max-h-[calc(100dvh-56px)] w-[min(350px,calc(100%-24px))] items-start gap-2 overflow-y-auto rounded-xl bg-panel p-2.5 text-[12.5px] shadow-2xl ring-1 ring-accent/50 animate-in mobile:top-[calc(env(safe-area-inset-top)+3.5rem)]">
      <Download size={16} aria-hidden="true" className="mt-2 shrink-0 text-accent" />
      <div className="min-w-0 flex-1 self-center leading-snug">
        <div className="font-semibold">Undertone {version} is available</div>
        {message && <div className="mt-0.5 text-muted [overflow-wrap:anywhere]">{message}</div>}
      </div>
      <button
        type="button"
        aria-label={updateLabel}
        title={updateLabel}
        disabled={busy}
        onClick={install}
        className="flex h-8 shrink-0 items-center rounded-full bg-accent px-3 font-semibold text-on-accent hover:brightness-110 disabled:opacity-60 mobile:h-10"
      >
        {busy ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : "Update"}
      </button>
      <button
        type="button"
        aria-label="Dismiss update notice"
        title="Later"
        onClick={dismiss}
        className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-fg mobile:size-10"
      >
        <X size={16} />
      </button>
    </div>
  );
}
