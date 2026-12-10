// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { useSdk } from "@get-bb/plugin-sdk/app";
import { PLUGIN_ID } from "../../shared/plugin-id.js";
import { makeSidebarThread } from "./test-fixtures.js";

const app = await loadPluginApp(() => import("../../app.js"));
const piPanel = app.navPanels.find((panel) => panel.id === "pi");
const piSidebar = piPanel?.experimental_sidebar;
if (!piPanel || !piSidebar) throw new Error("Missing Pi panel or its history sidebar");

afterEach(cleanup);

const personal = { id: "personal", name: "Personal", isPersonal: true, href: "/projects/personal", settingsHref: "/projects/personal/settings" };

function renderPi(subPath = "") {
  return renderSlot({ component: piPanel!.component }, { subPath }, {
    pluginId: PLUGIN_ID,
    sidebarThreads: { projects: [personal], threads: [] },
  });
}

it("brands the plugin with the π icon so BB's own rail draws it, without replacing BB navigation", () => {
  const manifest = JSON.parse(readFileSync(resolve(process.cwd(), "package.json"), "utf8")) as { name: string; bb: { branding: { icon: string } } };
  expect(manifest.name).toBe("bb-plugin-" + PLUGIN_ID);
  expect(manifest.bb.branding.icon).toBe("./assets/icon.svg");
  const svg = readFileSync(resolve(process.cwd(), "assets/icon.svg"), "utf8");
  expect(svg).toMatch(/^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  expect(svg).not.toMatch(/<script|<style|href=|on\w+=/i);
  expect(app.experimentalSidebarNavigations).toHaveLength(0);
  expect(app.threadLists).toHaveLength(0);
  expect(piPanel!.path).toBe("pi");
  expect(app.icons.map((icon) => icon.name)).toContain(piPanel!.icon);
});

it("registers Quick Pi as a rebindable ⌥⌘P command with an app overlay", () => {
  const actions = (app as unknown as { commandPaletteActions: { id: string; defaultShortcut: unknown }[] }).commandPaletteActions;
  expect(actions.find((action) => action.id === "pi-quick")?.defaultShortcut).toMatchObject({ key: "p", mod: true, alt: true });
  expect(app.appOverlays.map((overlay) => overlay.id)).toContain("pi-quick");
});

it("opens a new Pi chat as temporary and keeps the draft across the mode switch", () => {
  const slot = renderPi("");
  const view = within(slot.container);
  const temporary = view.getByRole("radio", { name: "Временный" });
  expect(temporary.getAttribute("aria-checked")).toBe("true");
  expect(temporary.querySelector('svg[data-pi-icon="temporary"]')).toBeTruthy();
  expect(slot.container.querySelector('[data-pi-composer="temporary"]')).toBeTruthy();
  expect(view.getByText(/не сохраняется в истории BB/)).toBeTruthy();

  const input = () => view.getByRole<HTMLTextAreaElement>("textbox", { name: "Сообщение для Pi" });
  fireEvent.change(input(), { target: { value: "Черновик" } });
  fireEvent.click(view.getByRole("radio", { name: "Сохранять" }));
  expect(slot.container.querySelector('[data-pi-composer="saved"]')).toBeTruthy();
  expect(input().value).toBe("Черновик");
  expect(view.getByText("Чат сохранится в истории Pi.")).toBeTruthy();

  fireEvent.keyDown(view.getByRole("radio", { name: "Сохранять" }), { key: "ArrowLeft" });
  expect(view.getByRole("radio", { name: "Временный" }).getAttribute("aria-checked")).toBe("true");
  expect(input().value).toBe("Черновик");
  expect(slot.sdkCalls).toHaveLength(0);
  expect(slot.navigateCalls).toHaveLength(0);
});

it("uses the same paperclip attach control in temporary, saved and Quick Pi, named for what each takes", async () => {
  const attach = (root: HTMLElement) => root.querySelector<HTMLElement>("[data-pi-attach]")!;
  const slot = renderPi("");
  const view = within(slot.container);
  // Temporary: images only, said in the name and the description.
  const temporary = view.getByRole("button", { name: "Прикрепить изображения" });
  expect(temporary.querySelector('svg[data-pi-icon="attach"]')).toBeTruthy();
  expect(temporary.querySelector('svg[data-pi-icon="image"]')).toBeNull();
  expect(document.getElementById(temporary.getAttribute("aria-describedby")!)?.textContent).toMatch(/Только изображения/);
  expect(slot.container.querySelector<HTMLInputElement>('input[type="file"]')!.accept).toContain("image/png");

  // Saved: same glyph and place, any file.
  fireEvent.click(view.getByRole("radio", { name: "Сохранять" }));
  const saved = view.getByRole("button", { name: "Прикрепить файлы" });
  expect(saved.querySelector('svg[data-pi-icon="attach"]')).toBeTruthy();
  expect(attach(slot.container).dataset.piAttach).toBe("files");
  expect(slot.container.querySelector<HTMLInputElement>('input[type="file"]')!.accept).toBe("");
  // The attach control stays immediately before the model picker in both modes.
  expect(saved.parentElement?.nextElementSibling?.querySelector('[aria-label^="Модель Pi"]') ?? saved.nextElementSibling?.querySelector('[aria-label^="Модель Pi"]')).toBeTruthy();
  cleanup();

  // Quick Pi: the same control, images only.
  const overlay = app.appOverlays.find((entry) => entry.id === "pi-quick")!;
  renderSlot({ component: overlay.component }, {}, { pluginId: PLUGIN_ID });
  const command = (app as unknown as { commandPaletteActions: { id: string; run(): void }[] }).commandPaletteActions.find((action) => action.id === "pi-quick")!;
  act(() => command.run());
  const dialog = screen.getByRole("dialog", { name: "Быстрый Pi" });
  const quick = within(dialog).getByRole("button", { name: "Прикрепить изображения" });
  expect(quick.querySelector('svg[data-pi-icon="attach"]')).toBeTruthy();
  expect(within(dialog).queryByText("Изображение")).toBeNull();
  fireEvent.keyDown(within(dialog).getByRole("textbox", { name: "Сообщение для Pi" }), { key: "Escape" });
});

it("keeps focus on the mode switch and keeps every attachment across switches", async () => {
  const slot = renderPi("");
  const view = within(slot.container);
  const file = new File(["%PDF"], "report.pdf", { type: "application/pdf" });
  const image = new File([new Uint8Array(4)], "chart.png", { type: "image/png" });
  // A real click focuses the radio first.
  const press = (name: string) => { const radio = view.getByRole("radio", { name }); radio.focus(); fireEvent.click(radio); };
  press("Сохранять");
  // No focus jump into the field when switching.
  expect(document.activeElement).toBe(view.getByRole("radio", { name: "Сохранять" }));
  fireEvent.change(slot.container.querySelector('input[type="file"]')!, { target: { files: [file, image] } });
  expect(view.getByRole("button", { name: "Убрать report.pdf" })).toBeTruthy();

  // To temporary: the image comes along, the PDF is kept aside with an explanation.
  await act(async () => {
    press("Временный");
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(document.activeElement).toBe(view.getByRole("radio", { name: "Временный" }));
  expect(view.getByRole("button", { name: "Убрать chart.png" })).toBeTruthy();
  expect(view.queryByRole("button", { name: "Убрать report.pdf" })).toBeNull();
  expect(view.getByRole("alert").textContent).toMatch(/«report\.pdf» не помещаются во временный чат.*вернутся/);

  // Back to saved: nothing was lost.
  fireEvent.click(view.getByRole("radio", { name: "Сохранять" }));
  expect(view.getByRole("button", { name: "Убрать report.pdf" })).toBeTruthy();
  expect(view.getByRole("button", { name: "Убрать chart.png" })).toBeTruthy();
  expect(slot.sdkCalls).toHaveLength(0);
});

it("keeps images beyond the temporary limit, and unreadable ones, across a saved → temporary → saved round trip", async () => {
  const slot = renderPi("");
  const view = within(slot.container);
  const images = Array.from({ length: 6 }, (_, index) => new File([new Uint8Array(4)], `photo-${index + 1}.png`, { type: "image/png" }));
  // One valid image that cannot be read when the temporary chat takes it.
  const broken = new File([new Uint8Array(4)], "broken.png", { type: "image/png" });
  broken.arrayBuffer = () => Promise.reject(new Error("unreadable"));
  const pdf = new File(["%PDF"], "report.pdf", { type: "application/pdf" });
  const all = [broken, ...images, pdf];
  fireEvent.click(view.getByRole("radio", { name: "Сохранять" }));
  fireEvent.change(slot.container.querySelector('input[type="file"]')!, { target: { files: all } });
  const attached = () => view.getAllByRole("button", { name: /^Убрать / }).map((button) => button.getAttribute("aria-label")!.replace("Убрать ", "")).sort();
  expect(attached()).toEqual(all.map((file) => file.name).sort());

  await act(async () => {
    fireEvent.click(view.getByRole("radio", { name: "Временный" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  // The temporary message takes 4 images (minus the unreadable one); the rest are named as waiting.
  expect(attached()).toEqual(["photo-1.png", "photo-2.png", "photo-3.png"]);
  const notice = view.getByRole("alert").textContent ?? "";
  for (const name of ["broken.png", "photo-4.png", "photo-5.png", "photo-6.png", "report.pdf"]) expect(notice).toContain("«" + name + "»");
  expect(notice).toMatch(/до 4 изображений.*вернутся, если снова выбрать «Сохранять»/);

  // Back to saved: every file is there again, none uploaded.
  fireEvent.click(view.getByRole("radio", { name: "Сохранять" }));
  expect(attached()).toEqual(all.map((file) => file.name).sort());
  expect(slot.sdkCalls).toHaveLength(0);
});

it("opens Quick Pi from the command, closes on Escape and returns focus", async () => {
  const overlay = app.appOverlays.find((entry) => entry.id === "pi-quick")!;
  renderSlot({ component: overlay.component }, {}, { pluginId: PLUGIN_ID });
  const origin = document.createElement("button");
  origin.textContent = "origin";
  document.body.append(origin);
  origin.focus();
  const command = (app as unknown as { commandPaletteActions: { id: string; run(): void }[] }).commandPaletteActions.find((action) => action.id === "pi-quick")!;
  act(() => command.run());
  const dialog = screen.getByRole("dialog", { name: "Быстрый Pi" });
  // Portaled to <body>, yet still inside the plugin's CSS scope.
  expect(dialog.closest(`[data-bb-plugin="${PLUGIN_ID}"]`)).toBeTruthy();
  // Ask-first: one bar with the temporary promise and a visible close, no header yet.
  expect(within(dialog).getByRole("radio", { name: "Временный" }).getAttribute("aria-checked")).toBe("true");
  expect(within(dialog).queryByRole("banner")).toBeNull();
  expect(within(dialog).getByRole("button", { name: "Закрыть (Esc)" })).toBeTruthy();
  const input = within(dialog).getByRole<HTMLTextAreaElement>("textbox", { name: "Сообщение для Pi" });
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: "Секрет" } });
  fireEvent.keyDown(input, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  expect(document.activeElement).toBe(origin);

  act(() => command.run());
  const reopened = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Сообщение для Pi" });
  expect(reopened.value).toBe("");
  fireEvent.keyDown(reopened, { key: "Escape" });
  origin.remove();
});

it("closes Quick Pi on the next shortcut press, even from the model menu, and returns focus", async () => {
  const overlay = app.appOverlays.find((entry) => entry.id === "pi-quick")!;
  renderSlot({ component: overlay.component }, {}, {
    pluginId: PLUGIN_ID,
    sdk: { providers: { models: vi.fn(async () => ({ modelLoadError: null, providers: [], selectedOnlyModels: [], permissionCeiling: "accept-edits" as const, models: [] })) } },
  });
  const origin = document.createElement("button");
  document.body.append(origin);
  origin.focus();
  const command = (app as unknown as { commandPaletteActions: { id: string; run(): void }[] }).commandPaletteActions.find((action) => action.id === "pi-quick")!;
  const frame = () => act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  try {
    // Press 1 opens with the question field focused; press 2 closes and returns focus.
    act(() => command.run());
    const input = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Сообщение для Pi" });
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: "Черновик" } });
    act(() => command.run());
    expect(screen.queryByRole("dialog", { name: "Быстрый Pi" })).toBeNull();
    await frame();
    expect(document.activeElement).toBe(origin);

    // With the model menu open and its search focused, the shortcut still closes everything.
    act(() => command.run());
    const dialog = screen.getByRole("dialog", { name: "Быстрый Pi" });
    // A fresh opening: the earlier draft is gone.
    expect(within(dialog).getByRole<HTMLTextAreaElement>("textbox", { name: "Сообщение для Pi" }).value).toBe("");
    fireEvent.click(within(dialog).getByRole("button", { name: /^Модель Pi:/ }));
    expect(document.activeElement).toBe(screen.getByRole("searchbox", { name: "Поиск модели" }));
    act(() => command.run());
    expect(screen.queryByRole("dialog", { name: "Быстрый Pi" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Модели Pi" })).toBeNull();
    await frame();
    expect(document.activeElement).toBe(origin);
  } finally {
    origin.remove();
  }
});

function mountQuickOverlay(overrides: unknown[] | null) {
  const overlay = app.appOverlays.find((entry) => entry.id === "pi-quick")!;
  const config = vi.fn(async () => ({ keybindingOverrides: overrides ?? [] }));
  renderSlot({ component: overlay.component }, {}, {
    pluginId: PLUGIN_ID,
    sdk: {
      system: { config } as never,
      providers: { models: vi.fn(async () => ({ modelLoadError: null, providers: [], selectedOnlyModels: [], permissionCeiling: "accept-edits" as const, models: [] })) },
    },
  });
  const command = (app as unknown as { commandPaletteActions: { id: string; run(): void }[] }).commandPaletteActions.find((action) => action.id === "pi-quick")!;
  const open = async () => {
    act(() => command.run());
    // Let the keyboard settings load.
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    return screen.getByRole("dialog", { name: "Быстрый Pi" });
  };
  return { open, config };
}

// jsdom reports no macOS platform, so `mod` is Control here.
const chord = (code: string, modifiers: { ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean; shiftKey?: boolean }) =>
  ({ key: code.replace(/^Key/, "").toLowerCase(), code, ...modifiers });

it("closes the open overlay on the real shortcut keydown that BB does not deliver to modals", async () => {
  const { open } = mountQuickOverlay(null);
  const hostSaw = vi.fn();
  window.addEventListener("keydown", hostSaw);
  try {
    // From the focused question field.
    let dialog = await open();
    const input = within(dialog).getByRole("textbox", { name: "Сообщение для Pi" });
    expect(fireEvent.keyDown(input, chord("KeyP", { ctrlKey: true, altKey: true }))).toBe(false);
    expect(screen.queryByRole("dialog", { name: "Быстрый Pi" })).toBeNull();
    // Consumed: BB's own handlers never see it, so it cannot reopen.
    expect(hostSaw).not.toHaveBeenCalled();

    // From a non-editable control inside the overlay.
    dialog = await open();
    fireEvent.keyDown(within(dialog).getByRole("button", { name: "Прикрепить изображения" }), chord("KeyP", { ctrlKey: true, altKey: true }));
    expect(screen.queryByRole("dialog", { name: "Быстрый Pi" })).toBeNull();

    // From the model menu's search, portaled outside the dialog.
    dialog = await open();
    fireEvent.click(within(dialog).getByRole("button", { name: /^Модель Pi:/ }));
    const search = screen.getByRole("searchbox", { name: "Поиск модели" });
    fireEvent.keyDown(search, chord("KeyP", { ctrlKey: true, altKey: true }));
    expect(screen.queryByRole("dialog", { name: "Быстрый Pi" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Модели Pi" })).toBeNull();

    // Other keys still reach BB; a near miss (extra Shift) is not the shortcut.
    dialog = await open();
    const field = within(dialog).getByRole("textbox", { name: "Сообщение для Pi" });
    expect(fireEvent.keyDown(field, chord("KeyP", { ctrlKey: true, altKey: true, shiftKey: true }))).toBe(true);
    expect(fireEvent.keyDown(field, chord("KeyK", { ctrlKey: true }))).toBe(true);
    expect(hostSaw).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("dialog", { name: "Быстрый Pi" })).toBeTruthy();
    fireEvent.keyDown(field, { key: "Escape" });
  } finally {
    window.removeEventListener("keydown", hostSaw);
  }
});

it("follows the person's rebinding, platform override and disabled shortcut from BB's keyboard settings", async () => {
  const { PI_QUICK_COMMAND } = await import("./quick-shortcut.js");
  const shortcut = (key: string, extra: Record<string, boolean> = {}) =>
    ({ key, mod: false, meta: false, control: false, alt: false, shift: false, ...extra });

  // Rebound to Mod+K: the old chord no longer closes, the new one does.
  const rebound = mountQuickOverlay([{ command: PI_QUICK_COMMAND, shortcut: shortcut("k", { mod: true }) }]);
  let dialog = await rebound.open();
  let input = within(dialog).getByRole("textbox", { name: "Сообщение для Pi" });
  expect(fireEvent.keyDown(input, chord("KeyP", { ctrlKey: true, altKey: true }))).toBe(true);
  expect(screen.getByRole("dialog", { name: "Быстрый Pi" })).toBeTruthy();
  fireEvent.keyDown(input, chord("KeyK", { ctrlKey: true }));
  expect(screen.queryByRole("dialog", { name: "Быстрый Pi" })).toBeNull();
  cleanup();

  // A platform-specific null turns it off here, over a general binding.
  const disabled = mountQuickOverlay([
    { command: PI_QUICK_COMMAND, shortcut: shortcut("k", { mod: true }) },
    { command: PI_QUICK_COMMAND, platform: "linux", shortcut: null },
  ]);
  dialog = await disabled.open();
  input = within(dialog).getByRole("textbox", { name: "Сообщение для Pi" });
  fireEvent.keyDown(input, chord("KeyK", { ctrlKey: true }));
  fireEvent.keyDown(input, chord("KeyP", { ctrlKey: true, altKey: true }));
  expect(screen.getByRole("dialog", { name: "Быстрый Pi" })).toBeTruthy();
  fireEvent.keyDown(input, { key: "Escape" });
});

it("matches the default chord on macOS, where Option+P types π", async () => {
  const { matchesShortcut } = await import("./quick-shortcut.js");
  const { PI_QUICK_SHORTCUT } = await import("./PiQuick.js");
  const event = { key: "π", code: "KeyP", metaKey: true, ctrlKey: false, altKey: true, shiftKey: false };
  expect(matchesShortcut(event, PI_QUICK_SHORTCUT, "mac")).toBe(true);
  expect(matchesShortcut({ ...event, metaKey: false, ctrlKey: true }, PI_QUICK_SHORTCUT, "mac")).toBe(false);
  expect(matchesShortcut({ ...event, shiftKey: true }, PI_QUICK_SHORTCUT, "mac")).toBe(false);
  expect(matchesShortcut({ ...event, metaKey: false, ctrlKey: true }, PI_QUICK_SHORTCUT, "windows")).toBe(true);
});

describe("PP opens Quick Pi", () => {
  let clock = 1_000;
  beforeEach(() => {
    clock = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
  });
  afterEach(() => {
    const open = screen.queryByRole("textbox", { name: "Сообщение для Pi" });
    if (open) fireEvent.keyDown(open, { key: "Escape" });
    vi.restoreAllMocks();
  });

  const mount = () => {
    const overlay = app.appOverlays.find((entry) => entry.id === "pi-quick")!;
    return renderSlot({ component: overlay.component }, {}, { pluginId: PLUGIN_ID });
  };
  const p = (target: Element, extra: Record<string, unknown> = {}, after = 0) => {
    clock += after;
    fireEvent.keyDown(target, { key: "p", code: "KeyP", ...extra });
  };
  const isOpen = () => screen.queryByRole("dialog", { name: "Быстрый Pi" }) !== null;

  it("opens on two quick bare P presses where P is not typing, and focuses the question", () => {
    mount();
    const page = document.createElement("button");
    document.body.append(page);
    page.focus();
    try {
      p(page);
      expect(isOpen()).toBe(false);
      p(page, {}, 200);
      expect(isOpen()).toBe(true);
      expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Сообщение для Pi" }));
      // Typing "pp" inside Quick Pi is just text.
      const input = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Сообщение для Pi" });
      p(input);
      p(input, {}, 50);
      expect(isOpen()).toBe(true);
    } finally {
      page.remove();
    }
  });

  it("ignores slow presses, modifiers, held keys, composition, other keys and clicks in between", () => {
    mount();
    const body = document.body;
    p(body); p(body, {}, 400);
    expect(isOpen()).toBe(false);
    p(body, {}, 1_000); p(body, { shiftKey: true }, 50);
    p(body, { metaKey: true }, 50); p(body, { altKey: true }, 50); p(body, { ctrlKey: true }, 50);
    expect(isOpen()).toBe(false);
    p(body, {}, 1_000); p(body, { repeat: true }, 50);
    expect(isOpen()).toBe(false);
    p(body, {}, 1_000); p(body, { isComposing: true }, 50);
    expect(isOpen()).toBe(false);
    p(body, {}, 1_000);
    fireEvent.keyDown(body, { key: "o", code: "KeyO" });
    p(body, {}, 50);
    expect(isOpen()).toBe(false);
    p(body, {}, 1_000);
    fireEvent.pointerDown(body);
    p(body, {}, 50);
    expect(isOpen()).toBe(false);
    // A P that another BB control already handled does not count.
    const claim = (event: KeyboardEvent) => event.preventDefault();
    body.addEventListener("keydown", claim);
    p(body, {}, 1_000); p(body, {}, 50);
    body.removeEventListener("keydown", claim);
    expect(isOpen()).toBe(false);
    // Neither press is ever blocked: both reach BB unprevented when they open Quick Pi.
    p(body, {}, 1_000);
    clock += 50;
    expect(fireEvent.keyDown(body, { key: "p", code: "KeyP" })).toBe(true);
    expect(isOpen()).toBe(true);
  });

  it("never fires in text fields, editors, terminals, frames or dialogs", () => {
    mount();
    const places = [
      document.createElement("input"),
      document.createElement("textarea"),
      (() => { const editor = document.createElement("div"); editor.setAttribute("contenteditable", "true"); editor.tabIndex = 0; return editor; })(),
      Object.assign(document.createElement("div"), { className: "xterm", tabIndex: 0 }),
      document.createElement("iframe"),
    ];
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    const inDialog = document.createElement("button");
    dialog.append(inDialog);
    for (const place of [...places, dialog]) document.body.append(place);
    try {
      for (const target of [...places, inDialog]) {
        target.focus();
        p(target, {}, 1_000);
        p(target, {}, 50);
        expect(isOpen()).toBe(false);
      }
    } finally {
      for (const place of [...places, dialog]) place.remove();
    }
  });

  it("stops listening when the overlay slot unmounts", () => {
    const slot = mount();
    slot.unmount();
    p(document.body); p(document.body, {}, 50);
    expect(isOpen()).toBe(false);
  });
});

it("keeps the sidebar's quick-question button open-only", async () => {
  const { openQuickPi } = await import("./PiQuick.js");
  const overlay = app.appOverlays.find((entry) => entry.id === "pi-quick")!;
  renderSlot({ component: overlay.component }, {}, { pluginId: PLUGIN_ID });
  act(() => openQuickPi());
  const input = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Сообщение для Pi" });
  fireEvent.change(input, { target: { value: "Не закрывать" } });
  // A second explicit open only brings focus back to the open Quick Pi.
  act(() => openQuickPi());
  expect(screen.getByRole("dialog", { name: "Быстрый Pi" })).toBeTruthy();
  expect(input.value).toBe("Не закрывать");
  fireEvent.keyDown(input, { key: "Escape" });
});

it("continues an unsent Quick Pi question in the pane exactly once", () => {
  const overlay = app.appOverlays.find((entry) => entry.id === "pi-quick")!;
  const quick = renderSlot({ component: overlay.component }, {}, { pluginId: PLUGIN_ID });
  const command = (app as unknown as { commandPaletteActions: { id: string; run(): void }[] }).commandPaletteActions.find((action) => action.id === "pi-quick")!;
  act(() => command.run());
  // Nothing to continue yet: no hand-off control until there is a draft.
  expect(screen.queryByRole("button", { name: "Открыть в Pi" })).toBeNull();
  fireEvent.change(screen.getByRole("textbox", { name: "Сообщение для Pi" }), { target: { value: "Продолжу в панели" } });
  fireEvent.click(screen.getByRole("button", { name: "Открыть в Pi" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  const subPath = (quick.navigateCalls.at(-1) as unknown as { options: { subPath: string } }).options.subPath;
  expect(subPath).toMatch(/^continue\//);

  const pane = renderPi(subPath);
  expect(within(pane.container).getByRole<HTMLTextAreaElement>("textbox", { name: "Сообщение для Pi" }).value).toBe("Продолжу в панели");
  cleanup();
  const again = renderPi(subPath);
  expect(within(again.container).getByRole<HTMLTextAreaElement>("textbox", { name: "Сообщение для Pi" }).value).toBe("");
});

it("keeps Send next to Stop while a saved thread works, but not for a temporary turn", async () => {
  const { PiComposer } = await import("./PiChatParts.js");
  const base = {
    value: "follow-up", onValueChange() {}, attachments: [], onRemoveAttachment() {}, onAddFiles() {},
    busy: false, canSend: true, showStop: true, onStop() {}, onSubmit() {}, picker: null, error: null, placeholder: "",
  };
  const saved = renderSlot({ component: PiComposer }, { ...base, mode: "saved" as const }, { pluginId: PLUGIN_ID });
  expect(within(saved.container).getByRole("button", { name: "Остановить ответ" })).toBeTruthy();
  expect(within(saved.container).getByRole("button", { name: "Отправить" })).toBeTruthy();
  cleanup();
  const temporary = renderSlot({ component: PiComposer }, { ...base, mode: "temporary" as const }, { pluginId: PLUGIN_ID });
  expect(within(temporary.container).queryByRole("button", { name: "Отправить" })).toBeNull();
});

it("accepts images dropped anywhere on the chat, not only on the composer", async () => {
  const slot = renderPi("");
  const header = slot.container.querySelector("header")!;
  const file = new File([new Uint8Array(4)], "drop.png", { type: "image/png" });
  const dataTransfer = { types: ["Files"], files: [file], dropEffect: "none" };
  expect(fireEvent.dragOver(header, { dataTransfer })).toBe(false);
  await act(async () => {
    fireEvent.drop(header, { dataTransfer });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(within(slot.container).getByRole("button", { name: "Убрать drop.png" })).toBeTruthy();
});

it("serves the launcher a standalone page that starts temporary", () => {
  const slot = renderPi("quick/standalone");
  const cover = document.body.querySelector<HTMLElement>("body > [data-pi-quick-standalone]")!;
  expect(cover.getAttribute("data-bb-plugin")).toBe(PLUGIN_ID);
  expect(cover.querySelector("main")?.className).toContain("fixed inset-0");
  const view = within(cover);
  expect(view.getByRole("radio", { name: "Временный" }).getAttribute("aria-checked")).toBe("true");
  fireEvent.change(view.getByRole("textbox", { name: "Сообщение для Pi" }), { target: { value: "Вопрос" } });
  expect(view.queryByRole("button", { name: "Открыть в Pi" })).toBeNull();
  expect(view.getByRole("radio", { name: "Сохранять" }).getAttribute("aria-checked")).toBe("false");
  // BB's shell (here the slot's own container) is out of the tab order while the cover shows.
  const shell = slot.container.closest("body > *") as HTMLElement;
  expect(shell.inert).toBe(true);
  cleanup();
  expect(document.body.querySelector("[data-pi-quick-standalone]")).toBeNull();
  expect(shell.inert).toBe(false);
  const inPane = renderPi("quick");
  fireEvent.change(within(inPane.container).getByRole("textbox", { name: "Сообщение для Pi" }), { target: { value: "Вопрос" } });
  expect(within(inPane.container).getByRole("button", { name: "Открыть в Pi" })).toBeTruthy();
});

function openOverlay() {
  const overlay = app.appOverlays.find((entry) => entry.id === "pi-quick")!;
  const slot = renderSlot({ component: overlay.component }, {}, { pluginId: PLUGIN_ID });
  const command = (app as unknown as { commandPaletteActions: { id: string; run(): void }[] }).commandPaletteActions.find((action) => action.id === "pi-quick")!;
  act(() => command.run());
  return { slot, dialog: screen.getByRole("dialog", { name: "Быстрый Pi" }) };
}

it("turns into a question-and-answer view, keeps focus through Send and Stop, and starts over cleanly", async () => {
  let finish!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; })));
  try {
    const { dialog } = openOverlay();
    const view = within(dialog);
    const input = view.getByRole<HTMLTextAreaElement>("textbox", { name: "Сообщение для Pi" });
    fireEvent.change(input, { target: { value: "Сколько будет 2+2?" } });
    const send = view.getByRole("button", { name: "Отправить" });
    send.focus();
    fireEvent.click(send);
    // Send became Stop: focus stays in Quick Pi, on the question field.
    expect(view.getByRole("button", { name: "Остановить ответ" })).toBeTruthy();
    expect(document.activeElement).toBe(input);
    expect(view.getByText("Временный разговор")).toBeTruthy();
    expect(view.queryByRole("radio", { name: "Сохранять" })).toBeNull();
    expect(view.getByText("Сколько будет 2+2?")).toBeTruthy();
    expect(view.getByText("Pi думает…")).toBeTruthy();

    await act(async () => {
      finish(Response.json({ reply: "Четыре." }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(view.getByText("Четыре.")).toBeTruthy();
    expect(view.getByRole("button", { name: "Копировать" })).toBeTruthy();
    expect(document.activeElement).toBe(input);

    fireEvent.click(view.getByRole("button", { name: "Новый временный разговор" }));
    expect(view.queryByText("Четыре.")).toBeNull();
    expect(view.getByRole("radio", { name: "Временный" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.keyDown(input, { key: "Escape" });
  } finally {
    vi.unstubAllGlobals();
  }
});

it("never leaves the copy fallback in the page, even when copying fails", async () => {
  const { copyText } = await import("./QuickSurface.js");
  const before = document.body.childElementCount;
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("denied")) } });
  const exec = vi.fn(() => { throw new Error("blocked"); });
  Object.defineProperty(document, "execCommand", { configurable: true, value: exec });
  await expect(copyText("секретный ответ")).resolves.toBe(false);
  expect(exec).toHaveBeenCalled();
  expect(document.body.childElementCount).toBe(before);
  expect(document.body.textContent).not.toContain("секретный ответ");
});

const quickCatalog = () => vi.fn(async () => ({
  modelLoadError: null,
  providers: [],
  selectedOnlyModels: [],
  permissionCeiling: "accept-edits" as const,
  models: Array.from({ length: 12 }, (_, index) => ({
    id: "openai/model-" + index, model: "openai/model-" + index, displayName: "Model " + index,
    supportedReasoningEfforts: [], defaultReasoningEffort: "off", description: "", isDefault: index === 0, reasoningDiscovery: "known" as const,
  })),
}));

it("sizes the macOS window to the card, or to the whole model menu right below its trigger", async () => {
  const { menuNaturalHeight, quickWindowHeight, QUICK_MENU_EDGE, QUICK_MENU_OFFSET, QUICK_WINDOW_INSET } = await import("./quick-native-fit.js");
  const menu = document.createElement("div");
  const part = (height: number) => {
    const element = document.createElement("div");
    Object.defineProperty(element, "offsetHeight", { value: height });
    menu.append(element);
  };
  part(28);
  part(34);
  part(32);
  const results = document.createElement("div");
  results.dataset.piModelResults = "";
  results.style.maxHeight = "208px";
  Object.defineProperty(results, "scrollHeight", { value: 12 * 32, configurable: true });
  menu.append(results);
  document.body.append(menu);
  // A long catalog shows its capped list; the fixed parts always fit.
  expect(menuNaturalHeight(menu)).toBe(28 + 34 + 32 + 208);
  // A short list needs no more than its rows: no empty space below the menu.
  Object.defineProperty(results, "scrollHeight", { value: 2 * 32 });
  expect(menuNaturalHeight(menu)).toBe(28 + 34 + 32 + 64);
  menu.remove();

  const card = { cardTop: QUICK_WINDOW_INSET, cardHeight: 120 };
  // Idle: just the card and its shadow inset.
  expect(quickWindowHeight({ ...card, menu: null })).toBe(QUICK_WINDOW_INSET + 120 + QUICK_WINDOW_INSET);
  // Menu open: the card stays where it is and the menu fits whole below the trigger.
  const open = { triggerBottom: 110, height: 302 };
  expect(quickWindowHeight({ ...card, menu: open })).toBe(110 + QUICK_MENU_OFFSET + 302 + QUICK_MENU_EDGE);
  // A conversation already taller than the menu needs nothing extra.
  expect(quickWindowHeight({ cardTop: QUICK_WINDOW_INSET, cardHeight: 600, menu: open })).toBe(QUICK_WINDOW_INSET + 600 + QUICK_WINDOW_INSET);
});

it("keeps the macOS card at the top of a transparent window and grows it for the open model menu", async () => {
  const { menuNaturalHeight, quickWindowHeight } = await import("./quick-native-fit.js");
  const postMessage = vi.fn();
  (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { quickPi: { postMessage } } };
  // jsdom has no layout: give the card, the ask bar, the trigger and the menu parts sizes.
  const offset = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    if (this.dataset.piQuickAsk !== undefined) return 104;
    if (this.dataset.piQuickCard !== undefined) return 106;
    if (this.parentElement?.dataset.piModelMenu !== undefined) return 30;
    return 0;
  });
  const client = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.dataset.piQuickCard !== undefined ? 104 : 0;
  });
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.dataset.piModelResults !== undefined ? 12 * 32 : 0;
  });
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const box = (top: number, height: number, left = 16, width = 640) => ({ top, bottom: top + height, left, right: left + width, width, height, x: left, y: top, toJSON() {} });
    if (this.dataset.piQuickCard !== undefined) return box(16, 106);
    if (this.dataset.piQuickGrip !== undefined) return box(16, 10);
    if (this.getAttribute("aria-label")?.startsWith("Модель Pi")) return box(88, 32, 120, 140);
    return box(0, 0, 0, 0);
  });
  const sizes = () => postMessage.mock.calls.map(([message]) => message).filter((message) => message.type === "size").map((message) => message.height);
  const frame = () => act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  try {
    const slot = renderSlot({ component: piPanel!.component }, { subPath: "quick/standalone" }, {
      pluginId: PLUGIN_ID,
      sidebarThreads: { projects: [personal], threads: [] },
      sdk: { providers: { models: quickCatalog() } },
    });
    const cover = document.body.querySelector<HTMLElement>("body > [data-pi-quick-standalone]")!;
    // Transparent window: only the card is drawn; BB's shell is hidden, not just inert.
    expect(cover.querySelector("main")?.dataset.piQuickWindow).toBe("transparent");
    expect(document.body.style.background).toBe("transparent");
    const shell = slot.container.closest("body > *") as HTMLElement;
    expect(shell.style.visibility).toBe("hidden");
    await frame();
    const idle = quickWindowHeight({ cardTop: 16, cardHeight: 106, menu: null });
    expect(sizes().at(-1)).toBe(idle);
    expect(postMessage).toHaveBeenCalledWith({ type: "grip", x: 16, y: 16, width: 640, height: 10 });

    const view = within(cover);
    fireEvent.click(view.getByRole("button", { name: /^Модель Pi:/ }));
    const menu = screen.getByRole("dialog", { name: "Модели Pi" });
    expect(await within(menu).findByRole("button", { name: "Model 11" })).toBeTruthy();
    // The model search is focused as soon as the menu opens.
    expect(document.activeElement).toBe(within(menu).getByRole("searchbox", { name: "Поиск модели" }));
    await frame();
    const opened = sizes().at(-1)!;
    expect(opened).toBe(quickWindowHeight({ cardTop: 16, cardHeight: 106, menu: { triggerBottom: 120, height: menuNaturalHeight(menu) } }));
    // Room for the whole menu below the trigger, with its list at full height (about six rows).
    expect(opened - 120).toBeGreaterThanOrEqual(menuNaturalHeight(menu));
    expect(menuNaturalHeight(menu)).toBeGreaterThanOrEqual(208);

    // Escape closes the menu first, and the window shrinks back to the card.
    fireEvent.keyDown(within(menu).getByRole("searchbox", { name: "Поиск модели" }), { key: "Escape" });
    await frame();
    expect(screen.queryByRole("dialog", { name: "Модели Pi" })).toBeNull();
    expect(sizes().at(-1)).toBe(idle);

    fireEvent.click(view.getByRole("button", { name: "Закрыть (Esc)" }));
    expect(postMessage).toHaveBeenCalledWith({ type: "close" });
    cleanup();
    // Leaving restores BB's page, so a saved chat opened from here renders normally.
    expect(document.body.style.background).toBe("");
    expect(shell.style.visibility).toBe("");
  } finally {
    offset.mockRestore();
    client.mockRestore();
    scroll.mockRestore();
    rect.mockRestore();
    delete (window as unknown as { webkit?: unknown }).webkit;
  }
});

it("in the macOS window, the first Escape closes the model menu and the next one closes Quick Pi", async () => {
  const postMessage = vi.fn();
  (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { quickPi: { postMessage } } };
  const closes = () => postMessage.mock.calls.filter(([message]) => message.type === "close").length;
  try {
    renderSlot({ component: piPanel!.component }, { subPath: "quick/standalone" }, {
      pluginId: PLUGIN_ID,
      sidebarThreads: { projects: [personal], threads: [] },
      sdk: { providers: { models: quickCatalog() } },
    });
    const view = within(document.body.querySelector<HTMLElement>("[data-pi-quick-standalone]")!);
    const trigger = view.getByRole("button", { name: /^Модель Pi:/ });
    fireEvent.click(trigger);
    const menu = screen.getByRole("dialog", { name: "Модели Pi" });
    await within(menu).findByRole("button", { name: "Model 0" });
    // First Escape, from the focused model search: the menu closes, Quick Pi stays.
    fireEvent.keyDown(within(menu).getByRole("searchbox", { name: "Поиск модели" }), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Модели Pi" })).toBeNull();
    expect(closes()).toBe(0);
    // An Escape that ends text composition is not a close.
    fireEvent.keyDown(view.getByRole("textbox", { name: "Сообщение для Pi" }), { key: "Escape", isComposing: true });
    expect(closes()).toBe(0);
    // Next Escape, focus on the model button: Quick Pi asks the window to close.
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(closes()).toBe(1);
  } finally {
    delete (window as unknown as { webkit?: unknown }).webkit;
  }
});

it("closes Quick Pi on a click outside its card, in the macOS window as in BB's overlay", () => {
  const postMessage = vi.fn();
  (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { quickPi: { postMessage } } };
  try {
    renderPi("quick/standalone");
    const cover = document.body.querySelector<HTMLElement>("[data-pi-quick-standalone]")!;
    fireEvent.mouseDown(cover.querySelector("[data-pi-quick-card]")!);
    fireEvent.mouseDown(within(cover).getByRole("textbox", { name: "Сообщение для Pi" }));
    expect(postMessage).not.toHaveBeenCalledWith({ type: "close" });
    fireEvent.mouseDown(cover.querySelector("main")!);
    expect(postMessage).toHaveBeenCalledWith({ type: "close" });
  } finally {
    delete (window as unknown as { webkit?: unknown }).webkit;
  }
  cleanup();

  const { dialog } = openOverlay();
  fireEvent.mouseDown(within(dialog).getByRole("textbox", { name: "Сообщение для Pi" }));
  expect(screen.getByRole("dialog", { name: "Быстрый Pi" })).toBeTruthy();
  fireEvent.mouseDown(dialog.parentElement!);
  expect(screen.queryByRole("dialog", { name: "Быстрый Pi" })).toBeNull();
});

it("tells the launcher once, with its token, when the focused question card is drawn", async () => {
  const postMessage = vi.fn();
  const launcher = window as unknown as { webkit?: unknown; __quickPiLaunch?: unknown };
  launcher.webkit = { messageHandlers: { quickPi: { postMessage } } };
  launcher.__quickPiLaunch = "launch-1234abcd";
  // The launcher's document-start gate hides BB's page until Quick Pi draws.
  const gate = document.createElement("style");
  gate.id = "quick-pi-gate";
  document.head.append(gate);
  const frame = () => act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  const types = () => postMessage.mock.calls.map(([message]) => message.type);
  try {
    renderPi("quick/standalone");
    // Not before the card has had a frame to paint.
    expect(types()).not.toContain("ready");
    await frame();
    await frame();
    await frame();
    expect(postMessage.mock.calls.filter(([message]) => message.type === "ready")).toEqual([[{ type: "ready", launch: "launch-1234abcd" }]]);
    // The question field already has focus when the window is revealed.
    const cover = document.body.querySelector<HTMLElement>("[data-pi-quick-standalone]")!;
    expect(document.activeElement).toBe(within(cover).getByRole("textbox", { name: "Сообщение для Pi" }));
    expect(document.getElementById("quick-pi-gate")).toBe(gate);
    cleanup();
    // Leaving Quick Pi (a saved chat) lifts the gate so BB's page can show.
    expect(document.getElementById("quick-pi-gate")).toBeNull();
  } finally {
    gate.remove();
    delete launcher.webkit;
    delete launcher.__quickPiLaunch;
  }
});

it("sends no ready signal without a valid launcher token, and none when unmounted first", async () => {
  const postMessage = vi.fn();
  const launcher = window as unknown as { webkit?: unknown; __quickPiLaunch?: unknown };
  launcher.webkit = { messageHandlers: { quickPi: { postMessage } } };
  const frame = () => act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  const readies = () => postMessage.mock.calls.filter(([message]) => message.type === "ready");
  try {
    // An older launcher injects no token: it relies on its own fallback.
    renderPi("quick/standalone");
    await frame();
    await frame();
    expect(readies()).toEqual([]);
    cleanup();
    // A malformed token is ignored.
    launcher.__quickPiLaunch = "<bad token>";
    renderPi("quick/standalone");
    await frame();
    await frame();
    expect(readies()).toEqual([]);
    cleanup();
    // Closed before its card painted: no stale ready for a view that is gone.
    launcher.__quickPiLaunch = "launch-5678efgh";
    renderPi("quick/standalone");
    cleanup();
    await frame();
    await frame();
    expect(readies()).toEqual([]);
  } finally {
    delete launcher.webkit;
    delete launcher.__quickPiLaunch;
  }
});

it("keeps the standalone page opaque in a browser without the launcher bridge", () => {
  renderPi("quick/standalone");
  const cover = document.body.querySelector<HTMLElement>("body > [data-pi-quick-standalone]")!;
  expect(cover.querySelector("main")?.dataset.piQuickWindow).toBe("page");
  expect(document.body.style.background).toBe("");
  expect(cover.querySelector("[data-pi-quick-grip]")).toBeNull();
});


it("groups the live Pi catalog into ChatGPT and Claude while selecting the Pi execution provider", async () => {
  const { PiModelPicker, defaultPiSelection } = await import("./PiModels.js");
  const catalog = vi.fn(async () => ({
    modelLoadError: null,
    providers: [],
    selectedOnlyModels: [],
    permissionCeiling: "accept-edits" as const,
    models: [
      { id: "openai/gpt-6.2-sol", model: "openai/gpt-6.2-sol", displayName: "GPT-6.2 Sol", supportedReasoningEfforts: [], defaultReasoningEffort: "off", description: "", isDefault: true, reasoningDiscovery: "known" as const },
      { id: "anthropic/claude-sonnet-5-5", model: "anthropic/claude-sonnet-5-5", displayName: "Claude Sonnet 5.5", supportedReasoningEfforts: [{ reasoningEffort: "low", description: "" }], defaultReasoningEffort: "low", description: "", isDefault: false, reasoningDiscovery: "known" as const },
    ],
  }));
  const onChange = vi.fn();
  const slot = renderSlot({ component: PiModelPicker }, { value: defaultPiSelection, onChange }, {
    pluginId: PLUGIN_ID,
    sdk: { providers: { models: catalog } },
  });
  fireEvent.click(within(slot.container).getByRole("button", { name: /^Модель Pi:/ }));
  const menu = screen.getByRole("dialog", { name: "Модели Pi" });
  const view = within(menu);
  expect(await view.findByRole("button", { name: "GPT-6.2 Sol" })).toBeTruthy();
  expect(view.queryByRole("button", { name: "Claude Sonnet 5.5" })).toBeNull();
  expect(onChange).toHaveBeenLastCalledWith({ providerId: "pi", model: "openai/gpt-6.2-sol", reasoningLevel: "off" });
  onChange.mockClear();
  fireEvent.click(view.getByRole("button", { name: "Claude" }));
  expect(view.queryByRole("button", { name: "GPT-6.2 Sol" })).toBeNull();
  fireEvent.keyDown(view.getByRole("searchbox", { name: "Поиск модели" }), { key: "Enter", isComposing: true });
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: "Claude Sonnet 5.5" }));
  expect(catalog).toHaveBeenCalledWith(expect.objectContaining({ providerId: "pi" }));
  expect(onChange).toHaveBeenCalledWith({ providerId: "pi", model: "anthropic/claude-sonnet-5-5", reasoningLevel: "low" });
});

it("switches Quick Pi to saving without losing the draft and only creates a Pi thread on send", async () => {
  const overlay = app.appOverlays.find((entry) => entry.id === "pi-quick")!;
  type SpawnResult = Awaited<ReturnType<ReturnType<typeof useSdk>["threads"]["spawn"]>>;
  const spawn = vi.fn(async () => ({ id: "saved-pi-thread" } as SpawnResult));
  const slot = renderSlot({ component: overlay.component }, {}, {
    pluginId: PLUGIN_ID,
    sidebarThreads: { projects: [personal], threads: [] },
    sdk: { threads: { spawn } },
  });
  const command = (app as unknown as { commandPaletteActions: { id: string; run(): void }[] }).commandPaletteActions.find((action) => action.id === "pi-quick")!;
  act(() => command.run());
  const dialog = screen.getByRole("dialog", { name: "Быстрый Pi" });
  const view = within(dialog);
  const draft = view.getByRole<HTMLTextAreaElement>("textbox", { name: "Сообщение для Pi" });
  fireEvent.change(draft, { target: { value: "Вопрос для истории" } });
  fireEvent.click(view.getByRole("radio", { name: "Сохранять" }));
  expect(draft.value).toBe("Вопрос для истории");
  expect(spawn).not.toHaveBeenCalled();
  expect(view.getByText("Переписка появится в истории Pi.")).toBeTruthy();
  await act(async () => { fireEvent.click(view.getByRole("button", { name: "Отправить" })); });
  expect(spawn).toHaveBeenCalledOnce();
  expect(spawn).toHaveBeenCalledWith(expect.objectContaining({
    providerId: "pi",
    projectId: "personal",
    visibility: "hidden",
    input: [{ type: "text", text: "Вопрос для истории", mentions: [] }],
  }));
  expect(slot.navigateCalls.at(-1)).toMatchObject({ path: "pi", options: { subPath: "saved-pi-thread" } });
  expect(screen.queryByRole("dialog")).toBeNull();
});


it("abandons a Quick Pi saved send when navigating away during an attachment upload", async () => {
  const overlay = app.appOverlays.find((entry) => entry.id === "pi-quick")!;
  const spawn = vi.fn();
  type Upload = ReturnType<typeof useSdk>["projects"]["attachments"]["upload"];
  type Attachment = Awaited<ReturnType<Upload>>;
  let finishUpload!: (attachment: Attachment) => void;
  const pendingUpload = new Promise<Attachment>((resolve) => { finishUpload = resolve; });
  const upload = vi.fn<Upload>(() => pendingUpload);
  renderSlot({ component: overlay.component }, {}, {
    pluginId: PLUGIN_ID,
    sidebarThreads: { projects: [personal], threads: [] },
    sdk: { threads: { spawn }, projects: { attachments: { upload } } },
  });
  const command = (app as unknown as { commandPaletteActions: { id: string; run(): void }[] }).commandPaletteActions.find((action) => action.id === "pi-quick")!;
  act(() => command.run());
  const dialog = screen.getByRole("dialog", { name: "Быстрый Pi" });
  const view = within(dialog);
  const draft = view.getByRole<HTMLTextAreaElement>("textbox", { name: "Сообщение для Pi" });
  fireEvent.change(draft, { target: { value: "Вопрос с вложением" } });
  await act(async () => {
    fireEvent.change(dialog.querySelector('input[type="file"]')!, {
      target: { files: [new File(["image data"], "question.png", { type: "image/png" })] },
    });
  });
  await view.findByRole("img", { name: "question.png" });
  fireEvent.click(view.getByRole("radio", { name: "Сохранять" }));
  fireEvent.click(view.getByRole("button", { name: "Отправить" }));
  expect(upload).toHaveBeenCalledOnce();
  act(() => { window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })); });
  await act(async () => {
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    finishUpload({} as Attachment);
  });
  expect(spawn).not.toHaveBeenCalled();
  expect(view.getByRole("radio", { name: "Временный" }).getAttribute("aria-checked")).toBe("true");
  expect(draft.value).toBe("");
});

