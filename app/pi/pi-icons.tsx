import type { ReactNode } from "react";
import { PLUGIN_ID } from "../../shared/plugin-id.js";

/**
 * Pi draws its own glyphs instead of relying on host icon names: BB resolves
 * unknown names (for example "Glasses") to a lightning fallback. The rail
 * draws the manifest's assets/icon.svg, the same π. Paths follow Lucide
 * (ISC); the π mark is original.
 */
function Glyph({ name, className, children }: { name: string; className?: string; children: ReactNode }) {
  return (
    <svg
      data-pi-icon={name}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className ?? "size-4 shrink-0"}
    >
      {children}
    </svg>
  );
}

type GlyphProps = { className?: string };

/** App-wide icon name for the π mark (registered in app.tsx). */
export const PI_ICON_NAME = `${PLUGIN_ID}-pi`;

export function PiMark({ className }: GlyphProps) {
  return (
    <Glyph name="pi" className={className}>
      <path d="M4.5 7.5h15" />
      <path d="M9.5 7.5v6.25c0 1.75-.75 3-2.25 3.75" />
      <path d="M14.5 7.5v7.75c0 1.15.65 1.75 1.65 1.75.75 0 1.3-.3 1.85-.85" />
    </Glyph>
  );
}

/** Temporary mode: not kept in history. */
export function TemporaryIcon({ className }: GlyphProps) {
  return (
    <Glyph name="temporary" className={className}>
      <path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" />
      <path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />
      <path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />
      <path d="m2 2 20 20" />
    </Glyph>
  );
}

/** Saving mode: the chat goes into Pi history. */
export function SavedIcon({ className }: GlyphProps) {
  return (
    <Glyph name="saved" className={className}>
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l4 2" />
    </Glyph>
  );
}

export function NewChatIcon({ className }: GlyphProps) {
  return (
    <Glyph name="new-chat" className={className}>
      <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z" />
    </Glyph>
  );
}

export function AttachIcon({ className }: GlyphProps) {
  return (
    <Glyph name="attach" className={className}>
      <path d="m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551" />
    </Glyph>
  );
}

export function ImageIcon({ className }: GlyphProps) {
  return (
    <Glyph name="image" className={className}>
      <rect width="18" height="18" x="3" y="3" rx="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
    </Glyph>
  );
}

export function SendIcon({ className }: GlyphProps) {
  return (
    <Glyph name="send" className={className}>
      <path d="m5 12 7-7 7 7" />
      <path d="M12 19V5" />
    </Glyph>
  );
}

export function StopIcon({ className }: GlyphProps) {
  return (
    <Glyph name="stop" className={className}>
      <rect width="10" height="10" x="7" y="7" rx="1.5" fill="currentColor" stroke="none" />
    </Glyph>
  );
}

export function CloseIcon({ className }: GlyphProps) {
  return (
    <Glyph name="close" className={className}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </Glyph>
  );
}

export function ExpandIcon({ className }: GlyphProps) {
  return (
    <Glyph name="expand" className={className}>
      <path d="M15 3h6v6" />
      <path d="m21 3-7 7" />
      <path d="m3 21 7-7" />
      <path d="M9 21H3v-6" />
    </Glyph>
  );
}

export function CopyIcon({ className }: GlyphProps) {
  return (
    <Glyph name="copy" className={className}>
      <rect width="14" height="14" x="8" y="8" rx="2" />
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </Glyph>
  );
}

export function CheckIcon({ className }: GlyphProps) {
  return (
    <Glyph name="check" className={className}>
      <path d="M20 6 9 17l-5-5" />
    </Glyph>
  );
}

export function SearchIcon({ className }: GlyphProps) {
  return (
    <Glyph name="search" className={className}>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </Glyph>
  );
}
