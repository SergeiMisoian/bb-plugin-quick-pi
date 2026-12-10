import { EventEmitter } from "node:events";
import { PassThrough, Writable } from "node:stream";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { afterEach, expect, it, vi } from "vitest";
import { PI_STREAM_TYPE } from "../shared/pi-chat.js";
import { readPiReply } from "../app/pi/pi-reply.js";
import { piPrompt, registerPiIncognito, rpcEvents } from "./pi-incognito.js";
import { PLUGIN_ID } from "../shared/plugin-id.js";

const mocks = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn: mocks.spawn }));
afterEach(() => mocks.spawn.mockReset());

const messages = [
  { role: "user", content: "Remember violet." },
  { role: "assistant", content: "I will." },
  { role: "user", content: "Which color?" },
];

function fakePi(model: { provider: string; id: string; input?: string[] }, { holdOpen = false } = {}) {
  const packets: Record<string, unknown>[] = [];
  const stdout = new PassThrough();
  const emit = (event: object) => stdout.write(JSON.stringify(event) + "\n");
  const stdin = new Writable({
    write(chunk, _encoding, done) {
      const packet = JSON.parse(chunk.toString());
      packets.push(packet);
      switch (packet.type) {
        case "get_state":
          emit({ type: "response", command: "get_state", success: true, data: { model } });
          break;
        case "prompt":
          emit({ type: "response", command: "prompt", success: true });
          // Pi echoes the user message, images included, before the reply.
          emit({ type: "message_start", message: { role: "user", content: [{ type: "text", text: packet.message }, ...(packet.images ?? [])] } });
          emit({ type: "message_update", assistantMessageEvent: { type: "thinking_delta", delta: "hidden reasoning" } });
          emit({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "вио" } });
          emit({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "лет" } });
          if (!holdOpen) emit({ type: "agent_settled", aborted: false });
          break;
        case "get_last_assistant_text":
          emit({ type: "response", command: "get_last_assistant_text", success: true, data: { text: "violet" } });
          break;
      }
      done();
    },
  });
  const child = Object.assign(new EventEmitter(), { stdin, stdout, kill: vi.fn(() => stdout.end()) });
  mocks.spawn.mockReturnValue(child);
  return { packets, child };
}

function sendBody(model: string, accept = "application/json") {
  return {
    headers: { "Content-Type": "application/json", Accept: accept },
    body: JSON.stringify({ model, reasoningLevel: "none", messages }),
  };
}

