import { afterEach, expect, it, vi } from "vitest";
import { PI_STREAM_TYPE } from "../../shared/pi-chat.js";
import { readPiReply, requestPiReply, toPiTurnMessages } from "./pi-reply.js";

afterEach(() => vi.unstubAllGlobals());

const turn = {
  model: "openai/gpt-6.2-sol",
  reasoningLevel: "low",
  messages: [
    { role: "user" as const, content: "Hi" },
    { role: "assistant" as const, content: "Partial", stopped: true },
    { role: "user" as const, content: "Continue" },
  ],
};

it("strips UI-only flags before a temporary turn leaves the browser", async () => {
  expect(toPiTurnMessages(turn.messages)).toEqual([
    { role: "user", content: "Hi" },
    { role: "assistant", content: "Partial" },
    { role: "user", content: "Continue" },
  ]);
  const fetch = vi.fn(async () => Response.json({ reply: "ok" }));
  vi.stubGlobal("fetch", fetch);
  await expect(requestPiReply(turn, new AbortController().signal, () => {})).resolves.toBe("ok");
  const body = JSON.parse((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
  expect(body.messages[1]).toEqual({ role: "assistant", content: "Partial" });
});

it("reports a dropped connection in Russian instead of the browser's TypeError", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
  await expect(requestPiReply(turn, new AbortController().signal, () => {})).rejects.toThrow("Нет связи с BB");
});

it("keeps an abort as an abort so a stopped turn is not shown as a failure", async () => {
  const controller = new AbortController();
  controller.abort();
  const abort = new DOMException("Aborted", "AbortError");
  vi.stubGlobal("fetch", vi.fn(async () => { throw abort; }));
  await expect(requestPiReply(turn, controller.signal, () => {})).rejects.toBe(abort);
});

it("turns a malformed stream line into a readable failure", async () => {
  const response = new Response("{not json\n", { headers: { "Content-Type": PI_STREAM_TYPE } });
  await expect(readPiReply(response, () => {})).rejects.toThrow("Не удалось получить ответ Pi");
});

it.each([
  '{"type":"done"}',
  '{"type":"delta","text":null}',
  '{"type":"error","message":42}',
  "null",
])("rejects a known event type with an invalid payload: %s", async (line) => {
  const deltas: string[] = [];
  const response = new Response(line + "\n", { headers: { "Content-Type": PI_STREAM_TYPE } });
  await expect(readPiReply(response, (text) => deltas.push(text))).rejects.toThrow("Не удалось получить ответ Pi");
  expect(deltas).toEqual([]);
});