it("opens the new saved thread from the standalone macOS window", async () => {
  const postMessage = vi.fn();
  (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { quickPi: { postMessage } } };
  type SpawnResult = Awaited<ReturnType<ReturnType<typeof useSdk>["threads"]["spawn"]>>;
  const spawn = vi.fn(async () => ({ id: "mac-saved-pi-thread" } as SpawnResult));
  try {
    const slot = renderSlot({ component: piPanel!.component }, { subPath: "quick/standalone" }, {
      pluginId: PLUGIN_ID,
      sidebarThreads: { projects: [personal], threads: [] },
      sdk: { threads: { spawn } },
    });
    const view = within(document.body.querySelector<HTMLElement>("[data-pi-quick-standalone]")!);
    expect(view.getByRole("radio", { name: "Временный" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(view.getByRole("radio", { name: "Сохранять" }));
    fireEvent.change(view.getByRole("textbox", { name: "Сообщение для Pi" }), { target: { value: "Вопрос из окна macOS" } });
    await act(async () => { fireEvent.click(view.getByRole("button", { name: "Отправить" })); });
    expect(spawn).toHaveBeenCalledOnce();
    expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ providerId: "pi", model: "openai/gpt-6.2-sol" }));
    // The window turns into an ordinary page window for the saved chat.
    expect(postMessage).toHaveBeenCalledWith({ type: "page" });
    expect(slot.navigateCalls.at(-1)).toMatchObject({ path: "pi", options: { subPath: "mac-saved-pi-thread" } });
  } finally {
    delete (window as unknown as { webkit?: unknown }).webkit;
  }
});

