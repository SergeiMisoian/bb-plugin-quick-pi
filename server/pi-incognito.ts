import { spawn } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  base64Bytes,
  PI_IMAGE_MAX_BYTES,
  PI_IMAGE_TOTAL_BYTES,
  PI_IMAGE_TYPES,
  PI_IMAGES_PER_CHAT,
  PI_IMAGES_PER_MESSAGE,
  PI_INCOGNITO_API_PATH,
  PI_REASONING_LEVELS,
  PI_STREAM_TYPE,
  type PiImage,
  type PiReplyEvent,
} from "../shared/pi-chat.js";

const imageSchema = z.object({
  mimeType: z.enum(PI_IMAGE_TYPES),
  data: z.string().min(4).max(Math.ceil(PI_IMAGE_MAX_BYTES / 3) * 4).regex(/^[A-Za-z0-9+/]+={0,2}$/),
}).strict();

const turnSchema = z.object({
  model: z.string().max(256).regex(/^[\w.-]+\/[\w.:/+@-]+$/),
  reasoningLevel: z.enum(PI_REASONING_LEVELS),
  messages: z.array(z.object({
    role: z.enum(["user", "assistant"]),
    content: z.string().max(128_000),
    images: z.array(imageSchema).min(1).max(PI_IMAGES_PER_MESSAGE).optional(),
  }).strict().refine((message) =>
    message.role === "user" ? message.content.trim().length > 0 || Boolean(message.images) : message.content.length > 0 && !message.images,
  )).min(1).max(200),
}).strict().refine(({ messages }) => {
  const images = messages.flatMap((message) => message.images ?? []);
  return messages.at(-1)?.role === "user"
    && messages.reduce((length, message) => length + message.content.length, 0) <= 256_000
    && images.length <= PI_IMAGES_PER_CHAT
    && images.reduce((bytes, image) => bytes + base64Bytes(image.data), 0) <= PI_IMAGE_TOTAL_BYTES;
});

type PiTurn = z.infer<typeof turnSchema>;
const rpcEventSchema = z.object({
  type: z.string(),
  command: z.string().optional(),
  success: z.boolean().optional(),
  aborted: z.boolean().optional(),
  data: z.unknown().optional(),
  assistantMessageEvent: z.unknown().optional(),
});
const stateSchema = z.object({
  model: z.object({ provider: z.string(), id: z.string(), input: z.array(z.string()).optional() }),
  sessionFile: z.null().optional(),
});
const replySchema = z.object({ text: z.string().min(1).max(128_000) });

const textDeltaSchema = z.object({ type: z.literal("text_delta"), delta: z.string().max(128_000) });

class PiModelUnavailable extends Error {}
class PiImagesUnsupported extends Error {}

/**
 * Pi takes one prompt with one image list, so earlier images are resent and
 * each message names its images by their 1-based place in that list.
 */
export function piPrompt(messages: PiTurn["messages"]): { message: string; images: (PiImage & { type: "image" })[] } {
  const images: (PiImage & { type: "image" })[] = [];
  const transcript = messages.map(({ role, content, images: attached }) => {
    if (!attached) return { role, content };
    const numbers = attached.map((image) => images.push({ type: "image", ...image }));
    return { role, content, attachedImages: numbers };
  });
  return { message: JSON.stringify(transcript), images };
}

/**
 * Pi echoes the user message (images included) in message_start/message_end,
 * so one JSONL line can be as large as the prompt. Bound it by what we sent:
 * base64 passes through as-is, text may grow up to 6× from JSON escaping.
 */
export function rpcLineLimit(prompt: { message: string; images: readonly { data: string }[] }) {
  const imageChars = prompt.images.reduce((total, image) => total + image.data.length, 0);
  return 1_000_000 + 2 * imageChars + 6 * prompt.message.length;
}

export async function* rpcEvents(stdout: AsyncIterable<string>, lineLimit = () => 1_000_000) {
  // Collect chunks of an unfinished line and only join them at a newline, so a
  // multi-megabyte echo is not rescanned on every chunk.
  let parts: string[] = [];
  let partLength = 0;
  for await (const chunk of stdout) {
    let start = 0;
    let newline = chunk.indexOf("\n");
    while (newline !== -1) {
      parts.push(chunk.slice(start, newline));
      const line = parts.join("");
      parts = [];
      partLength = 0;
      if (line.trim()) yield rpcEventSchema.parse(JSON.parse(line));
      start = newline + 1;
      newline = chunk.indexOf("\n", start);
    }
    if (start < chunk.length) {
      parts.push(chunk.slice(start));
      partLength += chunk.length - start;
      if (partLength > lineLimit()) throw new Error("Incomplete Pi response");
    }
  }
}

