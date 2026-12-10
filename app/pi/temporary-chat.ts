import { useSyncExternalStore } from "react";
import {
  base64Bytes,
  PI_IMAGE_MAX_BYTES,
  PI_IMAGE_TOTAL_BYTES,
  PI_IMAGE_TYPES,
  PI_IMAGES_PER_CHAT,
  PI_IMAGES_PER_MESSAGE,
  type PiImage,
  type PiImageType,
} from "../../shared/pi-chat.js";
import { requestPiReply, type PiTranscriptMessage } from "./pi-reply.js";

export interface PiChatSelection {
  providerId: string;
  model: string;
  reasoningLevel: string;
}

/** An image waiting in the temporary composer. Lives only in this tab's memory. */
export interface PiDraftImage extends PiImage {
  id: string;
  name: string;
  size: number;
  /** Object URL for the preview; revoked when the image leaves the session. */
  url: string;
  file: File;
}

export interface TemporaryChatState {
  messages: PiTranscriptMessage[];
  partial: string;
  pending: boolean;
  draft: string;
  images: PiDraftImage[];
  error: string | null;
  /** Only a failed send is safe to resend: its turn was rolled back. */
  retryable: boolean;
  /** Reading dropped/pasted files. */
  reading: boolean;
  selection: PiChatSelection;
}

const imageTypes: readonly string[] = PI_IMAGE_TYPES;
const megabytes = (bytes: number) => Math.round(bytes / 1024 / 1024);

function toBase64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function createObjectUrl(file: File) {
  return typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : "";
}