type ListArgs = Parameters<ReturnType<typeof useSdk>["threads"]["list"]>[0];
type Listed = Awaited<ReturnType<ReturnType<typeof useSdk>["threads"]["list"]>>[number];

function listed(overrides: Partial<Listed> & Pick<Listed, "id">): Listed {
  return {
    projectId: "personal", title: null, titleFallback: null, providerId: "pi", originPluginId: PLUGIN_ID,
    status: "idle", archivedAt: 5, deletedAt: null, updatedAt: 1, visibility: "hidden", ...overrides,
  } as Listed;
}

function archiveList(byOrigin: Record<string, Listed[]>) {
  return vi.fn(async (args: ListArgs) => byOrigin[args?.originPluginId ?? ""] ?? []);
}

it("lists only Pi chats this plugin (or Project Folders before it) saved, hidden ones included", async () => {
  const threads = [
    makeSidebarThread({ id: "work-chat", projectId: "work", title: "Work conversation" }),
    makeSidebarThread({ id: "pi-own", projectId: "work", title: "Pi started elsewhere in BB", providerId: "pi" }),
    makeSidebarThread({ id: "pi-helper", projectId: "work", title: "Another plugin's Pi helper", providerId: "pi", originPluginId: "workflows", isHidden: true }),
    makeSidebarThread({ id: "pi-first", projectId: "work", title: "Older Pi conversation", providerId: "pi", originPluginId: PLUGIN_ID, isHidden: true, updatedAt: 2 }),
    makeSidebarThread({ id: "pi-last", projectId: "study", title: "Newer Pi conversation", providerId: "pi", originPluginId: PLUGIN_ID, isHidden: true, updatedAt: 4 }),
    makeSidebarThread({ id: "pi-legacy", projectId: "work", title: "Legacy Pi conversation", providerId: "pi", originPluginId: "project-folders", updatedAt: 3 }),
  ];
  const list = archiveList({
    [PLUGIN_ID]: [listed({ id: "pi-archived", title: "Archived Pi conversation", updatedAt: 1 })],
    "project-folders": [
      listed({ id: "pi-legacy-archived", title: "Archived legacy Pi conversation", originPluginId: "project-folders", visibility: "visible", updatedAt: 0 }),
      listed({ id: "folder-worker", title: "Folder worker", providerId: "codex", originPluginId: "project-folders" }),
    ],
  });
  const pi = renderSlot({ component: piSidebar! }, { subPath: "pi-last" }, {
    pluginId: PLUGIN_ID,
    sidebarThreads: { projects: [personal], threads },
    sdk: { threads: { list } },
  });
  const history = within(pi.container);
  await history.findByRole("button", { name: "Archived Pi conversation" });
  expect(history.getAllByRole("button").map((button) => button.textContent)).toEqual([
    "Новый чат",
    "Быстрый вопрос⌥⌘P",
    "Newer Pi conversation",
    "Legacy Pi conversation",
    "Older Pi conversation",
    "Archived Pi conversation",
    "Archived legacy Pi conversation",
  ]);
  // Archived hidden chats need their own query: BB's archive listing leaves hidden threads out.
  expect(list).toHaveBeenCalledWith(expect.objectContaining({ archived: true, includeHidden: true, originPluginId: PLUGIN_ID }));
  expect(list).toHaveBeenCalledWith(expect.objectContaining({ archived: true, includeHidden: true, originPluginId: "project-folders" }));
  expect(history.getByRole("button", { name: "Newer Pi conversation" }).getAttribute("aria-current")).toBe("page");
  fireEvent.click(history.getByRole("button", { name: "Older Pi conversation" }));
  expect(pi.navigateCalls).toContainEqual({ method: "toPluginPanel", path: "pi", options: { subPath: "pi-first" } });
  fireEvent.change(history.getByRole("searchbox"), { target: { value: "ARCHIVED" } });
  expect(history.queryByRole("button", { name: "Older Pi conversation" })).toBeNull();
  expect(history.getByRole("button", { name: "Archived Pi conversation" })).toBeTruthy();
});

