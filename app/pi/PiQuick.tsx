import { PLUGIN_ID } from "../../shared/plugin-id.js";
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useSdk } from "@get-bb/plugin-sdk/app";
import { watchDoubleTap } from "./quick-double-tap.js";
import { currentPlatform, effectiveQuickShortcut, matchesShortcut, type KeybindingOverride, type QuickShortcut } from "./quick-shortcut.js";
import { cn } from "../../vendor/lib/utils.js";
import { QUICK_LAUNCH_GATE_ID, QuickSurface, quickLaunchToken, quickNativeBridge } from "./QuickSurface.js";
import { QUICK_WINDOW_INSET } from "./quick-native-fit.js";

/** Default binding of the "Quick Pi" command: ⌥⌘P on macOS, Ctrl+Alt+P elsewhere. Users can rebind it. */
export const PI_QUICK_SHORTCUT = { key: "p", mod: true, alt: true } as const;
export const PI_QUICK_SHORTCUT_LABEL = "⌥⌘P";
export const PI_QUICK_ARIA_SHORTCUT = "Meta+Alt+P";

/* --------------------------------------------------------- open/close bus */

let quickOpen = false;
let returnFocus: HTMLElement | null = null;
const quickListeners = new Set<() => void>();
function setQuickOpen(open: boolean) {
  quickOpen = open;
  for (const listener of quickListeners) listener();
}

/** Open Quick Pi from anywhere in BB, remembering where focus was. */
export function openQuickPi() {
  if (quickOpen) {
    document.querySelector<HTMLTextAreaElement>("[data-pi-quick-dialog] textarea")?.focus();
    return;
  }
  const active = document.activeElement;
  returnFocus = active instanceof HTMLElement && active !== document.body ? active : null;
  setQuickOpen(true);
}

/**
 * The Quick Pi shortcut: the first press opens it, the next press closes it
 * and returns focus to where it was, wherever focus is inside Quick Pi (its
 * question field or the model menu). Explicit "open" buttons use openQuickPi.
 */
export function toggleQuickPi() {
  if (quickOpen) closeQuickPi({ restoreFocus: true });
  else openQuickPi();
}

function closeQuickPi({ restoreFocus }: { restoreFocus: boolean }) {
  const target = returnFocus;
  returnFocus = null;
  setQuickOpen(false);
  if (restoreFocus && target?.isConnected) requestAnimationFrame(() => target.focus({ preventScroll: true }));
}

function useQuickOpen() {
  return useSyncExternalStore(
    (listener) => {
      quickListeners.add(listener);
      return () => quickListeners.delete(listener);
    },
    () => quickOpen,
    () => false,
  );
}

function preventFileOpen(event: React.DragEvent) {
  // Files dropped on the backdrop must not make the browser open them.
  if (Array.from(event.dataTransfer?.types ?? []).includes("Files")) event.preventDefault();
}

/* --------------------------------------------------------------- overlay */

/** Last known Quick Pi binding; refreshed from BB's keyboard settings on each opening. */
let quickShortcut: QuickShortcut | null = PI_QUICK_SHORTCUT;

