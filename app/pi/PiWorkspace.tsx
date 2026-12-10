import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import {
  ThreadChat,
  useBbNavigate,
  useSdk,
} from "@get-bb/plugin-sdk/app";
import { PI_IMAGE_TYPES, PI_IMAGES_PER_MESSAGE } from "../../shared/pi-chat.js";
import { Button } from "../../vendor/components/ui/button.js";
import { PI_PROVIDER_ID, type PiChatThread } from "./pi-thread.js";
import {
  fileDropProps,
  PiComposer,
  PiHeader,
  PiIconButton,
  PiModeSwitch,
  PiTranscript,
  TemporaryBadge,
  type PiComposerAttachment,
  type PiMode,
} from "./PiChatParts.js";
import { NewChatIcon, PiMark } from "./pi-icons.js";
import { claimTemporaryHandoff, TemporaryChatSession, temporaryImageProblem, useTemporaryChat } from "./temporary-chat.js";

import { PiModelPicker, type PiSelection } from "./PiModels.js";
export { PiModelPicker, defaultPiSelection, type PiSelection } from "./PiModels.js";

const imageAccept = PI_IMAGE_TYPES.join(",");

/** `new/<nonce>/<reasoning>/<model>`: a fresh temporary chat that keeps the given model. */
export function newPiChatPath(selection?: PiSelection) {
  const nonce = crypto.randomUUID();
  return selection ? ["new", nonce, selection.reasoningLevel, selection.model].join("/") : "new/" + nonce;
}

function focusComposer(input: HTMLTextAreaElement | null) {
  if (!input) return;
  if (typeof window.matchMedia !== "function" || window.matchMedia("(pointer: fine)").matches) input.focus({ preventScroll: true });
}

/* ------------------------------------------------------------------ layout */

function PiChatLayout({ header, started, transcript, composer, mode, onDropFiles }: {
  header: ReactNode;
  started: boolean;
  transcript: ReactNode;
  composer: ReactNode;
  mode: PiMode;
  onDropFiles: ((files: File[]) => void) | null;
}) {
  return (
    <main data-pi-mode={mode} className="@container flex h-full min-h-0 min-w-0 flex-col bg-background" {...fileDropProps(onDropFiles)}>
      {header}
      {started ? (
        <>
          {transcript}
          <div className="mx-auto w-full max-w-3xl shrink-0 px-3 pt-1 pb-3 @lg:px-6 @lg:pb-5">{composer}</div>
        </>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex min-h-full w-full max-w-2xl flex-col justify-end px-3 py-4 @lg:justify-center @lg:px-6 @lg:pt-8 @lg:pb-[14vh]">
            <div className="mb-4 flex flex-col items-center text-center @lg:mb-6">
              <span className="mb-3 hidden size-10 items-center justify-center rounded-xl border border-border bg-muted/40 text-foreground @lg:flex">
                <PiMark className="size-5" />
              </span>
              <h1 className="text-xl font-semibold tracking-tight @lg:text-2xl">Чем помочь?</h1>
              <p className="mt-1.5 max-w-sm text-sm text-muted-foreground">
                {mode === "temporary"
                  ? "Временный чат не сохраняется в истории BB и исчезнет после выхода."
                  : "Чат сохранится в истории Pi."}
              </p>
            </div>
            {composer}
          </div>
        </div>
      )}
    </main>
  );
}

/* --------------------------------------------------------- temporary chat */

export function TemporaryComposer({ session, compact, inputRef, autoFocus }: {
  session: TemporaryChatSession;
  compact?: boolean;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  autoFocus?: boolean;
}) {
  const state = useTemporaryChat(session);
  const ownRef = useRef<HTMLTextAreaElement>(null);
  const ref = inputRef ?? ownRef;
  const wasPending = useRef(false);
  useEffect(() => {
    if (autoFocus) focusComposer(ref.current);
  }, [session]);
  useEffect(() => {
    // Return the caret after a stop or failure so the restored prompt is ready.
    if (wasPending.current && !state.pending) focusComposer(ref.current);
    wasPending.current = state.pending;
  }, [state.pending]);
  const attachments: PiComposerAttachment[] = state.images.map(({ id, name, url }) => ({ id, name, url: url || undefined }));
  return (
    <PiComposer
      mode="temporary"
      compact={compact}
      inputRef={ref}
      value={state.draft}
      onValueChange={(value) => session.setDraft(value)}
      attachments={attachments}
      onRemoveAttachment={(id) => session.removeImage(id)}
      onAddFiles={(files) => void session.addFiles(files)}
      accept={imageAccept}
      busy={state.pending}
      canSend={session.canSend}
      showStop={state.pending}
      onStop={() => session.stop()}
      onSubmit={() => void session.send()}
      picker={<PiModelPicker value={state.selection} disabled={state.pending} onChange={(value) => session.setSelection(value)} />}
      error={state.error}
      onRetry={state.retryable && session.canSend ? () => void session.send() : undefined}
      onDismissError={state.retryable ? undefined : () => session.dismissError()}
      status={state.reading ? "Читаю изображения…" : null}
      placeholder="Спроси Pi — без сохранения"
    />
  );
}

