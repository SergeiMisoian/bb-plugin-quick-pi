/**
 * The plugin id BB derives from the package name `bb-plugin-quick-pi`. It
 * namespaces the plugin's HTTP route, nav panel, command and the
 * `data-bb-plugin` attribute BB scopes this plugin's styles to, so every
 * occurrence reads it from here. The macOS launcher repeats it in Swift.
 */
export const PLUGIN_ID = "quick-pi";

/**
 * Plugins whose saved Pi chats this history also lists. `project-folders`
 * shipped Quick Pi before this package; its chats stay readable here without
 * being rewritten.
 */
export const PI_CHAT_ORIGIN_PLUGIN_IDS = [PLUGIN_ID, "project-folders"] as const;
