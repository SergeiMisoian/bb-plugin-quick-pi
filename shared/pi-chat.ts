export const DEFAULT_PI_CHAT_MODEL = "openai/gpt-6.2-sol";
/** Legacy temporary route kept so old links still open a temporary chat. */
export const PI_INCOGNITO_PATH = "incognito";
/** Explicit saving draft: `saved/<reasoning>/<model>`. */
export const PI_SAVED_PATH = "saved";
/** Quick Pi page (starts temporary), also the URL an optional macOS launcher opens. */
export const PI_QUICK_PATH = "quick";
export const PI_INCOGNITO_API_PATH = "/pi-incognito";
export const PI_STREAM_TYPE = "application/x-ndjson";
export const PI_REASONING_LEVELS = ["none", "off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

/** Image formats Pi's `ImageContent` accepts and that every vision model handles. */
export const PI_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
export type PiImageType = (typeof PI_IMAGE_TYPES)[number];
export const PI_IMAGE_MAX_BYTES = 4 * 1024 * 1024;
export const PI_IMAGES_PER_MESSAGE = 4;
/** Earlier images are resent with each turn, so the whole conversation is capped. */
export const PI_IMAGES_PER_CHAT = 8;
export const PI_IMAGE_TOTAL_BYTES = 16 * 1024 * 1024;

export interface PiImage {
  mimeType: PiImageType;
  /** Base64 without a data: prefix. */
  data: string;
}

export interface PiChatMessage {
  role: "user" | "assistant";
  content: string;
  images?: PiImage[];
}

export type PiReplyEvent =
  | { type: "delta"; text: string }
  | { type: "done"; text: string }
  | { type: "error"; message: string };

export function base64Bytes(data: string) {
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return Math.floor((data.length * 3) / 4) - padding;
}
