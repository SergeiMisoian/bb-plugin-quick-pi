import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { experimental_useSidebarThreads, useBbNavigate, useSdk } from "@get-bb/plugin-sdk/app";
import { PI_IMAGE_TYPES, PI_SAVED_PATH } from "../../shared/pi-chat.js";
import { cn } from "../../vendor/lib/utils.js";
import { dropHint, PiAnswer, PiAttachButton, PiIconButton, PiModeSwitch, type PiMode } from "./PiChatParts.js";
import { defaultPiSelection, PiModelPicker, prepareSavedPiInput, spawnSavedPiThread } from "./PiWorkspace.js";
import type { PiTranscriptMessage } from "./pi-reply.js";
import {
  CheckIcon,
  CloseIcon,
  CopyIcon,
  ExpandIcon,
  NewChatIcon,
  PiMark,
  SendIcon,
  StopIcon,
  TemporaryIcon,
} from "./pi-icons.js";
import { offerTemporaryHandoff, TemporaryChatSession, useTemporaryChat, type TemporaryChatState } from "./temporary-chat.js";
import { menuNaturalHeight, quickWindowHeight } from "./quick-native-fit.js";

/**
 * Quick Pi is a question surface, not a small copy of the Pi workspace:
 *
 * - Before the first question it is one ask bar: input first, with the
 *   temporary promise, image input, model and close on a single quiet line.
 * - After it, the surface becomes a reading view of question → answer
 *   exchanges. A new question is brought to the top and its answer streams
 *   below it without the view jumping, so long replies read top-down.
 * - The same component runs in BB's overlay, the `pi/quick` page and the macOS
 *   window, which it asks to fit the content.
 */
export type QuickHost = "overlay" | "page" | "standalone";

export type QuickNativeMessage =
  /** Content height the transparent window needs (card, plus the model menu while open). */
  | { type: "size"; height: number }
  /** Strip at the card's top that moves the window (the window has no title bar). */
  | { type: "grip"; x: number; y: number; width: number; height: number }
  /** Leaving Quick Pi for a saved chat page: the window becomes an ordinary opaque window. */
  | { type: "page" }
  /** This opening's question card is drawn and focused; `launch` echoes the launcher's token. */
  | { type: "ready"; launch: string }
  | { type: "close" };

interface NativeBridge {
  postMessage(message: QuickNativeMessage): void;
}

/** Id of the style the launcher injects at document start to hide BB's page until Quick Pi draws. */
export const QUICK_LAUNCH_GATE_ID = "quick-pi-gate";

/** The launcher's token for this opening, injected at document start; absent in older launchers. */
export function quickLaunchToken(): string | null {
  const token = (window as unknown as { __quickPiLaunch?: unknown }).__quickPiLaunch;
  return typeof token === "string" && /^[\w-]{8,64}$/.test(token) ? token : null;
}

/** The macOS launcher's script handler; absent in BB and in browsers. */
export function quickNativeBridge(): NativeBridge | null {
  const webkit = (window as unknown as { webkit?: { messageHandlers?: { quickPi?: NativeBridge } } }).webkit;
  return webkit?.messageHandlers?.quickPi ?? null;
}

const imageAccept = PI_IMAGE_TYPES.join(",");

function focusInput(input: HTMLTextAreaElement | null) {
  if (!input) return;
  if (typeof window.matchMedia !== "function" || window.matchMedia("(pointer: fine)").matches) input.focus({ preventScroll: true });
}

/** Copy an answer. The fallback node never outlives the attempt, and focus goes back. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch { /* Fall back to a selection copy below. */ }
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const area = document.createElement("textarea");
  try {
    area.value = text;
    area.setAttribute("readonly", "");
    area.setAttribute("aria-hidden", "true");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    return typeof document.execCommand === "function" && document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
    previous?.focus({ preventScroll: true });
  }
}

interface Exchange {
  question: PiTranscriptMessage;
  answer?: PiTranscriptMessage;
}

function toExchanges(messages: readonly PiTranscriptMessage[]) {
  const exchanges: Exchange[] = [];
  for (const message of messages) {
    if (message.role === "user") exchanges.push({ question: message });
    else if (exchanges.length > 0) exchanges[exchanges.length - 1].answer = message;
  }
  return exchanges;
}

/* ----------------------------------------------------------------- thread */

