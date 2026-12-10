import { PLUGIN_ID } from "../../shared/plugin-id.js";
import { PI_INCOGNITO_API_PATH, PI_STREAM_TYPE, type PiChatMessage, type PiReplyEvent } from "../../shared/pi-chat.js";

const missingReply = "Не удалось получить ответ Pi. Попробуй ещё раз.";
const networkFailure = "Нет связи с BB. Проверь соединение и отправь сообщение ещё раз.";

/** A temporary-chat message as the UI keeps it; `stopped` marks an answer the user interrupted. */
export interface PiTranscriptMessage extends PiChatMessage {
  stopped?: boolean;
  /** Object URLs for image previews; never sent. */
  previews?: string[];
}

/** The server accepts only role/content/images, so UI-only fields never leave the browser. */
export function toPiTurnMessages(messages: readonly PiTranscriptMessage[]): PiChatMessage[] {
  return messages.map(({ role, content, images }) => (images?.length ? { role, content, images } : { role, content }));
}

function parseEvent(line: string): PiReplyEvent {
  let event: unknown;
  try {
    event = JSON.parse(line);
  } catch {
    throw new Error(missingReply);
  }
  const { type, text, message } = (event ?? {}) as Record<string, unknown>;
  if ((type === "delta" || type === "done") && typeof text === "string") return { type, text };
  if (type === "error" && typeof message === "string") return { type, message };
  throw new Error(missingReply);
}

export async function readPiReply(response: Response, onDelta: (text: string) => void): Promise<string> {
  if (!response.ok || !response.body || !response.headers.get("Content-Type")?.includes(PI_STREAM_TYPE)) {
    const result = await response.json().catch(() => null);
    if (response.ok && typeof result?.reply === "string") return result.reply;
    throw new Error(typeof result?.error === "string" ? result.error : missingReply);
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) throw new Error(missingReply);
      buffer += value;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line) continue;
        const event = parseEvent(line);
        switch (event.type) {
          case "delta":
            onDelta(event.text);
            break;
          case "done":
            return event.text;
          case "error":
            throw new Error(event.message);
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function requestPiReply(
  turn: { model: string; reasoningLevel: string; messages: readonly PiTranscriptMessage[] },
  signal: AbortSignal,
  onDelta: (text: string) => void,
): Promise<string> {
  let response: Response;
  try {
    response = await fetch(`/api/v1/plugins/${PLUGIN_ID}/http${PI_INCOGNITO_API_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: PI_STREAM_TYPE },
      body: JSON.stringify({ ...turn, messages: toPiTurnMessages(turn.messages) }),
      cache: "no-store",
      signal,
    });
  } catch (failure) {
    // Browsers report a dropped connection as an English TypeError; keep the UI in Russian.
    if (signal.aborted) throw failure;
    throw new Error(networkFailure);
  }
  try {
    return await readPiReply(response, onDelta);
  } catch (failure) {
    if (signal.aborted || (failure instanceof Error && !(failure instanceof TypeError))) throw failure;
    throw new Error(networkFailure);
  }
}
