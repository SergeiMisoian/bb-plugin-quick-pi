// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const defaultPiSelectionForTest = { providerId: "pi", model: "openai/vision", reasoningLevel: "low" };

const reply = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("./pi-reply.js", () => ({ requestPiReply: reply.request }));

const { claimTemporaryHandoff, offerTemporaryHandoff, TemporaryChatSession } = await import("./temporary-chat.js");

const png = (name = "photo.png", bytes = 8) => new File([new Uint8Array(bytes)], name, { type: "image/png" });
let revoked: string[] = [];

beforeEach(() => {
  revoked = [];
  let next = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => "blob:test-" + next++);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => { revoked.push(url); });
});
afterEach(() => {
  vi.restoreAllMocks();
  reply.request.mockReset();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

it("keeps at most four images across overlapping drops and blocks sending while reading", async () => {
  const session = new TemporaryChatSession(defaultPiSelectionForTest);
  session.setDraft("Что на фото?");
  const first = session.addFiles([png("a.png"), png("b.png"), png("c.png")]);
  const second = session.addFiles([png("d.png"), png("e.png")]);
  expect(session.state.reading).toBe(true);
  expect(session.canSend).toBe(false);
  await Promise.all([first, second]);
  expect(session.state.images.map((image) => image.name)).toEqual(["a.png", "b.png", "c.png", "d.png"]);
  expect(session.state.reading).toBe(false);
  expect(session.state.error).toContain("не больше 4");
  expect(session.canSend).toBe(true);
  session.dispose();
});

it("rejects files that Pi cannot take as images, with a reason", async () => {
  const session = new TemporaryChatSession(defaultPiSelectionForTest);
  await session.addFiles([new File(["x"], "notes.pdf", { type: "application/pdf" })]);
  expect(session.state.images).toEqual([]);
  expect(session.state.error).toContain("только изображения PNG, JPEG, GIF или WebP");
  session.dispose();
});

it("sends images with the turn and restores prompt and images after a failure, without duplicating the turn", async () => {
  const session = new TemporaryChatSession(defaultPiSelectionForTest);
  session.setDraft("Опиши");
  await session.addFiles([png()]);
  reply.request.mockRejectedValueOnce(new Error("Нет связи с BB."));
  await session.send();
  expect(reply.request.mock.calls[0][0].messages).toEqual([
    expect.objectContaining({ role: "user", content: "Опиши", images: [{ mimeType: "image/png", data: expect.any(String) }] }),
  ]);
  expect(session.state).toMatchObject({ messages: [], draft: "Опиши", error: "Нет связи с BB.", retryable: true, pending: false });
  expect(session.state.images).toHaveLength(1);
  expect(revoked).toEqual([]);

  reply.request.mockResolvedValueOnce("Кот.");
  await session.send();
  expect(reply.request.mock.calls[1][0].messages).toHaveLength(1);
  expect(session.state.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
  expect(session.state).toMatchObject({ draft: "", images: [], error: null });
  session.dispose();
  expect(revoked).toEqual(["blob:test-0"]);
});

it("marks a stopped partial answer and restores the prompt when nothing arrived", async () => {
  const session = new TemporaryChatSession(defaultPiSelectionForTest);
  const pending = deferred<string>();
  let signal!: AbortSignal;
  reply.request.mockImplementation((_turn, abort: AbortSignal, onDelta: (text: string) => void) => {
    signal = abort;
    onDelta("Частичный");
    return pending.promise;
  });
  session.setDraft("Расскажи");
  const sent = session.send();
  session.stop();
  expect(signal.aborted).toBe(true);
  expect(session.state.messages.at(-1)).toEqual({ role: "assistant", content: "Частичный", stopped: true });
  pending.reject(new DOMException("Aborted", "AbortError"));
  await sent;
  expect(session.state).toMatchObject({ pending: false, error: null });

  reply.request.mockImplementation(() => new Promise(() => {}));
  session.setDraft("Ещё");
  void session.send();
  session.stop();
  expect(session.state.draft).toBe("Ещё");
  expect(session.state.messages).toHaveLength(2);
  session.dispose();
});

it("dispose stops the request and forgets everything", async () => {
  const session = new TemporaryChatSession(defaultPiSelectionForTest);
  let signal!: AbortSignal;
  reply.request.mockImplementation((_turn, abort: AbortSignal) => {
    signal = abort;
    return new Promise(() => {});
  });
  session.setDraft("Секрет");
  void session.send();
  session.dispose();
  expect(signal.aborted).toBe(true);
  expect(session.state).toMatchObject({ messages: [], draft: "", images: [], pending: false });
  expect(session.isDisposed).toBe(true);
});

it("hands one Quick Pi session to exactly one pane", () => {
  const session = new TemporaryChatSession(defaultPiSelectionForTest);
  session.setDraft("Продолжить");
  const token = offerTemporaryHandoff(session);
  expect(claimTemporaryHandoff("other")).toBeNull();
  expect(claimTemporaryHandoff(token)).toBe(session);
  expect(claimTemporaryHandoff(token)).toBeNull();
  session.dispose();
});

it("disposes an unclaimed handoff", () => {
  vi.useFakeTimers();
  try {
    const session = new TemporaryChatSession(defaultPiSelectionForTest);
    const token = offerTemporaryHandoff(session);
    vi.advanceTimersByTime(10_001);
    expect(session.isDisposed).toBe(true);
    expect(claimTemporaryHandoff(token)).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it("does not bring back an image whose read finished after the chat was cleared", async () => {
  const session = new TemporaryChatSession(defaultPiSelectionForTest);
  let finishRead!: (buffer: ArrayBuffer) => void;
  const slow = png("slow.png");
  slow.arrayBuffer = () => new Promise((resolve) => { finishRead = resolve; });
  const reading = session.addFiles([slow]);
  expect(session.state.reading).toBe(true);
  session.clear();
  expect(session.state.reading).toBe(false);
  await session.addFiles([png("a.png"), png("b.png"), png("c.png"), png("d.png")]);
  finishRead(new ArrayBuffer(8));
  await reading;
  expect(session.state.images.map((image) => image.name)).toEqual(["a.png", "b.png", "c.png", "d.png"]);
  expect(session.state.reading).toBe(false);
  expect(revoked).toContain("blob:test-4");
  session.dispose();
});

it("clears every live temporary chat when the page enters the back/forward cache", () => {
  const session = new TemporaryChatSession(defaultPiSelectionForTest);
  session.setDraft("Не показывать после возврата");
  const event = Object.assign(new Event("pagehide"), { persisted: true });
  window.dispatchEvent(event);
  expect(session.state.draft).toBe("");
  session.dispose();
});
