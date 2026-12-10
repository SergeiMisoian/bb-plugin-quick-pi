import { PLUGIN_ID } from "../../shared/plugin-id.js";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import * as Popover from "@radix-ui/react-popover";
import { useSdk } from "@get-bb/plugin-sdk/app";
import { DEFAULT_PI_CHAT_MODEL, PI_REASONING_LEVELS } from "../../shared/pi-chat.js";
import { PI_PROVIDER_ID } from "./pi-thread.js";
import { cn } from "../../vendor/lib/utils.js";
import { PiMark } from "./pi-icons.js";
import { QUICK_MENU_EDGE, QUICK_MENU_OFFSET } from "./quick-native-fit.js";

export interface PiSelection {
  providerId: string;
  model: string;
  reasoningLevel: string;
}

export const defaultPiSelection: PiSelection = {
  providerId: PI_PROVIDER_ID,
  model: DEFAULT_PI_CHAT_MODEL,
  reasoningLevel: "low",
};

type Family = "ChatGPT" | "Claude";
type Sdk = ReturnType<typeof useSdk>;
type Model = Awaited<ReturnType<Sdk["providers"]["models"]>>["models"][number];
const families = ["ChatGPT", "Claude"] as const;
// A chat handed from Quick Pi to the main pane keeps the name from the local catalog.
const modelNames = new Map<string, string>([[DEFAULT_PI_CHAT_MODEL, "GPT-6.2 Sol"]]);

function familyOf(model: string): Family | undefined {
  const [source] = model.split("/");
  if (source === "anthropic") return "Claude";
  if (source === "openai" || source === "openai-codex") return "ChatGPT";
}

const reasoningNames: Record<string, string> = {
  none: "Без рассуждений", off: "Без рассуждений", minimal: "Минимальный",
  low: "Низкий", medium: "Средний", high: "Высокий", xhigh: "Очень высокий", max: "Максимальный",
};

function reasoningFor(model: Model) {
  return model.supportedReasoningEfforts.filter(({ reasoningEffort }) =>
    (PI_REASONING_LEVELS as readonly string[]).includes(reasoningEffort),
  );
}

function compatibleReasoning(model: Model, current?: string): string {
  const levels = reasoningFor(model);
  if (current && levels.some(({ reasoningEffort }) => reasoningEffort === current)) return current;
  return levels.find(({ reasoningEffort }) => reasoningEffort === model.defaultReasoningEffort)?.reasoningEffort
    ?? levels[0]?.reasoningEffort ?? "off";
}