async function requestPiReply(turn: PiTurn, signal: AbortSignal, onDelta?: (text: string) => void): Promise<string> {
  signal.throwIfAborted();
  const env = { ...process.env, PATH: [join(homedir(), ".local", "bin"), process.env.PATH].filter(Boolean).join(delimiter) };
  const child = spawn("pi", [
    "--mode", "rpc", "--no-session", "--no-tools", "--no-extensions", "--no-mcp", "--no-skills",
    "--no-context-files", "--no-prompt-templates", "--no-approve",
    "--model", turn.model, "--thinking", turn.reasoningLevel === "none" ? "off" : turn.reasoningLevel,
    "--system-prompt", "You are a text assistant. The user supplies a JSON array of messages for the current conversation. Answer the final user message directly, using any preceding messages as context. A message's attachedImages lists the 1-based positions of its images among the attached images.",
  ], { cwd: tmpdir(), env, stdio: ["pipe", "pipe", "ignore"] });
  const stop = () => child.kill("SIGKILL");
  child.on("error", () => {});
  child.stdin.on("error", () => {});
  child.stdout.setEncoding("utf8");
  signal.addEventListener("abort", stop, { once: true });
  const send = (packet: object) => child.stdin.write(JSON.stringify(packet) + "\n");

  try {
    if (signal.aborted) stop();
    let phase: "state" | "prompt" | "reply" = "state";
    let streamedLength = 0;
    let lineLimit = 1_000_000;
    send({ type: "get_state" });
    for await (const event of rpcEvents(child.stdout, () => lineLimit)) {
      if (event.type === "response" && !event.success) throw new Error("Pi rejected an RPC command");
      if (phase === "state" && event.command === "get_state") {
        const state = stateSchema.safeParse(event.data);
        // Pi can fall back to a different model at startup. Never send to it.
        if (!state.success || state.data.model.provider + "/" + state.data.model.id !== turn.model) throw new PiModelUnavailable();
        const prompt = piPrompt(turn.messages);
        // Only models that declare image input receive images; never drop them silently.
        if (prompt.images.length > 0 && !state.data.model.input?.includes("image")) throw new PiImagesUnsupported();
        phase = "prompt";
        lineLimit = rpcLineLimit(prompt);
        send(prompt.images.length > 0 ? { type: "prompt", ...prompt } : { type: "prompt", message: prompt.message });
      } else if (phase === "prompt" && event.type === "message_update" && onDelta) {
        const delta = textDeltaSchema.safeParse(event.assistantMessageEvent);
        if (delta.success) {
          streamedLength += delta.data.delta.length;
          if (streamedLength > 128_000) throw new Error("Pi response is too large");
          onDelta(delta.data.delta);
        }
      } else if (phase === "prompt" && event.type === "agent_settled") {
        if (event.aborted) throw new Error("The Pi request was aborted");
        phase = "reply";
        send({ type: "get_last_assistant_text" });
      } else if (phase === "reply" && event.command === "get_last_assistant_text") {
        return replySchema.parse(event.data).text;
      }
    }
    throw new Error("Pi exited without a response");
  } finally {
    signal.removeEventListener("abort", stop);
    child.stdin.end();
    stop();
  }
}

function piReplyError(error: unknown) {
  if (error instanceof PiModelUnavailable) return "Выбранная модель сейчас недоступна в Pi. Попробуй другую модель.";
  if (error instanceof PiImagesUnsupported) return "Выбранная модель не принимает изображения. Выбери модель с поддержкой изображений или убери их.";
  return "Pi не получил ответ от выбранной модели. Попробуй отправить сообщение ещё раз.";
}

function streamPiReply(turn: PiTurn, signal: AbortSignal) {
  const cancellation = new AbortController();
  const requestSignal = AbortSignal.any([signal, cancellation.signal]);
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      function send(event: PiReplyEvent) {
        if (!cancellation.signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      }
      try {
        const reply = await requestPiReply(turn, requestSignal, (text) => send({ type: "delta", text }));
        send({ type: "done", text: reply });
      } catch (error) {
        send({ type: "error", message: piReplyError(error) });
      } finally {
        if (!cancellation.signal.aborted) controller.close();
      }
    },
    cancel() {
      cancellation.abort();
    },
  });
}

export function registerPiIncognito(bb: BbPluginApi) {
  bb.http.route("POST", PI_INCOGNITO_API_PATH, async (ctx) => {
    ctx.header("Cache-Control", "no-store");
    const input = turnSchema.safeParse(await ctx.req.json().catch(() => null));
    if (!input.success) return ctx.json({ error: "Проверь модель, длину сообщения и изображения (PNG, JPEG, GIF или WebP до 4 МБ)." }, 400);
    const signal = AbortSignal.any([ctx.req.raw.signal, AbortSignal.timeout(90_000)]);
    if (ctx.req.header("Accept") === PI_STREAM_TYPE) {
      return ctx.body(streamPiReply(input.data, signal), 200, {
        "Content-Type": PI_STREAM_TYPE + "; charset=utf-8",
      });
    }
    try {
      return ctx.json({ reply: await requestPiReply(input.data, signal) });
    } catch (error) {
      return ctx.json({ error: piReplyError(error) }, error instanceof PiModelUnavailable ? 503 : error instanceof PiImagesUnsupported ? 422 : 502);
    }
  });
}
