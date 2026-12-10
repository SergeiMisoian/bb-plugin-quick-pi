import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { experimental_useSidebarThreads, useSdk } from "@get-bb/plugin-sdk/app";
import { PI_CHAT_ORIGIN_PLUGIN_IDS } from "../../shared/plugin-id.js";
import { isPiChat, type PiChatThread } from "./pi-thread.js";

export const PI_ARCHIVE_PAGE_SIZE = 50;

type PiSdk = ReturnType<typeof useSdk>;
type ListedThread = Awaited<ReturnType<PiSdk["threads"]["list"]>>[number];

export interface PiArchiveState {
  status: "loading" | "ready" | "error";
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  fetchNextPage(): void;
}

export function piChatFromListed(thread: ListedThread): PiChatThread {
  const title = thread.title?.trim() ? thread.title : thread.titleFallback?.trim() ? thread.titleFallback : `Thread ${thread.id.slice(0, 8)}`;
  return {
    id: thread.id,
    projectId: thread.projectId,
    displayTitle: title,
    isArchived: thread.archivedAt !== null,
    updatedAt: thread.updatedAt,
    status: thread.status,
  };
}

/**
 * Archived Pi chats. New saved chats are hidden from BB's own thread list, and
 * BB's archived listing leaves hidden threads out, so this asks for them
 * directly: per origin plugin, hidden included, newest pages first. Loaded
 * pages reload together whenever the set of active Pi chats changes, which
 * is when a chat was archived or restored.
 */
function usePiArchive(activeKey: string, enabled: boolean): { chats: PiChatThread[]; archive: PiArchiveState } {
  const sdk = useSdk();
  const [pages, setPages] = useState(1);
  const [chats, setChats] = useState<PiChatThread[]>([]);
  const [status, setStatus] = useState<PiArchiveState["status"]>("loading");
  const [hasNextPage, setHasNextPage] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [pageError, setPageError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const loaded = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const limit = pages * PI_ARCHIVE_PAGE_SIZE;
    setFetching(pages > loaded.current && loaded.current > 0);
    void Promise.all(PI_CHAT_ORIGIN_PLUGIN_IDS.map((originPluginId) => sdk.threads.list({
      archived: true,
      includeHidden: true,
      originPluginId,
      limit,
      offset: 0,
      signal: controller.signal,
    }))).then((lists) => {
      if (controller.signal.aborted) return;
      loaded.current = pages;
      setChats(lists.flat().filter((thread) => isPiChat(thread) && thread.deletedAt === null).map(piChatFromListed));
      setHasNextPage(lists.some((list) => list.length >= limit));
      setStatus("ready");
      setFetching(false);
      setPageError(false);
    }).catch(() => {
      if (controller.signal.aborted) return;
      setFetching(false);
      if (loaded.current === 0) setStatus("error");
      else setPageError(true);
    });
    return () => controller.abort();
  }, [sdk, enabled, pages, activeKey, attempt]);

  const fetchNextPage = useCallback(() => {
    if (pageError) setAttempt((count) => count + 1);
    else setPages((count) => count + 1);
    setPageError(false);
  }, [pageError]);

  return {
    chats,
    archive: { status, hasNextPage, isFetchingNextPage: fetching, isFetchNextPageError: pageError, fetchNextPage },
  };
}

/**
 * Saved Pi chats, active from BB's sidebar data (which includes hidden
 * threads) and, with `withArchive`, archived from {@link usePiArchive}. An id
 * in both lists is shown as its active entry.
 */
export function usePiHistory({ withArchive }: { withArchive: boolean }) {
  const state = experimental_useSidebarThreads();
  const active = useMemo(() => state.threads.filter((thread) => isPiChat(thread) && !thread.isArchived), [state.threads]);
  const activeKey = useMemo(() => active.map((thread) => thread.id).sort().join(","), [active]);
  const { chats: archived, archive } = usePiArchive(activeKey, withArchive);
  const chats = useMemo<PiChatThread[]>(() => {
    const activeIds = new Set(active.map((thread) => thread.id));
    return [...active, ...archived.filter((thread) => !activeIds.has(thread.id))]
      .sort((left, right) => right.updatedAt - left.updatedAt);
  }, [active, archived]);
  return { status: state.status, projects: state.projects, chats, archive };
}