function revoke(url: string | undefined) {
  if (url && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(url);
}

/** Explain in Russian why a file cannot join a temporary message, or null when it can. */
export function temporaryImageProblem(file: File): string | null {
  if (!imageTypes.includes(file.type)) {
    return `«${file.name}»: во временный чат можно добавить только изображения PNG, JPEG, GIF или WebP.`;
  }
  if (file.size > PI_IMAGE_MAX_BYTES) return `«${file.name}» больше ${megabytes(PI_IMAGE_MAX_BYTES)} МБ.`;
  if (file.size === 0) return `«${file.name}» пустой.`;
  return null;
}

/**
 * One temporary Pi conversation. Each pane or quick window owns its own
 * session; nothing here touches BB threads, prompt history, browser storage or
 * Pi session files. `dispose()` stops the request and frees every preview.
 */
export class TemporaryChatSession {
  private listeners = new Set<() => void>();
  private controller: AbortController | null = null;
  private stopTurn: (() => void) | null = null;
  private disposed = false;
  /** Image slots claimed by reads still in progress, so overlapping drops keep the per-message cap. */
  private reserved = 0;
  private reads = 0;
  /** Bumped by clear(): reads that started earlier must not bring cleared images back. */
  private generation = 0;
  state: TemporaryChatState;

  constructor(selection: PiChatSelection, draft = "") {
    this.state = {
      messages: [], partial: "", pending: false, draft, images: [], error: null,
      retryable: false, reading: false, selection,
    };
    liveSessions.add(this);
    watchPageCache();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.state;

  get isDisposed() {
    return this.disposed;
  }

  private set(patch: Partial<TemporaryChatState>) {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  setDraft(draft: string) {
    this.set({ draft });
  }

  setSelection(selection: PiChatSelection) {
    this.set({ selection });
  }

  dismissError() {
    this.set({ error: null, retryable: false });
  }

  /** Explain something that did not happen (not a failed send, so no retry). */
  showProblem(message: string) {
    this.set({ error: message, retryable: false });
  }

  /** Adds what fits; resolves with the files that were not added (wrong type, no room, unreadable). */
  async addFiles(files: readonly File[]): Promise<File[]> {
    if (files.length === 0 || this.disposed || this.state.pending) return [...files];
    const problems: string[] = [];
    const left: File[] = [];
    const room = PI_IMAGES_PER_MESSAGE - this.state.images.length - this.reserved;
    const accepted: File[] = [];
    for (const file of files) {
      const problem = temporaryImageProblem(file);
      if (problem) {
        problems.push(problem);
        left.push(file);
      } else if (accepted.length < room) accepted.push(file);
      else {
        left.push(file);
        if (!problems.some((message) => message.startsWith("В одном сообщении"))) {
          problems.push(`В одном сообщении не больше ${PI_IMAGES_PER_MESSAGE} изображений.`);
        }
      }
    }
    const generation = this.generation;
    this.reserved += accepted.length;
    if (accepted.length > 0) this.reads += 1;
    this.set({ reading: this.reads > 0, error: problems[0] ?? null, retryable: false });
    if (accepted.length === 0) return left;
    const images = await Promise.all(accepted.map(async (file): Promise<PiDraftImage | null> => {
      try {
        const data = toBase64(await file.arrayBuffer());
        return {
          id: crypto.randomUUID(), name: file.name, size: file.size, mimeType: file.type as PiImageType,
          data, url: createObjectUrl(file), file,
        };
      } catch {
        problems.push(`Не удалось прочитать «${file.name}».`);
        left.push(file);
        return null;
      }
    }));
    const added = images.filter((image): image is PiDraftImage => image !== null);
    if (generation !== this.generation || this.disposed) {
      for (const image of added) revoke(image.url);
      return [...left, ...added.map((image) => image.file)];
    }
    this.reserved -= accepted.length;
    this.reads -= 1;
    this.set({
      images: [...this.state.images, ...added],
      reading: this.reads > 0,
      error: problems[0] ?? this.state.error,
    });
    return left;
  }

  removeImage(id: string) {
    const image = this.state.images.find((candidate) => candidate.id === id);
    revoke(image?.url);
    this.set({ images: this.state.images.filter((candidate) => candidate !== image) });
  }

  /** Images that would travel with the next turn, including earlier ones. */
  private conversationImageLoad(extra: readonly PiImage[]) {
    const all = [...this.state.messages.flatMap((message) => message.images ?? []), ...extra];
    return { count: all.length, bytes: all.reduce((total, image) => total + base64Bytes(image.data), 0) };
  }

  get canSend() {
    const { pending, reading, draft, images } = this.state;
    return !pending && !reading && Boolean(draft.trim() || images.length);
  }

  async send() {
    if (!this.canSend || this.controller || this.disposed) return;
    const { draft, images: draftImages, messages: before, selection } = this.state;
    const content = draft.trim();
    const wireImages = draftImages.map(({ mimeType, data }) => ({ mimeType, data }));
    const load = this.conversationImageLoad(wireImages);
    if (load.count > PI_IMAGES_PER_CHAT || load.bytes > PI_IMAGE_TOTAL_BYTES) {
      this.set({
        error: `В одном временном чате до ${PI_IMAGES_PER_CHAT} изображений общим размером до ${megabytes(PI_IMAGE_TOTAL_BYTES)} МБ. Начни новый чат.`,
        retryable: false,
      });
      return;
    }
    const userMessage: PiTranscriptMessage = wireImages.length
      ? { role: "user", content, images: wireImages, previews: draftImages.map((image) => image.url) }
      : { role: "user", content };
    const conversation = [...before, userMessage];
    const controller = new AbortController();
    this.controller = controller;
    this.set({ messages: conversation, draft: "", images: [], partial: "", pending: true, error: null, retryable: false });

    let answer = "";
    const restorePrompt = (patch: Partial<TemporaryChatState>) => {
      this.set({ messages: before, draft: content, images: draftImages, ...patch });
    };
    const finish = () => {
      if (this.controller !== controller) return;
      this.controller = null;
      this.stopTurn = null;
      this.set({ pending: false, partial: "" });
    };
    this.stopTurn = () => {
      controller.abort();
      if (answer.trim()) this.set({ messages: [...conversation, { role: "assistant", content: answer, stopped: true }] });
      else restorePrompt({});
      finish();
    };
    try {
      const reply = await requestPiReply({ model: selection.model, reasoningLevel: selection.reasoningLevel, messages: conversation }, controller.signal, (delta) => {
        if (controller.signal.aborted) return;
        answer += delta;
        this.set({ partial: answer });
      });
      if (!controller.signal.aborted) this.set({ messages: [...conversation, { role: "assistant", content: reply }] });
    } catch (failure) {
      if (controller.signal.aborted) return;
      restorePrompt({
        error: failure instanceof Error ? failure.message : "Не удалось отправить сообщение.",
        retryable: true,
      });
    } finally {
      finish();
    }
  }

  stop() {
    this.stopTurn?.();
  }

  /** Stop the request and drop every message, draft and preview; the session stays usable. */
  clear() {
    if (this.disposed) return;
    this.controller?.abort();
    this.controller = null;
    this.stopTurn = null;
    this.generation += 1;
    this.reserved = 0;
    this.reads = 0;
    for (const image of this.state.images) revoke(image.url);
    for (const message of this.state.messages) message.previews?.forEach(revoke);
    this.set({ messages: [], partial: "", draft: "", images: [], pending: false, reading: false, error: null, retryable: false });
  }

  /** Clear and detach for good (unmount, close, leaving temporary mode). */
  dispose() {
    if (this.disposed) return;
    this.clear();
    this.disposed = true;
    liveSessions.delete(this);
    for (const listener of this.listeners) listener();
    this.listeners.clear();
  }
}

const liveSessions = new Set<TemporaryChatSession>();
let watchingPageCache = false;

/**
 * A page restored from the back/forward cache must not show a temporary chat
 * again, and a page entering it must not keep a request running.
 */
function watchPageCache() {
  if (watchingPageCache || typeof window === "undefined") return;
  watchingPageCache = true;
  const clearAll = (event: PageTransitionEvent) => {
    if (!event.persisted) return;
    for (const session of liveSessions) session.clear();
    if (handoff) {
      clearTimeout(handoff.timer);
      handoff.session.dispose();
      handoff = null;
    }
  };
  window.addEventListener("pagehide", clearAll);
  window.addEventListener("pageshow", clearAll);
}

export function useTemporaryChat(session: TemporaryChatSession) {
  return useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
}

/**
 * Quick Pi → main pane handoff: exactly one session, claimed once by the pane
 * that opens with the matching token. An unclaimed session is disposed.
 */
let handoff: { token: string; session: TemporaryChatSession; timer: ReturnType<typeof setTimeout> } | null = null;

export function offerTemporaryHandoff(session: TemporaryChatSession) {
  if (handoff) {
    clearTimeout(handoff.timer);
    if (handoff.session !== session) handoff.session.dispose();
  }
  const token = crypto.randomUUID();
  const timer = setTimeout(() => {
    if (handoff?.token === token) {
      handoff.session.dispose();
      handoff = null;
    }
  }, 10_000);
  handoff = { token, session, timer };
  return token;
}

export function claimTemporaryHandoff(token: string | undefined): TemporaryChatSession | null {
  if (!token || handoff?.token !== token) return null;
  const { session, timer } = handoff;
  clearTimeout(timer);
  handoff = null;
  return session.isDisposed ? null : session;
}
