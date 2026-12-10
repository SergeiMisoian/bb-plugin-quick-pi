import { definePluginApp } from "@get-bb/plugin-sdk/app";
import { PiChatPage, PiHistorySidebar } from "./app/pi/PiChats.js";
import { PI_QUICK_SHORTCUT, PiQuickOverlay, toggleQuickPi } from "./app/pi/PiQuick.js";
import { PI_ICON_NAME, PiMark } from "./app/pi/pi-icons.js";

export default definePluginApp((app) => {
  // The rail draws the manifest's ./assets/icon.svg; the registered name keeps
  // the same π for surfaces that resolve a panel's icon name.
  app.experimental_icons.register({ name: PI_ICON_NAME, component: PiMark });
  app.commands.register({
    id: "pi-quick",
    title: "Pi: быстрый вопрос (временный чат)",
    defaultShortcut: PI_QUICK_SHORTCUT,
    // Same shortcut opens and closes Quick Pi (still rebindable in BB's keyboard settings).
    run: () => toggleQuickPi(),
  });
  app.slots.experimental_appOverlay({ id: "pi-quick", component: PiQuickOverlay });
  app.slots.navPanel({
    id: "pi",
    title: "Pi",
    icon: PI_ICON_NAME,
    path: "pi",
    component: PiChatPage,
    experimental_sidebar: PiHistorySidebar,
  });
});