function QuickDialog() {
  const dialog = useRef<HTMLDivElement>(null);
  const sdk = useSdk();
  const close = () => closeQuickPi({ restoreFocus: true });

  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => sdk.system.config()).then((config) => {
      if (live) quickShortcut = effectiveQuickShortcut(config.keybindingOverrides as KeybindingOverride[], currentPlatform(), PI_QUICK_SHORTCUT);
    }).catch(() => { /* Keep the last known binding. */ });
    return () => { live = false; };
  }, [sdk]);

  useEffect(() => {
    const platform = currentPlatform();
    function onKeyDown(event: KeyboardEvent) {
      if (event.isComposing) return;
      // BB does not run plugin commands while a modal is open, so the open
      // overlay answers its own shortcut, and consumes it so BB cannot act on it too.
      if (quickShortcut && matchesShortcut(event, quickShortcut, platform)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat) close();
        return;
      }
      // Escape closes before BB's own navigation shortcuts see it, but only from
      // inside Quick Pi: the model menu is portaled outside and closes itself first.
      if (event.key !== "Escape") return;
      if (!(event.target instanceof Node) || !dialog.current?.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  function trapTab(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab" || !dialog.current) return;
    const focusable = Array.from(dialog.current.querySelectorAll<HTMLElement>(
      "button:not([disabled]), textarea, input:not([type=hidden]):not([hidden]), [tabindex]:not([tabindex='-1'])",
    )).filter((element) => element.offsetParent !== null || element === document.activeElement);
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div
      className="fixed inset-0 z-40 flex items-start justify-center bg-black/20 px-3 pt-[14vh] pb-6"
      onDragOver={preventFileOpen}
      onDrop={preventFileOpen}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        ref={dialog}
        role="dialog"
        data-pi-quick-dialog=""
        aria-modal="true"
        aria-label="Быстрый Pi"
        onKeyDown={trapTab}
        className="flex max-h-[min(44rem,76vh)] w-full max-w-[40rem] min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-2xl"
      >
        <QuickSurface
          host="overlay"
          className="max-h-full"
          canHandOff
          onClose={close}
          onHandedOff={() => closeQuickPi({ restoreFocus: false })}
        />
      </div>
    </div>
  );
}

/** App-wide overlay: Quick Pi on top of whatever BB is showing. */
export function PiQuickOverlay() {
  const open = useQuickOpen();
  // "PP" opens Quick Pi while focus is somewhere a bare P is not typing; lives with this overlay slot.
  useEffect(() => watchDoubleTap(window, () => {
    if (!quickOpen) openQuickPi();
  }), []);
  if (!open || typeof document === "undefined") return null;
  // Plugin CSS is scoped under [data-bb-plugin]; a portal to <body> must carry that scope.
  return createPortal(<div data-bb-plugin={PLUGIN_ID} className="contents"><QuickDialog /></div>, document.body);
}

/* ------------------------------------------------------------ standalone */

/**
 * The macOS window's page. BB's pane clips and stacks `position: fixed`, so the
 * cover is portaled to <body> (inside the plugin CSS scope). BB's shell present
 * at mount becomes inert; menus portaled later (the model picker) stay usable.
 *
 * Inside the launcher (its bridge exists) the window is transparent, so the
 * page is too: BB's shell is hidden and only the card, like BB's overlay card,
 * and an open model menu are drawn. Everything is restored on unmount, so a
 * saved chat opened from here renders as a normal page.
 */
function StandaloneQuick() {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const bridge = quickNativeBridge();
  const transparent = bridge !== null;
  useEffect(() => {
    const container = document.createElement("div");
    container.setAttribute("data-bb-plugin", PLUGIN_ID);
    container.setAttribute("data-pi-quick-standalone", "");
    const shell = Array.from(document.body.children).filter((element): element is HTMLElement =>
      element instanceof HTMLElement && !element.inert);
    const restore: (() => void)[] = [];
    for (const element of shell) {
      element.inert = true;
      if (transparent) {
        const visibility = element.style.visibility;
        element.style.visibility = "hidden";
        restore.push(() => { element.style.visibility = visibility; });
      }
      restore.push(() => { element.inert = false; });
    }
    if (transparent) {
      for (const element of [document.documentElement, document.body]) {
        const background = element.style.background;
        element.style.background = "transparent";
        restore.push(() => { element.style.background = background; });
      }
    }
    document.body.append(container);
    setHost(container);
    return () => {
      for (const undo of restore) undo();
      container.remove();
      // The launcher hides BB's page from document start; a saved chat opened from here must show.
      document.getElementById(QUICK_LAUNCH_GATE_ID)?.remove();
    };
  }, [transparent]);
  useEffect(() => {
    // Tell the launcher this opening's question card is drawn and focused, so it
    // shows the window now and never earlier. Two frames: the card has painted
    // and its size message (sent on the first) has already gone out.
    const launch = quickLaunchToken();
    if (!bridge || !host || !launch) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => bridge.postMessage({ type: "ready", launch }));
    });
    return () => cancelAnimationFrame(frame);
  }, [bridge, host]);
  useEffect(() => {
    if (!bridge) return;
    // The borderless panel never sees cancelOperation while the web view has
    // focus, so the page closes it. Bubble phase on window: an open model menu
    // (Radix) handles its Escape first and marks it handled, so that Escape
    // only closes the menu; the next one closes Quick Pi.
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      bridge!.postMessage({ type: "close" });
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [bridge]);
  if (!host) return null;
  return createPortal(
    <main
      data-pi-quick-window={transparent ? "transparent" : "page"}
      style={{ padding: QUICK_WINDOW_INSET }}
      className={cn("fixed inset-0 z-50 flex min-h-0 min-w-0 flex-col items-center", !transparent && "bg-background")}
      // The window's see-through area still takes clicks; like BB's backdrop, a click there closes Quick Pi.
      onMouseDown={bridge ? (event) => {
        if (event.target === event.currentTarget) bridge.postMessage({ type: "close" });
      } : undefined}
    >
      <div
        data-pi-quick-card=""
        className="relative flex max-h-full w-full max-w-[40rem] min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-xl"
      >
        {transparent && (
          // No title bar: this strip at the card's top moves the window (handled natively).
          <div data-pi-quick-grip="" aria-hidden="true" title="Перетащить окно"
            className="absolute inset-x-0 top-0 z-10 flex h-2.5 cursor-grab justify-center">
            <span className="mt-1 h-1 w-9 rounded-full bg-muted-foreground/25" />
          </div>
        )}
        <QuickSurface
          host="standalone"
          className="max-h-full"
          canHandOff={false}
          onClose={bridge ? () => bridge.postMessage({ type: "close" }) : undefined}
        />
      </div>
    </main>,
    host,
  );
}

/**
 * `pi/quick`: Quick Pi as a BB page. `pi/quick/standalone` is the macOS
 * window's page: the quick surface until the user starts a saved chat.
 */
export function PiQuickPage({ standalone = false }: { standalone?: boolean }) {
  if (standalone) return <StandaloneQuick />;
  return (
    <main className="flex h-full min-h-0 min-w-0 flex-col items-center bg-background px-3 pt-[12vh] pb-4">
      <div className="flex max-h-full w-full max-w-[40rem] min-w-0 flex-col overflow-hidden rounded-2xl border border-border shadow-sm">
        <QuickSurface host="page" className="max-h-full" canHandOff />
      </div>
    </main>
  );
}
