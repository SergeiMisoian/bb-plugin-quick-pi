import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { PI_CHAT_ORIGIN_PLUGIN_IDS } from "../../shared/plugin-id.js";

export type SidebarThread = PluginSidebarThread;

/** What Pi's history and a saved chat read from a thread, from either list. */
export type PiChatThread = Pick<PluginSidebarThread, "id" | "projectId" | "displayTitle" | "isArchived" | "updatedAt" | "status">;

export const PI_PROVIDER_ID = "pi";

/**
 * A saved Pi chat is a Pi provider thread this plugin (or the plugin Quick Pi
 * came from) spawned. Pi threads people start elsewhere in BB, and Pi threads
 * other plugins spawn, belong to BB's own list, not Pi history.
 */
export function isPiChat(thread: { providerId: string; originPluginId: string | null }): boolean {
  return thread.providerId === PI_PROVIDER_ID
    && thread.originPluginId !== null
    && (PI_CHAT_ORIGIN_PLUGIN_IDS as readonly string[]).includes(thread.originPluginId);
}