function CopyAnswer({ content }: { content: string }) {
  const [result, setResult] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), 1800);
    return () => clearTimeout(timer);
  }, [result]);
  const copied = result === "copied";
  return (
    <button
      type="button"
      onClick={() => void copyText(content).then((ok) => setResult(ok ? "copied" : "failed"))}
      className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
      <span aria-live="polite">{copied ? "Скопировано" : result === "failed" ? "Не удалось скопировать" : "Копировать"}</span>
    </button>
  );
}

function QuickThread({ state, viewport }: { state: TemporaryChatState; viewport: RefObject<HTMLDivElement | null> }) {
  const exchanges = toExchanges(state.messages);
  const latest = useRef<HTMLLIElement>(null);
  const seen = useRef(0);
  useLayoutEffect(() => {
    // Only when a new question is asked: scroll it into view (as close to the top
    // as the content allows). Streaming never moves the view, so reading up is safe.
    if (exchanges.length > seen.current && latest.current && viewport.current) {
      viewport.current.scrollTop = Math.max(0, latest.current.offsetTop - 12);
    }
    seen.current = exchanges.length;
  }, [exchanges.length]);
  return (
    <div ref={viewport} data-pi-quick-thread="" className="relative min-h-0 flex-auto overflow-y-auto overscroll-contain">
      <ol aria-label="Вопросы и ответы" className="space-y-5 px-4 pt-3 pb-4">
        {exchanges.map((exchange, index) => {
          const last = index === exchanges.length - 1;
          const streaming = last && state.pending && !exchange.answer;
          return (
            <li key={index} ref={last ? latest : undefined} className={cn("min-w-0", index > 0 && "border-t border-border/70 pt-5")}>
              <div className="rounded-lg bg-muted/60 px-3 py-2">
                <span className="sr-only">Вопрос:</span>
                {exchange.question.previews && exchange.question.previews.length > 0 && (
                  <div className="mb-1.5 flex flex-wrap gap-1.5">
                    {exchange.question.previews.map((url, imageIndex) => (
                      <img key={imageIndex} src={url} alt={`Изображение ${imageIndex + 1}`} className="size-14 rounded-md border border-border object-cover" />
                    ))}
                  </div>
                )}
                {exchange.question.content && (
                  <p className="text-sm font-medium leading-snug whitespace-pre-wrap [overflow-wrap:anywhere]">{exchange.question.content}</p>
                )}
              </div>
              <div className="mt-2.5 px-1">
                <span className="sr-only">Ответ Pi:</span>
                {exchange.answer ? (
                  <>
                    <PiAnswer content={exchange.answer.content} />
                    <div className="mt-1.5 -ml-2 flex items-center gap-2">
                      <CopyAnswer content={exchange.answer.content} />
                      {exchange.answer.stopped && <span className="text-xs text-muted-foreground">Ответ остановлен</span>}
                    </div>
                  </>
                ) : streaming && (
                  <div>
                    {/* One short status, not a re-announcement of every streamed chunk. */}
                    {state.partial ? <><p role="status" className="sr-only">Pi отвечает…</p><PiAnswer content={state.partial} /></> : (
                      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                        <span aria-hidden="true" className="flex gap-1">
                          <span className="size-1.5 animate-pulse rounded-full bg-muted-foreground" />
                          <span className="size-1.5 animate-pulse rounded-full bg-muted-foreground [animation-delay:150ms]" />
                          <span className="size-1.5 animate-pulse rounded-full bg-muted-foreground [animation-delay:300ms]" />
                        </span>
                        Pi думает…
                      </p>
                    )}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/* ---------------------------------------------------------------- ask bar */

function AskBar({ session, state, started, input, mode, saving, onModeChange, onSubmit, onClose, onHandOff }: {
  session: TemporaryChatSession;
  state: TemporaryChatState;
  started: boolean;
  input: RefObject<HTMLTextAreaElement | null>;
  mode: PiMode;
  saving: boolean;
  onModeChange(mode: PiMode): void;
  onSubmit(): void;
  onClose?: () => void;
  /** Continue an unsent question in the Pi pane (inside BB only). */
  onHandOff?: () => void;
}) {
  // Quick Pi can exist twice at once (the pi/quick page and the overlay).
  const inputId = useId();
  const busy = state.pending || saving;
  const canSend = !saving && session.canSend;
  return (
    <form
      data-pi-quick-ask=""
      className={cn("shrink-0 px-3 pt-2.5 pb-2", started && "border-t border-border")}
      onSubmit={(event) => {
        event.preventDefault();
        // The Send button turns into Stop; keep focus in Quick Pi so Escape still works.
        focusInput(input.current);
        onSubmit();
      }}
    >
      {state.images.length > 0 && (
        <ul aria-label="Изображения к вопросу" className="mb-2 flex flex-wrap gap-2">
          {state.images.map((image) => (
            <li key={image.id} className="relative">
              <img src={image.url || undefined} alt={image.name} title={image.name} className="size-12 rounded-lg border border-border bg-muted object-cover" />
              <button
                type="button"
                aria-label={"Убрать " + image.name}
                disabled={busy}
                onClick={() => session.removeImage(image.id)}
                className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full border border-border bg-background text-muted-foreground shadow-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              >
                <CloseIcon className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-end gap-2">
        {!started && <PiMark className="mb-2 size-5 shrink-0 text-muted-foreground" />}
        <label htmlFor={inputId} className="sr-only">Сообщение для Pi</label>
        <textarea
          id={inputId}
          ref={input}
          rows={1}
          autoComplete="off"
          value={state.draft}
          readOnly={busy}
          placeholder={started ? "Уточни или спроси ещё" : "Спроси Pi — текстом или с картинкой"}
          style={{ fieldSizing: "content" } as const}
          className={cn(
            "block max-h-40 min-h-9 min-w-0 flex-1 resize-none bg-transparent py-1.5 leading-relaxed outline-none placeholder:text-muted-foreground",
            started ? "text-[15px]" : "text-base",
          )}
          onChange={(event) => session.setDraft(event.target.value)}
          onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            event.preventDefault();
            onSubmit();
          }}
          onPaste={(event: ClipboardEvent<HTMLTextAreaElement>) => {
            const files = Array.from(event.clipboardData?.files ?? []);
            if (files.length === 0 || busy) return;
            if (!event.clipboardData.getData("text/plain")) event.preventDefault();
            void session.addFiles(files);
          }}
        />
        {state.pending ? (
          <button type="button" aria-label="Остановить ответ" title="Остановить ответ" onClick={() => session.stop()}
            className="mb-0.5 flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-background text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
            <StopIcon className="size-3.5" />
          </button>
        ) : (
          <button type="submit" aria-label="Отправить" title="Отправить (Enter)" disabled={!canSend}
            className="mb-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30">
            <SendIcon className="size-4" />
          </button>
        )}
      </div>
      <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1">
        {/* Quick Pi always carries images in memory, also before a saved send. */}
        <PiAttachButton imagesOnly accept={imageAccept} disabled={busy} onFiles={(files) => void session.addFiles(files)} />
        <div data-pi-quick-picker="" className="min-w-0 [&>button]:max-w-full">
          <PiModelPicker value={state.selection} disabled={busy} onChange={(value) => session.setSelection(value)} />
        </div>
        <span className="min-w-2 flex-1" />
        {!started && (
          <PiModeSwitch mode={mode} onChange={onModeChange} disabled={busy || state.reading} />
        )}
        {!started && onHandOff && (state.draft.trim() || state.images.length > 0) && (
          <PiIconButton label="Открыть в Pi" onClick={onHandOff} disabled={state.reading || saving}>
            <ExpandIcon />
          </PiIconButton>
        )}
        {!started && onClose && (
          <PiIconButton label="Закрыть (Esc)" shortcut="Escape" onClick={onClose}>
            <CloseIcon />
          </PiIconButton>
        )}
      </div>
      {saving || state.reading ? (
        <p role="status" className="mt-1 px-1 text-xs text-muted-foreground">
          {saving ? "Открываю сохранённый чат Pi…" : "Читаю изображения…"}
        </p>
      ) : mode === "saved" && (
        <p className="mt-1 px-1 text-xs text-muted-foreground">Переписка появится в истории Pi.</p>
      )}
    </form>
  );
}

/* ---------------------------------------------------------------- surface */

function hasFiles(event: DragEvent) {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

/**
 * The macOS window is transparent and holds this card at its top. It asks to
 * be exactly as tall as the card's natural content (a transcript counts in
 * full, so the window can also shrink back), and while the model picker is
 * open, tall enough for the whole menu right below its trigger.
 */
function useNativeFit(enabled: boolean, surface: RefObject<HTMLElement | null>, viewport: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const bridge = enabled ? quickNativeBridge() : null;
    const root = surface.current;
    const card = root?.parentElement;
    if (!bridge || !root || !card) return;
    let frame = 0;
    let last = 0;
    let lastGrip = "";
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        let content = card.offsetHeight - card.clientHeight;
        for (const child of Array.from(root.children)) {
          if (!(child instanceof HTMLElement) || child.dataset.piQuickVeil !== undefined) continue;
          const inner = child === viewport.current ? child.firstElementChild : null;
          content += inner instanceof HTMLElement ? inner.offsetHeight : child.offsetHeight;
        }
        const trigger = root.querySelector('[data-pi-quick-picker] [aria-expanded="true"]');
        const menu = trigger ? document.querySelector<HTMLElement>("[data-pi-model-menu]") : null;
        const cardBox = card.getBoundingClientRect();
        const height = quickWindowHeight({
          cardTop: cardBox.top,
          cardHeight: content,
          menu: trigger && menu ? { triggerBottom: trigger.getBoundingClientRect().bottom, height: menuNaturalHeight(menu) } : null,
        });
        if (Number.isFinite(height) && height > 0 && Math.abs(height - last) > 1) {
          last = height;
          bridge.postMessage({ type: "size", height });
        }
        const grip = card.querySelector<HTMLElement>("[data-pi-quick-grip]")?.getBoundingClientRect();
        const gripKey = grip ? [grip.left, grip.top, grip.width, grip.height].map(Math.round).join() : "";
        if (grip && grip.width > 0 && gripKey !== lastGrip) {
          lastGrip = gripKey;
          bridge.postMessage({ type: "grip", x: Math.round(grip.left), y: Math.round(grip.top), width: Math.round(grip.width), height: Math.round(grip.height) });
        }
      });
    };
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    resize?.observe(root);
    // The model menu is portaled to <body>, so watch there for it and its rows.
    const mutation = new MutationObserver(measure);
    mutation.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["aria-expanded"] });
    window.addEventListener("resize", measure);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      resize?.disconnect();
      mutation.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [enabled]);
}

export interface QuickSurfaceProps {
  host: QuickHost;
  className?: string;
  /** Visible close; omitted where the host cannot close (a BB page). */
  onClose?: () => void;
  /** Called after the conversation was handed to BB's Pi pane. Omit outside BB. */
  onHandedOff?: () => void;
  /** Offer «Открыть в Pi»: only inside BB, never across processes. */
  canHandOff: boolean;
}

/**
 * One isolated temporary conversation per mount. Closing or unmounting
 * disposes it (request stopped, text and images freed) unless it was handed
 * to the Pi pane, which claims it exactly once.
 */
export function QuickSurface({ host, className, onClose, onHandedOff, canHandOff }: QuickSurfaceProps) {
  const navigate = useBbNavigate();
  const sdk = useSdk();
  const { projects } = experimental_useSidebarThreads();
  const personalProjectId = projects.find((project) => project.isPersonal)?.id;
  const [mode, setMode] = useState<PiMode>("temporary");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const saveRequest = useRef<AbortController | null>(null);
  const [session] = useState(() => new TemporaryChatSession(defaultPiSelection));
  const state = useTemporaryChat(session);
  const handedOff = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const surface = useRef<HTMLElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const started = state.messages.length > 0 || state.pending;
  const wasPending = useRef(false);

  useEffect(() => {
    const cancelSave = () => {
      saveRequest.current?.abort();
      saveRequest.current = null;
    };
    const restore = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setMode("temporary");
      setSaving(false);
      setSaveError(null);
    };
    window.addEventListener("pagehide", cancelSave);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("pagehide", cancelSave);
      window.removeEventListener("pageshow", restore);
      cancelSave();
      if (!handedOff.current) session.dispose();
    };
  }, [session]);
  useEffect(() => focusInput(input.current), []);
  useEffect(() => {
    // Send and Stop swap places, so the focused one disappears. Put the caret
    // back in the question field, unless the user already focused another control.
    const active = document.activeElement;
    if (wasPending.current !== state.pending && (!active || active === document.body)) focusInput(input.current);
    if (wasPending.current && !state.pending && active === input.current) focusInput(input.current);
    wasPending.current = state.pending;
  }, [state.pending]);
  useNativeFit(host === "standalone", surface, viewport);

  function handOff() {
    if (state.reading || saving) return;
    handedOff.current = true;
    const route = mode === "saved" ? "continue/" + PI_SAVED_PATH + "/" : "continue/";
    navigate.toPluginPanel("pi", { subPath: route + offerTemporaryHandoff(session) });
    onHandedOff?.();
  }

  function changeMode(next: PiMode) {
    if (started || saving || state.reading) return;
    setMode(next);
    setSaveError(null);
    session.dismissError();
  }

  async function send() {
    if (mode === "temporary") {
      await session.send();
      return;
    }
    if (!session.canSend || saveRequest.current) return;
    if (!personalProjectId) {
      setSaveError("Не удалось открыть личное пространство BB.");
      return;
    }
    const controller = new AbortController();
    saveRequest.current = controller;
    setSaveError(null);
    setSaving(true);
    const { draft, images, selection } = session.state;
    try {
      const input = await prepareSavedPiInput(sdk, personalProjectId, draft, images.map(({ file }) => file));
      if (controller.signal.aborted) return;
      const created = await spawnSavedPiThread(sdk, personalProjectId, input, selection);
      if (controller.signal.aborted) return;
      if (host === "standalone") quickNativeBridge()?.postMessage({ type: "page" });
      navigate.toPluginPanel("pi", { subPath: created.id });
      onHandedOff?.();
    } catch {
      if (!controller.signal.aborted) setSaveError("Не удалось открыть сохранённый чат. Черновик остался в поле ввода.");
    } finally {
      if (saveRequest.current === controller) saveRequest.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  function newQuestion() {
    session.clear();
    setMode("temporary");
    setSaveError(null);
    focusInput(input.current);
  }

  return (
    <section
      ref={surface}
      data-pi-quick=""
      data-pi-quick-state={started ? "conversation" : "ask"}
      data-pi-quick-mode={mode}
      aria-label="Быстрый Pi"
      className={cn(
        "@container relative flex min-h-0 min-w-0 flex-col bg-background text-foreground",
        // The macOS window anchors the card at its top like BB's overlay; only the BB page centres it.
        !started && host === "page" && "justify-center",
        className,
      )}
      onDragEnter={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        dragDepth.current += 1;
        if (!state.pending && !saving) setDragging(true);
      }}
      onDragOver={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = state.pending || saving ? "none" : "copy";
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDrop={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        if (!state.pending && !saving) void session.addFiles(Array.from(event.dataTransfer.files));
      }}
    >
      {started && (
        <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border pr-1.5 pl-4">
          <TemporaryIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <h2 className="min-w-0 truncate text-xs font-medium text-muted-foreground" title="Нет в истории BB, исчезнет после закрытия">
            Временный разговор
          </h2>
          <div className="ml-auto flex shrink-0 items-center">
            <PiIconButton label="Новый временный разговор" onClick={newQuestion} disabled={state.reading}>
              <NewChatIcon />
            </PiIconButton>
            {canHandOff && (
              <PiIconButton label="Открыть в Pi" onClick={handOff}>
                <ExpandIcon />
              </PiIconButton>
            )}
            {onClose && (
              <PiIconButton label="Закрыть (Esc)" shortcut="Escape" onClick={onClose}>
                <CloseIcon />
              </PiIconButton>
            )}
          </div>
        </header>
      )}
      {started && <QuickThread state={state} viewport={viewport} />}
      {(saveError || state.error) && (
        <div role="alert" className="mx-3 mt-2 flex shrink-0 items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-1.5 text-sm text-destructive">
          <p className="min-w-0 flex-1 py-0.5 [overflow-wrap:anywhere]">{saveError ?? state.error}</p>
          {mode === "temporary" && state.retryable && session.canSend ? (
            <button type="button" onClick={() => void session.send()}
              className="h-7 shrink-0 rounded-md border border-destructive/40 px-2.5 text-xs font-medium outline-none hover:bg-destructive/10 focus-visible:ring-2 focus-visible:ring-ring">
              Повторить
            </button>
          ) : (
            <button type="button" aria-label="Скрыть ошибку" onClick={() => { setSaveError(null); session.dismissError(); }}
              className="mt-0.5 shrink-0 rounded opacity-70 outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring">
              <CloseIcon className="size-3.5" />
            </button>
          )}
        </div>
      )}
      <AskBar session={session} state={state} started={started} input={input} mode={mode} saving={saving} onModeChange={changeMode} onSubmit={() => void send()} onClose={onClose} onHandOff={canHandOff ? handOff : undefined} />
      {dragging && (
        <div data-pi-quick-veil="" aria-hidden="true"
          className="pointer-events-none absolute inset-1 flex items-center justify-center rounded-xl border-2 border-dashed border-ring/60 bg-background/85 text-sm font-medium">
          {dropHint(true)}
        </div>
      )}
    </section>
  );
}