/* -------------------------------------------------------------- saved chat */

interface SavedFile extends PiComposerAttachment {
  file: File;
}

function useSavedDraft() {
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<SavedFile[]>([]);
  const filesRef = useRef(files);
  filesRef.current = files;
  useEffect(() => () => filesRef.current.forEach((file) => file.url && URL.revokeObjectURL(file.url)), []);
  return {
    draft,
    setDraft,
    files,
    addFiles(added: readonly File[]) {
      setFiles((current) => [...current, ...added.map((file) => ({
        id: crypto.randomUUID(),
        name: file.name,
        file,
        url: file.type.startsWith("image/") && typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : undefined,
      }))]);
    },
    removeFile(id: string) {
      setFiles((current) => current.filter((file) => {
        if (file.id !== id) return true;
        if (file.url) URL.revokeObjectURL(file.url);
        return false;
      }));
    },
    clear() {
      filesRef.current.forEach((file) => file.url && URL.revokeObjectURL(file.url));
      setFiles([]);
      setDraft("");
    },
  };
}

type PiSdk = ReturnType<typeof useSdk>;

export async function prepareSavedPiInput(sdk: PiSdk, projectId: string, draft: string, files: readonly File[]) {
  const content = draft.trim();
  const attachments = await Promise.all(files.map((clientFile) => sdk.projects.attachments.upload({ projectId, clientFile })));
  return [...(content ? [{ type: "text" as const, text: content, mentions: [] }] : []), ...attachments];
}

function savedPiExecution(selection: PiSelection) {
  return {
    model: selection.model,
    reasoningLevel: selection.reasoningLevel,
    executionInputSources: { model: "explicit", reasoningLevel: "explicit" } as const,
  };
}

export function spawnSavedPiThread(
  sdk: PiSdk,
  projectId: string,
  input: Awaited<ReturnType<typeof prepareSavedPiInput>>,
  selection: PiSelection,
) {
  const execution = savedPiExecution(selection);
  return sdk.threads.spawn({
    ...execution,
    projectId,
    environment: { type: "host", workspace: { type: "personal" } },
    providerId: PI_PROVIDER_ID,
    executionInputSources: { ...execution.executionInputSources, providerId: "explicit" },
    // Saved Pi chats live in Pi history; hidden keeps them out of BB's own
    // thread list and mention candidates without a thread-list override.
    visibility: "hidden",
    input,
  });
}

function useSavedComposer({ thread, projectId, selection }: { thread?: PiChatThread; projectId: string | null; selection: PiSelection }) {
  const sdk = useSdk();
  const navigate = useBbNavigate();
  const saved = useSavedDraft();
  const [voiceActive, setVoiceActive] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const busy = thread?.status === "active" || thread?.status === "starting" || thread?.status === "stopping";
  const canSend = !sending && !voiceActive && Boolean(saved.draft.trim() || saved.files.length);

  async function send() {
    if (!canSend) return;
    if (!projectId) {
      setError("Не удалось открыть личное пространство BB.");
      return;
    }
    setSending(true);
    setError(null);
    try {
      const input = await prepareSavedPiInput(sdk, projectId, saved.draft, saved.files.map(({ file }) => file));
      // Leaving while uploads run abandons the turn: never post it from a closed view.
      if (!mounted.current) return;
      if (thread) {
        await sdk.threads.send({ threadId: thread.id, mode: "auto", input, ...savedPiExecution(selection) });
        if (mounted.current) saved.clear();
        return;
      }
      const created = await spawnSavedPiThread(sdk, projectId, input, selection);
      if (mounted.current) navigate.toPluginPanel("pi", { subPath: created.id });
    } catch (failure) {
      // A saved write may have partly succeeded, so there is no blind retry; the draft stays.
      if (mounted.current) setError(failure instanceof Error ? failure.message : "Не удалось отправить сообщение.");
    } finally {
      if (mounted.current) setSending(false);
    }
  }

  return {
    saved,
    sending,
    voiceActive,
    composer: (inputRef: RefObject<HTMLTextAreaElement | null>, picker: ReactNode) => (
      <PiComposer
        mode="saved"
        voice
        inputRef={inputRef}
        onVoiceActiveChange={setVoiceActive}
        value={saved.draft}
        onValueChange={saved.setDraft}
        attachments={saved.files}
        onRemoveAttachment={saved.removeFile}
        onAddFiles={saved.addFiles}
        busy={sending}
        canSend={canSend}
        showStop={Boolean(thread && busy)}
        stopDisabled={thread?.status === "stopping"}
        onStop={() => {
          if (thread) void sdk.threads.stop({ threadId: thread.id }).catch(() => setError("Не удалось остановить ответ."));
        }}
        onSubmit={() => void send()}
        picker={picker}
        error={error}
        onDismissError={() => setError(null)}
        status={sending ? (saved.files.length ? "Загружаю вложения…" : "Отправляю…") : null}
        placeholder={thread ? "Ответить Pi" : "Спроси Pi"}
      />
    ),
  };
}

