import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { registerPiIncognito } from "./server/pi-incognito.js";

/** Temporary Pi chats: one streaming HTTP route, no storage, no tools. */
export default function quickPiPlugin(bb: BbPluginApi) {
  registerPiIncognito(bb);
}