it("uses the selected Pi model, without tools, session files, or a BB thread", async () => {
  const { bb, harness } = createFakePluginHost({ pluginId: PLUGIN_ID });
  registerPiIncognito(bb);
  const { packets, child } = fakePi({ provider: "anthropic", id: "claude-sonnet-example" });
  try {
    const response = await harness.behavior.fetchHttp("POST", "/pi-incognito", sendBody("anthropic/claude-sonnet-example"));
    expect(await response.json()).toEqual({ reply: "violet" });
    expect(response.headers.get("cache-control")).toBe("no-store");
    const [file, args] = mocks.spawn.mock.calls[0];
    expect(file).toBe("pi");
    expect(args).toEqual(expect.arrayContaining(["--no-session", "--no-tools", "--no-context-files", "anthropic/claude-sonnet-example", "off"]));
    expect(args).not.toContain(JSON.stringify(messages));
    expect(packets).toContainEqual({ type: "prompt", message: JSON.stringify(messages) });
    expect(child.kill).toHaveBeenCalled();
    expect(harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(0);
  } finally {
    await harness.lifecycle.dispose();
  }
});

it("refuses to send a transcript if Pi falls back to a different model", async () => {
  const { bb, harness } = createFakePluginHost({ pluginId: PLUGIN_ID });
  registerPiIncognito(bb);
  const { packets } = fakePi({ provider: "openai", id: "alternate" });
  try {
    const response = await harness.behavior.fetchHttp("POST", "/pi-incognito", sendBody("openai/requested"));
    expect(response.status).toBe(503);
    expect(packets).toEqual([{ type: "get_state" }]);
  } finally {
    await harness.lifecycle.dispose();
  }
});

it("streams only assistant text and finishes with the canonical reply", async () => {
  const { bb, harness } = createFakePluginHost({ pluginId: PLUGIN_ID });
  registerPiIncognito(bb);
  const { child } = fakePi({ provider: "openai", id: "example" });
  const deltas: string[] = [];
  try {
    const response = await harness.behavior.fetchHttp("POST", "/pi-incognito", sendBody("openai/example", PI_STREAM_TYPE));
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toContain(PI_STREAM_TYPE);
    expect(await readPiReply(response, (delta) => deltas.push(delta))).toBe("violet");
    expect(deltas).toEqual(["вио", "лет"]);
    expect(child.kill).toHaveBeenCalled();
  } finally {
    await harness.lifecycle.dispose();
  }
});

it("terminates a temporary Pi process when the reply stream is canceled", async () => {
  const { bb, harness } = createFakePluginHost({ pluginId: PLUGIN_ID });
  registerPiIncognito(bb);
  const { child } = fakePi({ provider: "openai", id: "example" }, { holdOpen: true });
  try {
    const response = await harness.behavior.fetchHttp("POST", "/pi-incognito", sendBody("openai/example", PI_STREAM_TYPE));
    const reader = response.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('"delta"');
    await reader.cancel();
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
  } finally {
    child.stdout.end();
    await harness.lifecycle.dispose();
  }
});

const imageData = (bytes: number) => Buffer.alloc(bytes, 7).toString("base64");

function imageBody(model: string) {
  return {
    headers: { "Content-Type": "application/json", Accept: PI_STREAM_TYPE },
    body: JSON.stringify({
      model,
      reasoningLevel: "low",
      messages: [{ role: "user", content: "Что на фото?", images: [{ mimeType: "image/png", data: imageData(1_500_000) }] }],
    }),
  };
}

it("sends images to a model that accepts them, surviving Pi's multi-megabyte echo line", async () => {
  const { bb, harness } = createFakePluginHost({ pluginId: PLUGIN_ID });
  registerPiIncognito(bb);
  const { packets } = fakePi({ provider: "openai", id: "vision", input: ["text", "image"] });
  try {
    const response = await harness.behavior.fetchHttp("POST", "/pi-incognito", imageBody("openai/vision"));
    expect(await readPiReply(response, () => {})).toBe("violet");
    const prompt = packets.find((packet) => packet.type === "prompt");
    expect(prompt).toMatchObject({
      message: JSON.stringify([{ role: "user", content: "Что на фото?", attachedImages: [1] }]),
      images: [{ type: "image", mimeType: "image/png", data: imageData(1_500_000) }],
    });
  } finally {
    await harness.lifecycle.dispose();
  }
});

it("refuses images for a text-only model instead of dropping them", async () => {
  const { bb, harness } = createFakePluginHost({ pluginId: PLUGIN_ID });
  registerPiIncognito(bb);
  const { packets } = fakePi({ provider: "openai", id: "text", input: ["text"] });
  try {
    const response = await harness.behavior.fetchHttp("POST", "/pi-incognito", imageBody("openai/text"));
    await expect(readPiReply(response, () => {})).rejects.toThrow("не принимает изображения");
    expect(packets).toEqual([{ type: "get_state" }]);
  } finally {
    await harness.lifecycle.dispose();
  }
});

it("rejects unsupported image types before starting Pi", async () => {
  const { bb, harness } = createFakePluginHost({ pluginId: PLUGIN_ID });
  registerPiIncognito(bb);
  try {
    const response = await harness.behavior.fetchHttp("POST", "/pi-incognito", {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "openai/vision", reasoningLevel: "low", messages: [{ role: "user", content: "x", images: [{ mimeType: "image/svg+xml", data: "PHN2Zz4=" }] }] }),
    });
    expect(response.status).toBe(400);
    expect(mocks.spawn).not.toHaveBeenCalled();
  } finally {
    await harness.lifecycle.dispose();
  }
});

it("numbers earlier images so a follow-up can refer to them", () => {
  const image = { mimeType: "image/png" as const, data: "AAAA" };
  expect(piPrompt([
    { role: "user", content: "a", images: [image, image] },
    { role: "assistant", content: "ok" },
    { role: "user", content: "b", images: [image] },
  ])).toEqual({
    message: JSON.stringify([
      { role: "user", content: "a", attachedImages: [1, 2] },
      { role: "assistant", content: "ok" },
      { role: "user", content: "b", attachedImages: [3] },
    ]),
    images: [{ type: "image", ...image }, { type: "image", ...image }, { type: "image", ...image }],
  });
});

it("reassembles a JSONL line split across many chunks, within the derived limit only", async () => {
  const line = JSON.stringify({ type: "message_start", data: "x".repeat(1_200_000) }) + "\n";
  async function* chunks() {
    for (let offset = 0; offset < line.length; offset += 65_536) yield line.slice(offset, offset + 65_536);
    yield JSON.stringify({ type: "agent_settled" }) + "\n";
  }
  const events = [];
  for await (const event of rpcEvents(chunks(), () => 3_000_000)) events.push(event.type);
  expect(events).toEqual(["message_start", "agent_settled"]);
  await expect(async () => {
    for await (const _event of rpcEvents(chunks(), () => 1_000_000)) { /* drain */ }
  }).rejects.toThrow("Incomplete Pi response");
});