export function PiModelPicker({ value, onChange, disabled }: {
  value: PiSelection;
  onChange(value: PiSelection): void;
  disabled?: boolean;
}) {
  const sdk = useSdk();
  const [open, setOpen] = useState(false);
  const [family, setFamily] = useState<Family>(familyOf(value.model) ?? "ChatGPT");
  const [query, setQuery] = useState("");
  const [models, setModels] = useState<Model[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [refresh, setRefresh] = useState(0);
  const searchId = useId();
  const reasoningId = useId();
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setStatus("loading");
    void sdk.providers.models({ providerId: PI_PROVIDER_ID, preferCached: false, signal: controller.signal })
      .then((catalog) => {
        if (controller.signal.aborted) return;
        for (const model of catalog.models) modelNames.set(model.model, model.displayName);
        setModels(catalog.models);
        setStatus(catalog.modelLoadError ? "error" : "ready");
      }).catch(() => {
        if (!controller.signal.aborted) setStatus("error");
      });
    return () => controller.abort();
  }, [sdk, open, refresh]);

  const group = models.filter((model) => familyOf(model.model) === family);
  const searchText = query.trim().toLocaleLowerCase();
  const filtered = group.filter((model) =>
    (model.displayName + " " + model.model).toLocaleLowerCase().includes(searchText),
  ).sort((first, second) => Number(second.model === value.model) - Number(first.model === value.model));
  const selected = models.find((model) => model.model === value.model);
  const levels = selected && familyOf(selected.model) === family ? reasoningFor(selected) : [];
  const currentReasoning = selected ? compatibleReasoning(selected, value.reasoningLevel) : value.reasoningLevel;
  const currentFamily = familyOf(value.model);
  const currentName = selected?.displayName ?? modelNames.get(value.model)
    ?? (value.model.split("/").slice(1).join("/") || value.model);

  useEffect(() => {
    if (open && status === "ready" && currentReasoning !== value.reasoningLevel) {
      onChange({ providerId: PI_PROVIDER_ID, model: value.model, reasoningLevel: currentReasoning });
    }
  }, [open, status, currentReasoning, value.model, value.reasoningLevel, onChange]);

  function choose(model: Model) {
    const reasoningLevel = compatibleReasoning(model, model.model === value.model ? value.reasoningLevel : undefined);
    if (model.model !== value.model || reasoningLevel !== value.reasoningLevel) {
      onChange({ providerId: PI_PROVIDER_ID, model: model.model, reasoningLevel });
    }
    setOpen(false);
  }

  function browseResults(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key) || !results.current) return;
    const items = Array.from(results.current.querySelectorAll("button"));
    if (items.length === 0) return;
    const active = items.findIndex((item) => item === document.activeElement);
    if (event.key === "Enter") {
      if (event.target !== search.current) return;
      event.preventDefault();
      items[0].click();
      return;
    }
    event.preventDefault();
    const next = event.key === "ArrowDown" ? Math.min(active + 1, items.length - 1) : active - 1;
    if (next < 0) search.current?.focus();
    else items[next].focus();
  }

  return (
    <Popover.Root open={open} onOpenChange={(next) => {
      if (next) {
        setFamily(familyOf(value.model) ?? "ChatGPT");
        setQuery("");
        setStatus("loading");
      }
      setOpen(next);
    }}>
      <Popover.Trigger
        type="button"
        disabled={disabled}
        aria-label={"Модель Pi: " + currentName}
        title={currentName}
        className="inline-flex h-8 min-w-0 max-w-full items-center gap-1.5 rounded-md px-2 text-xs font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      >
        <PiMark className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate">{currentName}</span>
        <span aria-hidden="true" className="shrink-0 text-muted-foreground">⌄</span>
      </Popover.Trigger>
      <Popover.Portal>
        <div data-bb-plugin={PLUGIN_ID} className="contents">
          <Popover.Content
            aria-label="Модели Pi"
            data-pi-model-menu=""
            side="bottom"
            align="start"
            sideOffset={QUICK_MENU_OFFSET}
            collisionPadding={QUICK_MENU_EDGE}
            className="z-[75] flex max-h-[var(--radix-popover-content-available-height)] w-[min(24rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-xl border border-border bg-popover p-2 text-popover-foreground shadow-xl outline-none"
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              search.current?.focus({ preventScroll: true });
            }}
          >
            <div className="flex shrink-0 items-center gap-2 px-1 pb-2">
              <PiMark className="size-4 shrink-0 text-muted-foreground" />
              <span className="text-sm font-semibold">Модели Pi</span>
            </div>
            <div role="group" aria-label="Семейство моделей" className="mb-2 grid shrink-0 grid-cols-2 gap-0.5 rounded-lg bg-muted/65 p-0.5">
              {families.map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={name === family}
                  className={cn("rounded-md px-2 py-1.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    name === family ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
                  onClick={() => {
                    setFamily(name);
                    setQuery("");
                  }}
                >{name}</button>
              ))}
            </div>
            <label htmlFor={searchId} className="sr-only">Поиск модели</label>
            <input
              ref={search}
              id={searchId}
              type="search"
              placeholder="Найти модель"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={browseResults}
              className="mb-1.5 h-8 w-full shrink-0 rounded-md border border-input bg-background px-2.5 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring"
            />
            {/* About six rows; the macOS Quick window reads this limit to size itself for the menu. */}
            <div data-pi-model-results="" style={{ maxHeight: 208 }} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {status === "loading" ? (
                <p role="status" className="px-2 py-3 text-xs text-muted-foreground">Загружаю модели…</p>
              ) : status === "ready" && group.length === 0 && family === "Claude" ? (
                <div className="space-y-1.5 px-2 py-2 text-xs leading-relaxed">
                  <p className="text-muted-foreground">Подключи Anthropic API в Pi, чтобы появились модели Claude.</p>
                  <div className="flex flex-wrap items-center gap-3">
                    <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">Открыть Anthropic Console</a>
                    <button type="button" className="rounded px-1 py-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                      onClick={() => setRefresh((attempt) => attempt + 1)}>Обновить</button>
                  </div>
                </div>
              ) : filtered.length === 0 ? (
                status === "ready" && <p role="status" className="px-2 py-3 text-xs text-muted-foreground">{query.trim() ? "Модели не найдены." : "Модели пока недоступны."}</p>
              ) : (
                <ul ref={results} onKeyDown={browseResults} aria-label={"Модели " + family}>
                  {filtered.map((model) => (
                    <li key={model.id}>
                      <button
                        type="button"
                        aria-pressed={model.model === value.model && family === currentFamily}
                        className="flex min-h-8 w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-accent"
                        onClick={() => choose(model)}
                      >
                        <span className="min-w-0 flex-1 truncate">{model.displayName}</span>
                        {model.model === value.model && <span aria-hidden="true" className="text-xs">✓</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {status === "error" && (
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 px-2 py-1.5 text-xs">
                <span role="status" className="text-muted-foreground">Не удалось обновить модели.</span>
                <button type="button" className="rounded px-1.5 py-1 font-medium hover:bg-accent"
                  onClick={() => setRefresh((attempt) => attempt + 1)}>Повторить</button>
              </div>
            )}
            {levels.length > 1 && (
              <div className="mt-1.5 flex shrink-0 flex-wrap items-center justify-between gap-1 border-t border-border px-1.5 pt-2">
                <label htmlFor={reasoningId} className="text-xs text-muted-foreground">Уровень рассуждений</label>
                <select
                  id={reasoningId}
                  value={currentReasoning}
                  className="h-7 rounded-md border border-input bg-background px-1.5 text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  onChange={(event) => onChange({ ...value, providerId: PI_PROVIDER_ID, reasoningLevel: event.target.value })}
                >
                  {levels.map(({ reasoningEffort }) => <option key={reasoningEffort} value={reasoningEffort}>{reasoningNames[reasoningEffort] ?? reasoningEffort}</option>)}
                </select>
              </div>
            )}
          </Popover.Content>
        </div>
      </Popover.Portal>
    </Popover.Root>
  );
}