it("offers more archive pages when a page comes back full, and retries a failed page", async () => {
  const full = Array.from({ length: 50 }, (_, index) => listed({ id: "pi-a" + index, title: "Archived " + index }));
  let failNext = false;
  const list = vi.fn(async (args: ListArgs) => {
    if (args?.originPluginId !== PLUGIN_ID) return [];
    if (failNext) { failNext = false; throw new Error("offline"); }
    return (args?.limit ?? 0) > 50 ? [...full, listed({ id: "pi-older", title: "Oldest archived" })] : full;
  });
  const pi = renderSlot({ component: piSidebar! }, { subPath: "" }, {
    pluginId: PLUGIN_ID,
    sidebarThreads: { projects: [personal], threads: [] },
    sdk: { threads: { list } },
  });
  const history = within(pi.container);
  failNext = true;
  fireEvent.click(await history.findByRole("button", { name: "Загрузить ещё из архива" }));
  fireEvent.click(await history.findByRole("button", { name: "Повторить загрузку" }));
  expect(await history.findByRole("button", { name: "Oldest archived" })).toBeTruthy();
  expect(history.queryByRole("button", { name: /Загрузить ещё|Повторить/ })).toBeNull();
});

it("opens an archived hidden Pi chat by id, and never queries the archive for a new chat", async () => {
  const list = archiveList({ [PLUGIN_ID]: [listed({ id: "pi-archived", title: "Archived Pi conversation" })] });
  const defaultExecutionOptions = vi.fn(async () => null);
  const saved = renderSlot({ component: piPanel!.component }, { subPath: "pi-archived" }, {
    pluginId: PLUGIN_ID,
    sidebarThreads: { projects: [personal], threads: [] },
    sdk: { threads: { list, defaultExecutionOptions } },
  });
  await waitFor(() => expect(defaultExecutionOptions).toHaveBeenCalledWith(expect.objectContaining({ threadId: "pi-archived" })));
  expect(within(saved.container).queryByText("Этот чат Pi сейчас недоступен в истории.")).toBeNull();
  cleanup();

  list.mockClear();
  renderPi("");
  renderPi("new/abc");
  expect(list).not.toHaveBeenCalled();
});