/* ---------------------------------------------------------------- new chat */

interface PiNewChatProps {
  initialMode: PiMode;
  initialSelection: PiSelection;
  personalProjectId: string | null;
  /** A Quick Pi conversation to continue here, claimed once. */
  handoff?: string;
}

function parkedNotice(files: readonly File[]) {
  return files.map((file) => "«" + file.name + "»").join(", ")
    + ` не помещаются во временный чат (до ${PI_IMAGES_PER_MESSAGE} изображений PNG, JPEG, GIF или WebP до 4 МБ) и вернутся, если снова выбрать «Сохранять».`;
}

/**
 * A brand-new conversation. Temporary by default; the mode switch is the only
 * way to save, and it is offered only before the first message.
 */
export function PiNewChat({ initialMode, initialSelection, personalProjectId, handoff }: PiNewChatProps) {
  const navigate = useBbNavigate();
  const [mode, setMode] = useState<PiMode>(initialMode);
  const [selection, setSelection] = useState(initialSelection);
  const [session, setSession] = useState<TemporaryChatSession | null>(null);
  const carry = useRef<{ text: string; files: File[] }>({ text: "", files: [] });
  /** Saved-draft files a temporary chat cannot take; returned on switching back, never dropped. */
  const parked = useRef<File[]>([]);
  /** After a mode switch, focus stays on the switch instead of jumping into the field. */
  const switched = useRef(false);
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const input = useRef<HTMLTextAreaElement>(null);
  const savedChat = useSavedComposer({ projectId: personalProjectId, selection });

  useEffect(() => {
    if (mode !== "temporary") return;
    const claimed = claimTemporaryHandoff(handoff);
    const next = claimed ?? new TemporaryChatSession(selectionRef.current, carry.current.text);
    if (claimed) setSelection(claimed.state.selection);
    if (!claimed) {
      const carried = carry.current.files;
      const explainParked = () => {
        if (parked.current.length && !next.isDisposed) next.showProblem(parkedNotice(parked.current));
      };
      // Whatever the temporary chat could not take (even an unreadable file) waits for "Сохранять".
      if (carried.length) {
        void next.addFiles(carried).then((left) => {
          parked.current.push(...left);
          explainParked();
        });
      } else explainParked();
    }
    carry.current = { text: "", files: [] };
    setSession(next);
    return () => next.dispose();
  }, [mode]);

  useEffect(() => {
    if (mode !== "saved") return;
    if (initialMode === "saved") {
      const claimed = claimTemporaryHandoff(handoff);
      if (claimed) {
        setSelection(claimed.state.selection);
        savedChat.saved.setDraft(claimed.state.draft);
        savedChat.saved.addFiles(claimed.state.images.map(({ file }) => file));
        claimed.dispose();
      }
    }
    if (!switched.current) focusComposer(input.current);
  }, [mode]);

  const live = session && !session.isDisposed ? session : null;
  const temporaryState = useTemporaryChatOrNull(live);
  const started = mode === "temporary" ? Boolean(temporaryState && (temporaryState.messages.length || temporaryState.pending)) : savedChat.sending;

  function switchMode(next: PiMode) {
    if (next === mode) return;
    switched.current = true;
    if (mode === "temporary" && live) {
      setSelection(live.state.selection);
      savedChat.saved.setDraft(live.state.draft);
      savedChat.saved.addFiles([...live.state.images.map((image) => image.file), ...parked.current]);
      parked.current = [];
    } else {
      // A temporary message takes up to PI_IMAGES_PER_MESSAGE valid images; the rest waits.
      const files = savedChat.saved.files.map((file) => file.file);
      const images = files.filter((file) => temporaryImageProblem(file) === null);
      carry.current = { text: savedChat.saved.draft, files: images.slice(0, PI_IMAGES_PER_MESSAGE) };
      parked.current = [...files.filter((file) => temporaryImageProblem(file) !== null), ...images.slice(PI_IMAGES_PER_MESSAGE)];
      savedChat.saved.clear();
    }
    setMode(next);
  }

  const header = (
    <PiHeader
      actions={started && mode === "temporary" ? (
        <PiIconButton label="Новый чат" onClick={() => navigate.toPluginPanel("pi", { subPath: newPiChatPath(live?.state.selection ?? selection) })}>
          <NewChatIcon />
        </PiIconButton>
      ) : undefined}
    >
      {started ? (mode === "temporary" ? <TemporaryBadge /> : <span className="truncate text-sm font-medium">Новый чат</span>) : (
        <PiModeSwitch mode={mode} onChange={switchMode} disabled={savedChat.sending || savedChat.voiceActive || Boolean(temporaryState?.reading)} />
      )}
    </PiHeader>
  );

  const dropFiles = mode === "temporary"
    ? (live && !temporaryState?.pending ? (files: File[]) => void live.addFiles(files) : null)
    : (savedChat.sending ? null : savedChat.saved.addFiles);

  return (
    <PiChatLayout
      mode={mode}
      onDropFiles={dropFiles}
      header={header}
      started={started}
      transcript={live && temporaryState ? <PiTranscript messages={temporaryState.messages} partial={temporaryState.partial} pending={temporaryState.pending} /> : null}
      composer={mode === "temporary"
        ? (live ? <TemporaryComposer session={live} inputRef={input} autoFocus={!switched.current} /> : null)
        : savedChat.composer(input, <PiModelPicker value={selection} disabled={savedChat.sending} onChange={setSelection} />)}
    />
  );
}

