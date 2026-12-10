import { useEffect, useState } from "react";
import {
  useBbNavigate,
  useSdk,
  type PluginNavPanelProps,
} from "@get-bb/plugin-sdk/app";
import { PI_INCOGNITO_PATH, PI_QUICK_PATH, PI_REASONING_LEVELS, PI_SAVED_PATH } from "../../shared/pi-chat.js";
import { Button } from "../../vendor/components/ui/button.js";
import { cn } from "../../vendor/lib/utils.js";
import type { PiChatThread } from "./pi-thread.js";
import { usePiHistory } from "./pi-history.js";
import { NewChatIcon, SearchIcon } from "./pi-icons.js";
import { openQuickPi, PI_QUICK_ARIA_SHORTCUT, PI_QUICK_SHORTCUT_LABEL, PiQuickPage } from "./PiQuick.js";
import { defaultPiSelection, newPiChatPath, PiNewChat, PiSavedThread, type PiSelection } from "./PiWorkspace.js";

function PiHistoryList({ chats, subPath }: { chats: PiChatThread[]; subPath: string }) {
  const navigate = useBbNavigate();
  return (
    <ul className="space-y-px">
      {chats.map((thread) => {
        const current = subPath === thread.id;
        return (
          <li key={thread.id}>
            <button
              type="button"
              aria-current={current ? "page" : undefined}
              title={thread.displayTitle}
              onClick={() => navigate.toPluginPanel("pi", { subPath: thread.id })}
              className={cn(
                "flex h-8 w-full min-w-0 items-center rounded-md px-2 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                current ? "bg-accent font-medium text-accent-foreground" : "text-foreground/90 hover:bg-accent/60",
              )}
            >
              <span className="truncate">{thread.displayTitle}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function PiHistorySidebar({ subPath }: PluginNavPanelProps) {
  const { status, chats, archive } = usePiHistory({ withArchive: true });
  const navigate = useBbNavigate();
  const [query, setQuery] = useState("");
  const search = query.trim().toLocaleLowerCase();
  const matches = search ? chats.filter((thread) => thread.displayTitle.toLocaleLowerCase().includes(search)) : chats;
  const active = matches.filter((thread) => !thread.isArchived);
  const archived = matches.filter((thread) => thread.isArchived);
  return (
    <nav aria-label="История Pi" className="flex h-full min-h-0 flex-col gap-1.5 px-2 py-3">
      <Button type="button" size="sm" variant="outline" className="justify-start gap-2" onClick={() => {
        navigate.toPluginPanel("pi", { subPath: newPiChatPath() });
      }}>
        <NewChatIcon />
        Новый чат
      </Button>
      <button
        type="button"
        aria-keyshortcuts={PI_QUICK_ARIA_SHORTCUT}
        onClick={() => openQuickPi()}
        className="flex h-8 items-center gap-2 rounded-md px-2.5 text-xs text-muted-foreground outline-none hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex-1 text-left">Быстрый вопрос</span>
        <kbd className="rounded border border-border px-1 font-sans text-[11px]">{PI_QUICK_SHORTCUT_LABEL}</kbd>
      </button>
      {chats.length > 0 && (
        <label className="mt-1 flex h-8 items-center gap-2 rounded-md border border-input px-2.5 text-muted-foreground focus-within:border-ring">
          <SearchIcon className="size-3.5 shrink-0" />
          <input type="search" aria-label="Поиск по истории Pi" placeholder="Найти чат" value={query}
            className="min-w-0 flex-1 bg-transparent py-1 text-xs text-foreground outline-none placeholder:text-muted-foreground"
            onChange={(event) => setQuery(event.target.value)} />
        </label>
      )}
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pt-1">
        {status !== "ready" && (
          <p role="status" className="px-2 text-sm text-muted-foreground">
            {status === "error" ? "История Pi недоступна." : "Загружаю историю…"}
          </p>
        )}
        {status === "ready" && chats.length === 0 && archive?.status !== "loading" && !archive?.hasNextPage && (
          <p className="px-2 text-xs leading-relaxed text-muted-foreground">
            Сохранённых чатов пока нет. Новые чаты временные; выбери «Сохранять» перед отправкой, чтобы чат попал сюда.
          </p>
        )}
        {search && matches.length === 0 && (
          <p className="px-2 text-xs text-muted-foreground">
            {archive?.hasNextPage ? "Среди загруженных чатов совпадений нет." : "Чаты с таким названием не найдены."}
          </p>
        )}
        {active.length > 0 && (
          <>
            <h2 className="px-2 pb-1 text-xs font-medium text-muted-foreground">История</h2>
            <PiHistoryList chats={active} subPath={subPath} />
          </>
        )}
        {archived.length > 0 && (
          <>
            <h2 className="px-2 pt-3 pb-1 text-xs font-medium text-muted-foreground">Архив</h2>
            <PiHistoryList chats={archived} subPath={subPath} />
          </>
        )}
        {archive?.status === "error" && (
          <p role="status" className="px-2 text-sm text-muted-foreground">Архив Pi недоступен.</p>
        )}
        {archive?.hasNextPage && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="mt-1 w-full justify-start text-xs text-muted-foreground"
            disabled={archive.isFetchingNextPage}
            onClick={() => void archive.fetchNextPage()}
          >
            {archive.isFetchingNextPage ? "Загружаю…" : archive.isFetchNextPageError ? "Повторить загрузку" : "Загрузить ещё из архива"}
          </Button>
        )}
      </div>
    </nav>
  );
}

function SavedPiChat({ thread }: { thread: PiChatThread }) {
  const sdk = useSdk();
  const [selection, setSelection] = useState<PiSelection | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void sdk.threads.defaultExecutionOptions({ threadId: thread.id, signal: controller.signal }).then((options) => {
      if (!controller.signal.aborted) {
        setSelection(options ? { ...defaultPiSelection, model: options.model, reasoningLevel: options.reasoningLevel } : defaultPiSelection);
      }
    }).catch(() => {
      if (!controller.signal.aborted) setSelection(defaultPiSelection);
    });
    return () => controller.abort();
  }, [sdk, thread.id]);
  if (!selection) return <PiStatus>Загрузка Pi…</PiStatus>;
  return <PiSavedThread thread={thread} initialSelection={selection} />;
}

function PiStatus({ children }: { children: string }) {
  return <p role="status" className="p-6 text-sm text-muted-foreground">{children}</p>;
}

/** `<reasoning>/<model…>` tail of a compose route; anything invalid uses the Pi defaults. */
export function readComposeSelection(parts: readonly string[]): PiSelection {
  try {
    const [reasoningLevel = "", ...model] = parts.map(decodeURIComponent);
    const id = model.join("/");
    if (id && (PI_REASONING_LEVELS as readonly string[]).includes(reasoningLevel)) {
      return { ...defaultPiSelection, model: id, reasoningLevel };
    }
  } catch { /* An invalid deep link can use the usual Pi defaults. */ }
  return defaultPiSelection;
}

const COMPOSE_ROUTES = new Set(["", "new", PI_SAVED_PATH, PI_QUICK_PATH, PI_INCOGNITO_PATH, "continue"]);

/**
 * Routes: "" and `new/<nonce>[/<reasoning>/<model>]` open a temporary chat;
 * `saved/<nonce>[/…]` a chat that will be saved; `continue/<token>` adopts a
 * Quick Pi conversation; `quick` is the quick-only page; anything else is a
 * saved thread id. `incognito/<reasoning>/<model>` is the old temporary link.
 */
export function PiChatPage({ subPath }: PluginNavPanelProps) {
  const [route = "", ...rest] = subPath.split("/");
  // Only a saved chat's id can be an archived chat; compose routes never ask.
  const maybeThreadId = !COMPOSE_ROUTES.has(route) && rest.length === 0;
  const { status, chats, projects, archive } = usePiHistory({ withArchive: maybeThreadId });
  const personal = projects.find((project) => project.isPersonal);
  const selected = chats.find((thread) => thread.id === subPath);

  if (selected) return <SavedPiChat key={selected.id} thread={selected} />;
  if (route === PI_QUICK_PATH) return <PiQuickPage standalone={rest[0] === "standalone"} />;
  const personalProjectId = personal?.id ?? null;
  if (route === "continue" && rest[0] === PI_SAVED_PATH) {
    return (
      <PiNewChat
        key={subPath}
        initialMode="saved"
        initialSelection={defaultPiSelection}
        personalProjectId={personalProjectId}
        handoff={rest[1]}
      />
    );
  }
  if (route === "" || route === "new" || route === PI_INCOGNITO_PATH || route === "continue") {
    const [nonce = "", ...selectionParts] = route === PI_INCOGNITO_PATH ? ["legacy", ...rest] : rest;
    return (
      <PiNewChat
        key={route + "/" + nonce}
        initialMode="temporary"
        initialSelection={route === "continue" ? defaultPiSelection : readComposeSelection(selectionParts)}
        personalProjectId={personalProjectId}
        handoff={route === "continue" ? nonce : undefined}
      />
    );
  }
  if (status === "loading" || (maybeThreadId && archive.status === "loading")) return <PiStatus>Загрузка Pi…</PiStatus>;
  if (route === PI_SAVED_PATH) {
    if (!personal) return <PiStatus>Не удалось открыть личное пространство BB.</PiStatus>;
    const [nonce = "", ...selectionParts] = rest;
    return <PiNewChat key={"saved/" + nonce} initialMode="saved" initialSelection={readComposeSelection(selectionParts)} personalProjectId={personalProjectId} />;
  }
  return <PiStatus>Этот чат Pi сейчас недоступен в истории.</PiStatus>;
}
