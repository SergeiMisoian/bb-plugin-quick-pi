import { PLUGIN_ID } from "../../shared/plugin-id.js";
/**
 * The Quick Pi shortcut as BB's keymap defines it. BB does not run plugin
 * commands while a modal is open, and Quick Pi's own overlay is a modal, so
 * the overlay closes itself on the same chord. It reads the person's binding
 * from BB's keyboard overrides instead of assuming the default.
 */

export const PI_QUICK_COMMAND = `plugin:${PLUGIN_ID}/pi-quick`;

export interface QuickShortcut {
  key: string;
  mod?: boolean;
  meta?: boolean;
  control?: boolean;
  alt?: boolean;
  shift?: boolean;
}

export type QuickPlatform = "mac" | "windows" | "linux";

export interface KeybindingOverride {
  command: string;
  platform?: QuickPlatform;
  shortcut: QuickShortcut | null;
}

export function currentPlatform(): QuickPlatform {
  const name = typeof navigator === "undefined" ? "" : navigator.platform || navigator.userAgent;
  if (/Mac|iPhone|iPad/i.test(name)) return "mac";
  // Not a bare "win": "darwin" contains it.
  if (/Windows|Win32|Win64/i.test(name)) return "windows";
  return "linux";
}

/**
 * The binding in effect: an override for this platform wins over a general
 * one; an override of `null` means the person turned the shortcut off; with no
 * override the command's default applies.
 */
export function effectiveQuickShortcut(
  overrides: readonly KeybindingOverride[] | undefined,
  platform: QuickPlatform,
  fallback: QuickShortcut,
): QuickShortcut | null {
  const own = (overrides ?? []).filter((override) => override.command === PI_QUICK_COMMAND);
  const chosen = own.find((override) => override.platform === platform) ?? own.find((override) => !override.platform);
  return chosen ? chosen.shortcut : fallback;
}

/**
 * Exact modifiers; `mod` is Command on macOS and Control elsewhere. Letters and
 * digits compare by physical key (`code`), because Option changes `key` on
 * macOS (Option+P types "π").
 */
export function matchesShortcut(
  event: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
  shortcut: QuickShortcut,
  platform: QuickPlatform,
): boolean {
  const meta = Boolean(shortcut.meta) || (platform === "mac" && Boolean(shortcut.mod));
  const control = Boolean(shortcut.control) || (platform !== "mac" && Boolean(shortcut.mod));
  if (event.metaKey !== meta || event.ctrlKey !== control) return false;
  if (event.altKey !== Boolean(shortcut.alt) || event.shiftKey !== Boolean(shortcut.shift)) return false;
  const key = shortcut.key;
  if (/^[a-z]$/i.test(key)) return event.code === "Key" + key.toUpperCase();
  if (/^[0-9]$/.test(key)) return event.code === "Digit" + key;
  return event.key.toLowerCase() === key.toLowerCase();
}
