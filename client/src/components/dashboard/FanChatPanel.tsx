import axios from 'axios';
import {
  AlertCircle,
  ArrowDown,
  ChevronUp,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { extractApiErrorMessage } from '../../services/auth.service';
import { fetchChatHistory, postChatMessage } from '../../services/match.service';
import type { ChatMessage, ChatMessageEvent } from '../../types/match';

const MAX_CHAT_MESSAGES = 150;
const MAX_MESSAGE_LENGTH = 300;
const CHAT_PAGE_SIZE = 30;

interface FanChatPanelProps {
  matchId: string;
  liveChatMessage: ChatMessageEvent | null;
  isLiveConnected: boolean;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'F';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatMessageTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function FanChatPanel({
  matchId,
  liveChatMessage,
  isLiveConnected,
}: FanChatPanelProps) {
  const { user, isAuthenticated } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [sendPhase, setSendPhase] = useState<'idle' | 'checking' | 'sending'>('idle');
  const [moderationEnabled, setModerationEnabled] = useState(false);
  const [sendFeedback, setSendFeedback] = useState<{
    tone: 'success' | 'error' | 'warning';
    text: string;
    retryable?: boolean;
  } | null>(null);
  const [rateLimitSeconds, setRateLimitSeconds] = useState(0);
  const [unseenCount, setUnseenCount] = useState(0);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef(true);
  const hasConnectedOnceRef = useRef(false);
  const wasDisconnectedRef = useRef(false);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    setUnseenCount(0);
    nearBottomRef.current = true;
  }, []);

  const mergeMessages = useCallback((incoming: ChatMessage[], prepend: boolean) => {
    setMessages((prev) => {
      const byId = new Map<string, ChatMessage>();
      const source = prepend ? [...incoming, ...prev] : [...prev, ...incoming];
      for (const msg of source) {
        byId.set(msg.id, msg);
      }
      const ordered = [...byId.values()].sort((a, b) => {
        const diff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        return diff !== 0 ? diff : a.id.localeCompare(b.id);
      });
      return ordered.length > MAX_CHAT_MESSAGES
        ? ordered.slice(ordered.length - MAX_CHAT_MESSAGES)
        : ordered;
    });
  }, []);

  const loadInitialHistory = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const data = await fetchChatHistory(matchId, { limit: CHAT_PAGE_SIZE });
      setMessages(data.messages);
      setNextCursor(data.nextCursor);
      setHasMore(data.hasMore);
      setModerationEnabled(Boolean(data.moderationEnabled));
      requestAnimationFrame(() => scrollToBottom('auto'));
    } catch (error) {
      setLoadError(extractApiErrorMessage(error, 'Could not load chat messages right now.'));
    } finally {
      setIsLoading(false);
    }
  }, [matchId, scrollToBottom]);

  useEffect(() => {
    void loadInitialHistory();
  }, [loadInitialHistory]);

  // Recover missed messages cleanly once on true WebSocket reconnect (zero polling).
  useEffect(() => {
    if (isLiveConnected) {
      if (hasConnectedOnceRef.current && wasDisconnectedRef.current) {
        wasDisconnectedRef.current = false;
        void fetchChatHistory(matchId, { limit: CHAT_PAGE_SIZE })
          .then((data) => {
            mergeMessages(data.messages, false);
          })
          .catch(() => undefined);
      }
      hasConnectedOnceRef.current = true;
      return;
    }
    if (hasConnectedOnceRef.current) {
      wasDisconnectedRef.current = true;
    }
  }, [isLiveConnected, matchId, mergeMessages]);

  // Apply real-time WebSocket chat_message events deduplicated strictly by message ID.
  useEffect(() => {
    if (!liveChatMessage || liveChatMessage.matchId !== matchId) {
      return;
    }
    const incoming = liveChatMessage.message;
    let added = false;

    setMessages((prev) => {
      if (prev.some((m) => m.id === incoming.id)) {
        return prev;
      }
      added = true;
      const next = [...prev, incoming];
      return next.length > MAX_CHAT_MESSAGES
        ? next.slice(next.length - MAX_CHAT_MESSAGES)
        : next;
    });

    if (added || nearBottomRef.current) {
      if (nearBottomRef.current) {
        requestAnimationFrame(() => scrollToBottom('smooth'));
      } else {
        setUnseenCount((count) => count + 1);
      }
    }
  }, [liveChatMessage, matchId, scrollToBottom]);

  // Rate-limit countdown timer (driven strictly by server Retry-After header).
  useEffect(() => {
    if (rateLimitSeconds <= 0) {
      return;
    }
    const timer = window.setInterval(() => {
      setRateLimitSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [rateLimitSeconds]);

  function handleScroll(): void {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 80;
    nearBottomRef.current = nearBottom;
    if (nearBottom) {
      setUnseenCount(0);
    }
  }

  async function handleLoadEarlier(): Promise<void> {
    if (!nextCursor || isLoadingMore) {
      return;
    }
    setIsLoadingMore(true);
    try {
      const data = await fetchChatHistory(matchId, { before: nextCursor, limit: CHAT_PAGE_SIZE });
      mergeMessages(data.messages, true);
      setNextCursor(data.nextCursor);
      setHasMore(data.hasMore);
    } catch {
      // Keep existing loaded history intact.
    } finally {
      setIsLoadingMore(false);
    }
  }

  async function handleSend(): Promise<void> {
    const trimmed = draft.trim();
    if (!trimmed || isSending || rateLimitSeconds > 0 || trimmed.length > MAX_MESSAGE_LENGTH) {
      return;
    }

    setIsSending(true);
    setSendPhase(moderationEnabled ? 'checking' : 'sending');
    setSendFeedback(null);

    try {
      const { message } = await postChatMessage(matchId, trimmed);
      setDraft('');
      mergeMessages([message], false);
      setSendFeedback({
        tone: 'success',
        text: 'Message sent.',
      });
      requestAnimationFrame(() => scrollToBottom('smooth'));
    } catch (error) {
      if (axios.isAxiosError(error)) {
        const status = error.response?.status;
        if (status === 429) {
          const retryHeader = Number(error.response?.headers?.['retry-after']);
          const retryBody = Number(
            (error.response?.data as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds,
          );
          const waitSeconds =
            Number.isFinite(retryHeader) && retryHeader > 0
              ? Math.ceil(retryHeader)
              : Number.isFinite(retryBody) && retryBody > 0
                ? Math.ceil(retryBody)
                : 10;
          setRateLimitSeconds(waitSeconds);
          setSendFeedback({
            tone: 'warning',
            text: `Rate limit reached (max 5 messages per 10s). Wait ${waitSeconds}s.`,
          });
          return;
        }
        if (status === 422) {
          setSendFeedback({
            tone: 'error',
            text: extractApiErrorMessage(
              error,
              'Your message could not be posted because it violates community guidelines.',
            ),
          });
          return;
        }
        if (status === 503) {
          setSendFeedback({
            tone: 'warning',
            text: extractApiErrorMessage(
              error,
              'AI moderation is temporarily unavailable. Please try again.',
            ),
            retryable: true,
          });
          return;
        }
      }
      setSendFeedback({
        tone: 'error',
        text: extractApiErrorMessage(error, 'Could not send message right now.'),
        retryable: true,
      });
    } finally {
      setIsSending(false);
      setSendPhase('idle');
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void handleSend();
    }
  }

  const remainingChars = MAX_MESSAGE_LENGTH - draft.length;

  return (
    <section
      aria-label="Live fan chat"
      className="flex flex-col overflow-hidden rounded-2xl border border-border-subtle bg-navy-900"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-border-subtle/80 px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-white">Fan Chat</h2>
          {moderationEnabled ? (
            <span
              className="inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300"
              title="Messages are checked by server-side AI moderation"
            >
              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
              AI moderated
            </span>
          ) : null}
        </div>
        <span
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
            isLiveConnected
              ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300'
              : 'border-border-subtle bg-navy-850 text-slate-400'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${isLiveConnected ? 'bg-emerald-400' : 'bg-slate-500'}`}
            aria-hidden="true"
          />
          {isLiveConnected ? 'Live' : 'Offline'}
        </span>
      </div>

      {/* Messages area */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="relative h-64 overflow-y-auto px-3 py-3 sm:h-72 sm:px-4"
        aria-live="polite"
      >
        {isLoading ? (
          <div className="space-y-2.5" aria-busy="true" aria-label="Loading chat messages">
            {[1, 2, 3].map((row) => (
              <div
                key={row}
                className="h-12 animate-pulse rounded-xl border border-border-subtle/50 bg-navy-850"
              />
            ))}
          </div>
        ) : loadError ? (
          <div role="alert" className="flex h-full flex-col items-center justify-center text-center">
            <AlertCircle className="h-6 w-6 text-rose-400" aria-hidden="true" />
            <p className="mt-2 text-xs text-slate-300">{loadError}</p>
            <button
              type="button"
              onClick={() => void loadInitialHistory()}
              className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-navy-850 px-3 py-1.5 text-xs font-medium text-slate-100 hover:border-slate-500 focus-visible:outline-2 focus-visible:outline-emerald-400"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            {hasMore ? (
              <div className="text-center">
                <button
                  type="button"
                  disabled={isLoadingMore}
                  onClick={() => void handleLoadEarlier()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border-subtle bg-navy-850 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:text-white disabled:opacity-50"
                >
                  <ChevronUp className="h-3 w-3" aria-hidden="true" />
                  {isLoadingMore ? 'Loading...' : 'Load earlier messages'}
                </button>
              </div>
            ) : null}

            {messages.length === 0 ? (
              <div className="flex h-44 flex-col items-center justify-center text-center">
                <MessageSquare className="h-7 w-7 text-slate-500" aria-hidden="true" />
                <p className="mt-2 text-xs font-medium text-slate-300">No messages yet</p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {moderationEnabled
                    ? 'Be the first fan to share your reaction!'
                    : 'Be the first fan to share your reaction once live moderation is enabled.'}
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const isMine = user !== null && msg.userId === user.id;
                return (
                  <div
                    key={msg.id}
                    className={`flex items-start gap-2.5 rounded-xl border px-3 py-2 ${
                      isMine
                        ? 'border-emerald-500/35 bg-emerald-500/[0.08]'
                        : 'border-border-subtle/60 bg-navy-950/60'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                        isMine
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-navy-800 text-slate-300'
                      }`}
                    >
                      {getInitials(msg.displayName)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-xs font-semibold text-white">
                          {msg.displayName}
                          {isMine ? (
                            <span className="ml-1.5 text-[10px] font-medium text-emerald-300">
                              (You)
                            </span>
                          ) : null}
                        </span>
                        <time
                          dateTime={msg.createdAt}
                          className="shrink-0 text-[10px] text-slate-500 tabular-nums"
                        >
                          {formatMessageTime(msg.createdAt)}
                        </time>
                      </div>
                      {/* Rendered strictly as React plain text node to prevent XSS */}
                      <p className="mt-0.5 text-xs leading-relaxed break-words whitespace-pre-wrap text-slate-200">
                        {msg.text}
                      </p>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {unseenCount > 0 ? (
        <div className="flex justify-center border-t border-border-subtle/50 bg-navy-950/60 py-1.5">
          <button
            type="button"
            onClick={() => scrollToBottom('smooth')}
            className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/25"
          >
            <ArrowDown className="h-3 w-3" aria-hidden="true" />
            {unseenCount} new {unseenCount === 1 ? 'message' : 'messages'}
          </button>
        </div>
      ) : null}

      {/* Composer or Guest Prompt */}
      <div className="border-t border-border-subtle/80 bg-navy-950/50 p-3 sm:p-4">
        {!isAuthenticated ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-400">Sign in to join the live fan chat.</span>
            <div className="flex items-center gap-2">
              <Link
                to="/login"
                className="rounded-lg border border-border-subtle bg-navy-850 px-3 py-1.5 font-medium text-slate-100 hover:border-slate-500 focus-visible:outline-2 focus-visible:outline-emerald-400"
              >
                Log in
              </Link>
              <Link
                to="/signup"
                className="rounded-lg bg-emerald-500 px-3 py-1.5 font-semibold text-navy-950 hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-emerald-400"
              >
                Sign up
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {sendFeedback ? (
              <div
                role={sendFeedback.tone === 'error' ? 'alert' : 'status'}
                aria-live="polite"
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                  sendFeedback.tone === 'success'
                    ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-200'
                    : sendFeedback.tone === 'error'
                      ? 'border-rose-500/35 bg-rose-500/12 text-rose-200'
                      : 'border-amber-500/35 bg-amber-500/12 text-amber-200'
                }`}
              >
                <span>{sendFeedback.text}</span>
                {sendFeedback.retryable && draft.trim().length > 0 && rateLimitSeconds === 0 ? (
                  <button
                    type="button"
                    disabled={isSending}
                    onClick={() => void handleSend()}
                    className="inline-flex cursor-pointer items-center gap-1 rounded border border-current/30 px-2 py-0.5 font-medium hover:bg-white/10 disabled:opacity-50"
                  >
                    <RefreshCw className="h-3 w-3" aria-hidden="true" />
                    Retry
                  </button>
                ) : null}
              </div>
            ) : null}

            <div className="flex items-end gap-2">
              <label htmlFor="fan-chat-input" className="sr-only">
                Write a chat message
              </label>
              <textarea
                id="fan-chat-input"
                rows={2}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  if (sendFeedback && rateLimitSeconds === 0) {
                    setSendFeedback(null);
                  }
                }}
                onKeyDown={handleKeyDown}
                placeholder="Share a reaction (Enter to send, Shift+Enter for new line)..."
                disabled={isSending}
                className="min-h-[44px] flex-1 resize-none rounded-xl border border-border-subtle bg-navy-900 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none sm:text-sm"
              />
              <button
                type="button"
                aria-label="Send message"
                disabled={
                  isSending ||
                  rateLimitSeconds > 0 ||
                  draft.trim().length === 0 ||
                  remainingChars < 0
                }
                onClick={() => void handleSend()}
                className="inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-emerald-500 text-navy-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-navy-800 disabled:text-slate-500 focus-visible:outline-2 focus-visible:outline-emerald-400"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>
                {isSending
                  ? sendPhase === 'checking'
                    ? 'Checking message...'
                    : 'Sending...'
                  : rateLimitSeconds > 0
                    ? `Slow down — retry in ${rateLimitSeconds}s`
                    : moderationEnabled
                      ? '5 messages / 10s · AI moderation active'
                      : '5 messages / 10s · AI moderation unavailable'}
              </span>
              <span className={remainingChars < 0 ? 'font-semibold text-rose-400 tabular-nums' : 'tabular-nums'}>
                {draft.length}/{MAX_MESSAGE_LENGTH}
              </span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
