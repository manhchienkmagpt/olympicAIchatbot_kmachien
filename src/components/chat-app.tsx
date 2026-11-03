"use client";

import {
  DownloadIcon,
  HistoryIcon,
  MenuIcon,
  MessageSquarePlusIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { Assistant } from "@/app/assistant";
import type {
  ChatSession,
  SessionSummary,
} from "@/lib/chat-types";
import { SESSION_TOKEN_LIMIT } from "@/lib/chat-types";
import { CHAT_MODEL_LABEL } from "@/lib/model-catalog";

function getOrCreateClientId() {
  const storageKey = "olympic-chatbot-client-id";
  const saved = window.localStorage.getItem(storageKey);
  if (saved) return saved;
  const created = crypto.randomUUID();
  window.localStorage.setItem(storageKey, created);
  return created;
}

async function readError(response: Response) {
  try {
    const data = (await response.json()) as { error?: string };
    return data.error ?? "Đã xảy ra lỗi không xác định.";
  } catch {
    return "Đã xảy ra lỗi không xác định.";
  }
}

export function ChatApp() {
  const [clientId] = useState(() =>
    typeof window === "undefined" ? "" : getOrCreateClientId(),
  );
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [activeSession, setActiveSession] = useState<ChatSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const apiFetch = useCallback(
    (input: RequestInfo | URL, init: RequestInit = {}) =>
      fetch(input, {
        ...init,
        cache: "no-store",
        headers: { ...init.headers, "x-client-id": clientId },
      }),
    [clientId],
  );

  const loadSessions = useCallback(async () => {
    if (!clientId) return;
    const response = await apiFetch("/api/sessions");
    if (!response.ok) throw new Error(await readError(response));
    const data = (await response.json()) as { sessions: SessionSummary[] };
    setSessions(data.sessions);
  }, [apiFetch, clientId]);

  const createSession = useCallback(async () => {
    if (!clientId) return;
    setError("");
    const response = await apiFetch("/api/sessions", {
      method: "POST",
    });
    if (!response.ok) throw new Error(await readError(response));
    const data = (await response.json()) as { session: ChatSession };
    setActiveSession(data.session);
    setSidebarOpen(false);
  }, [apiFetch, clientId]);

  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;

    const initialize = async () => {
      try {
        setLoading(true);
        await loadSessions();
        if (!cancelled) await createSession();
      } catch (caught) {
        if (!cancelled) {
          setError(
            caught instanceof Error ? caught.message : "Không thể khởi tạo ứng dụng.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void initialize();
    return () => {
      cancelled = true;
    };
  }, [clientId, createSession, loadSessions]);

  const openSession = async (id: string) => {
    try {
      setError("");
      const response = await apiFetch(`/api/sessions/${id}`);
      if (!response.ok) throw new Error(await readError(response));
      const data = (await response.json()) as { session: ChatSession };
      setActiveSession(data.session);
      setSidebarOpen(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không thể mở phiên.");
    }
  };

  const syncActiveSession = useCallback(async () => {
    if (!activeSession) return;
    try {
      const response = await apiFetch(`/api/sessions/${activeSession.id}`);
      if (response.ok) {
        const data = (await response.json()) as { session: ChatSession };
        setActiveSession((current) =>
          current?.id === data.session.id
            ? { ...current, ...data.session, messages: current.messages }
            : current,
        );
      }
      await loadSessions();
    } catch {
      // A later refresh will sync metadata; the streamed answer remains visible.
    }
  }, [activeSession, apiFetch, loadSessions]);

  const deleteSession = async (id: string) => {
    try {
      const response = await apiFetch(`/api/sessions/${id}`, { method: "DELETE" });
      if (!response.ok) throw new Error(await readError(response));
      await loadSessions();
      if (activeSession?.id === id) {
        await createSession();
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không thể xóa phiên.");
    }
  };

  const exportSession = async (id: string) => {
    try {
      const response = await apiFetch(`/api/sessions/${id}/export`);
      if (!response.ok) throw new Error(await readError(response));
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `chat-${id}.md`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Không thể xuất Markdown.",
      );
    }
  };

  if (loading) {
    return (
      <main className="grid min-h-dvh place-items-center bg-[#f7f7f5]">
        <div className="flex items-center gap-3 text-sm text-zinc-500">
          <SparklesIcon className="size-5 animate-pulse text-emerald-600" />
          Đang chuẩn bị không gian trò chuyện...
        </div>
      </main>
    );
  }

  const tokensUsed = activeSession?.tokensUsed ?? 0;
  const tokenPercent = Math.min(100, (tokensUsed / SESSION_TOKEN_LIMIT) * 100);
  const readOnly = tokensUsed >= SESSION_TOKEN_LIMIT;

  return (
    <main className="flex h-dvh overflow-hidden bg-[#f7f7f5] text-zinc-900">
      {sidebarOpen && (
        <button
          aria-label="Đóng lịch sử"
          className="fixed inset-0 z-30 bg-black/30 md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-[292px] flex-col border-r border-zinc-200 bg-[#efefec] transition-transform md:static md:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between px-4 pb-3 pt-5">
          <div className="flex items-center gap-2.5">
            <span className="grid size-9 place-items-center rounded-xl bg-zinc-900 text-white shadow-sm">
              <SparklesIcon className="size-4" />
            </span>
            <div>
              <p className="text-sm font-semibold tracking-tight">Olympic AI</p>
              <p className="text-[11px] text-zinc-500">Trợ lý độc lập theo phiên</p>
            </div>
          </div>
          <button
            className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-200 md:hidden"
            onClick={() => setSidebarOpen(false)}
            aria-label="Đóng menu"
          >
            <XIcon className="size-4" />
          </button>
        </div>

        <div className="px-3">
          <button
            onClick={() =>
              void createSession().catch((caught) =>
                setError(caught.message),
              )
            }
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-zinc-900 px-3 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-zinc-800"
          >
            <MessageSquarePlusIcon className="size-4" />
            Cuộc trò chuyện mới
          </button>
        </div>

        <div className="mt-6 flex items-center gap-2 px-4 text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-500">
          <HistoryIcon className="size-3.5" />
          Lịch sử
        </div>

        <div className="mt-2 flex-1 overflow-y-auto px-2 pb-4">
          {sessions.length === 0 ? (
            <p className="px-3 py-8 text-center text-xs leading-5 text-zinc-500">
              Các phiên đã trò chuyện sẽ xuất hiện tại đây.
            </p>
          ) : (
            <div className="space-y-1">
              {sessions.map((session) => (
                <div
                  key={session.id}
                  className={`group relative w-full rounded-xl transition ${
                    activeSession?.id === session.id
                      ? "bg-white shadow-sm ring-1 ring-zinc-200"
                      : "hover:bg-white/70"
                  }`}
                >
                  <button
                    onClick={() => void openSession(session.id)}
                    className="w-full px-3 py-2.5 pr-16 text-left"
                  >
                    <span className="block truncate text-sm font-medium">
                      {session.title}
                    </span>
                    <span className="mt-1 block text-[11px] text-zinc-500">
                      {new Date(session.updatedAt).toLocaleDateString("vi-VN")}
                    </span>
                  </button>
                  <span className="absolute bottom-2.5 right-2 flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100">
                    <button
                      title="Tải Markdown"
                      aria-label={`Tải ${session.title} dưới dạng Markdown`}
                      className="rounded-md p-1 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900"
                      onClick={() => void exportSession(session.id)}
                    >
                      <DownloadIcon className="size-3.5" />
                    </button>
                    <button
                      title="Xóa phiên"
                      aria-label={`Xóa ${session.title}`}
                      className="rounded-md p-1 text-zinc-500 hover:bg-red-50 hover:text-red-600"
                      onClick={() => void deleteSession(session.id)}
                    >
                      <Trash2Icon className="size-3.5" />
                    </button>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="border-t border-zinc-200 p-4">
          <p className="text-xs leading-5 text-zinc-500">
            Phiên mới không nhận bất kỳ ngữ cảnh nào từ lịch sử cũ.
          </p>
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col bg-white">
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-zinc-100 px-4 md:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              className="rounded-lg p-2 text-zinc-600 hover:bg-zinc-100 md:hidden"
              onClick={() => setSidebarOpen(true)}
              aria-label="Mở lịch sử"
            >
              <MenuIcon className="size-5" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold">
                {activeSession?.title ?? "Cuộc trò chuyện mới"}
              </h1>
              <p className="truncate text-[11px] text-zinc-500">
                {CHAT_MODEL_LABEL}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-4">
            <div className="w-24 sm:w-40">
              <div className="mb-1 flex justify-between text-[10px] text-zinc-500">
                <span>Token phiên</span>
                <span>{tokensUsed.toLocaleString("vi-VN")}/2.000</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-zinc-100">
                <div
                  className={`h-full rounded-full transition-all ${
                    tokenPercent > 85 ? "bg-amber-500" : "bg-emerald-500"
                  }`}
                  style={{ width: `${tokenPercent}%` }}
                />
              </div>
            </div>
          </div>
        </header>

        {error && (
          <div className="mx-4 mt-3 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700 md:mx-6">
            <span>{error}</span>
            <button
              onClick={() => setError("")}
              className="p-1"
              aria-label="Đóng lỗi"
            >
              <XIcon className="size-4" />
            </button>
          </div>
        )}

        <div className="min-h-0 flex-1">
          {activeSession && (
            <Assistant
              key={activeSession.id}
              session={activeSession}
              clientId={clientId}
              readOnly={readOnly}
              onFinished={syncActiveSession}
            />
          )}
        </div>
      </section>
    </main>
  );
}
