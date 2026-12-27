import { Bell, BellOff, BellRing, Loader2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { apiClient } from '../../services/api';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

interface WicketAlertButtonProps {
  matchId: string;
}

export function WicketAlertButton({ matchId }: WicketAlertButtonProps) {
  const { isAuthenticated } = useAuth();
  const isSupported =
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window;

  const [enabledOnServer, setEnabledOnServer] = useState<boolean>(false);
  const [vapidPublicKey, setVapidPublicKey] = useState<string | null>(null);
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void apiClient
      .get<{ enabled: boolean; vapidPublicKey: string | null }>(
        `/matches/${encodeURIComponent(matchId)}/push/key`,
      )
      .then((res) => {
        if (!active) return;
        setEnabledOnServer(Boolean(res.data.enabled && res.data.vapidPublicKey));
        setVapidPublicKey(res.data.vapidPublicKey);
      })
      .catch(() => {
        if (active) setEnabledOnServer(false);
      });
    return () => {
      active = false;
    };
  }, [matchId]);

  useEffect(() => {
    if (!isAuthenticated || !enabledOnServer || !isSupported) {
      setSubscribed(false);
      return;
    }
    let active = true;
    // Check THIS browser/device's actual PushSubscription first so another device
    // on the same account never falsely marks this device as subscribed.
    void (async () => {
      try {
        const registration = await navigator.serviceWorker.ready;
        const localSub = await registration.pushManager.getSubscription();
        if (!active) return;
        if (!localSub?.endpoint) {
          setSubscribed(false);
          return;
        }
        const res = await apiClient.post<{ enabled: boolean; subscribed: boolean }>(
          `/matches/${encodeURIComponent(matchId)}/push/status`,
          { endpoint: localSub.endpoint },
        );
        if (active) setSubscribed(Boolean(res.data.subscribed));
      } catch {
        if (active) setSubscribed(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [isAuthenticated, enabledOnServer, isSupported, matchId]);

  const handleToggle = useCallback(async () => {
    setMessage(null);
    if (!isSupported) {
      setMessage('Wicket push notifications are not supported in this browser.');
      return;
    }
    if (!enabledOnServer || !vapidPublicKey) {
      setMessage('Wicket push notifications are currently disabled on this server.');
      return;
    }
    if (!isAuthenticated) {
      setMessage('Sign in as a fan to enable wicket alerts.');
      return;
    }

    setBusy(true);
    try {
      const registration = await navigator.serviceWorker.ready;
      if (subscribed) {
        const existing = await registration.pushManager.getSubscription();
        if (existing) {
          await apiClient.delete(`/matches/${encodeURIComponent(matchId)}/push/subscribe`, {
            data: { endpoint: existing.endpoint },
          });
          await existing.unsubscribe();
        }
        setSubscribed(false);
        setMessage('Wicket alerts turned off.');
        return;
      }

      // Request permission ONLY after explicit user click.
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setMessage('Notification permission denied. Enable notifications in browser settings.');
        return;
      }

      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        setMessage('Could not create a valid push subscription.');
        return;
      }
      await apiClient.post(`/matches/${encodeURIComponent(matchId)}/push/subscribe`, {
        endpoint: json.endpoint,
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
      });
      setSubscribed(true);
      setMessage('Wicket alerts enabled.');
    } catch {
      setMessage('Unable to update wicket alert settings right now.');
    } finally {
      setBusy(false);
    }
  }, [isSupported, enabledOnServer, vapidPublicKey, isAuthenticated, subscribed, matchId]);

  const label = !isSupported
    ? 'Alerts unsupported'
    : subscribed
      ? 'Wicket alerts on'
      : 'Wicket alerts';

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => void handleToggle()}
        disabled={busy || !isSupported || !enabledOnServer}
        aria-pressed={subscribed}
        aria-label={subscribed ? 'Disable wicket push notifications' : 'Enable wicket push notifications'}
        title={
          !isSupported
            ? 'Push notifications are not supported in this browser'
            : !enabledOnServer
              ? 'Push notifications are not enabled on this server'
              : subscribed
                ? 'Click to turn off wicket alerts'
                : 'Click to receive push alerts when a wicket falls'
        }
        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-emerald-400 ${
          subscribed
            ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
            : 'border-border-subtle bg-navy-850 text-slate-200 hover:border-emerald-500/40 hover:text-white'
        }`}
      >
        {busy ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        ) : !isSupported ? (
          <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
        ) : subscribed ? (
          <BellRing className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
        ) : (
          <Bell className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        <span>{label}</span>
      </button>
      {message ? (
        <span role="status" aria-live="polite" className="text-[11px] text-slate-400">
          {message}
        </span>
      ) : null}
    </div>
  );
}