const noSubscription = () => () => {};
function useTemporaryChatOrNull(session: TemporaryChatSession | null) {
  const read = () => session?.state ?? null;
  return useSyncExternalStore(session ? session.subscribe : noSubscription, read, read);
}

/* ------------------------------------------------------------ saved thread */

export function PiSavedThread({ thread, initialSelection }: { thread: PiChatThread; initialSelection: PiSelection }) {
  const navigate = useBbNavigate();
  const sdk = useSdk();
  const [selection, setSelection] = useState(initialSelection);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const savedChat = useSavedComposer({ thread, projectId: thread.projectId, selection });
  return (
    <main
      data-pi-mode="saved"
      className="@container flex h-full min-h-0 min-w-0 flex-col bg-background"
      {...fileDropProps(thread.isArchived || savedChat.sending ? null : savedChat.saved.addFiles)}
    >
      <PiHeader
        actions={
          <PiIconButton label="Новый чат" onClick={() => navigate.toPluginPanel("pi", { subPath: newPiChatPath(selection) })}>
            <NewChatIcon />
          </PiIconButton>
        }
      >
        <h1 className="min-w-0 truncate text-sm font-medium" title={thread.displayTitle}>{thread.displayTitle}</h1>
        {thread.isArchived && <span className="shrink-0 rounded border border-border px-1.5 text-xs text-muted-foreground">Архив</span>}
      </PiHeader>
      <ThreadChat threadId={thread.id} variant="timeline" className="min-h-0 flex-1" />
      <div className="mx-auto w-full max-w-3xl shrink-0 px-3 pt-1 pb-3 @lg:px-6 @lg:pb-5">
        {thread.isArchived ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3 py-2 text-sm text-muted-foreground">
            <span>Чат в архиве. Восстанови его, чтобы продолжить.</span>
            <Button type="button" size="sm" variant="outline" onClick={() => {
              setRestoreError(null);
              void sdk.threads.unarchive({ threadId: thread.id }).catch(() => setRestoreError("Не удалось восстановить чат."));
            }}>Восстановить</Button>
            {restoreError && <p role="alert" className="w-full text-destructive">{restoreError}</p>}
          </div>
        ) : savedChat.composer(input, <PiModelPicker value={selection} disabled={savedChat.sending} onChange={setSelection} />)}
      </div>
    </main>
  );
}
