"use client";

import { useEffect, useState, type FormEvent } from "react";

type ApiKey = {
  id: string;
  name: string;
  key_prefix: string;
  scopes: string[];
  rate_limit_per_minute: number;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
};

type Webhook = {
  id: string;
  url: string;
  events: string[];
  secret_prefix: string;
  active: boolean;
  created_at: string;
};

type OneTimeSecret = { label: string; value: string } | null;

export function DeveloperApiPanel() {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [webhooks, setWebhooks] = useState<Webhook[]>([]);
  const [keyName, setKeyName] = useState("Nauncely production");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [oneTimeSecret, setOneTimeSecret] = useState<OneTimeSecret>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function fetchDeveloperSettings() {
    const [keyResponse, webhookResponse] = await Promise.all([
      fetch("/api/developer/keys", { cache: "no-store" }),
      fetch("/api/developer/webhooks", { cache: "no-store" }),
    ]);
    if (!keyResponse.ok || !webhookResponse.ok) throw new Error("Could not load developer settings.");
    const [keyData, webhookData] = await Promise.all([keyResponse.json(), webhookResponse.json()]);
    return { keys: keyData.keys as ApiKey[], webhooks: webhookData.webhooks as Webhook[] };
  }

  useEffect(() => {
    let cancelled = false;
    fetchDeveloperSettings()
      .then((data) => {
        if (!cancelled) {
          setKeys(data.keys);
          setWebhooks(data.webhooks);
        }
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "Could not load developer settings.");
      });
    return () => { cancelled = true; };
  }, []);

  async function refresh() {
    const data = await fetchDeveloperSettings();
    setKeys(data.keys);
    setWebhooks(data.webhooks);
  }

  async function createKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/developer/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: keyName }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Could not create API key.");
      setOneTimeSecret({ label: "API key", value: data.key.secret });
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create API key.");
    } finally {
      setBusy(false);
    }
  }

  async function createWebhook(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/developer/webhooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: webhookUrl }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Could not create webhook.");
      setOneTimeSecret({ label: "Webhook signing secret", value: data.webhook.secret });
      setWebhookUrl("");
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create webhook.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(path: string, label: string) {
    if (!window.confirm(`${label} will be revoked. Continue?`)) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(path, { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? `Could not revoke ${label.toLowerCase()}.`);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : `Could not revoke ${label.toLowerCase()}.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-8 rounded-2xl border border-border bg-card p-6 shadow-[var(--shadow-card)]">
      <div className="mb-6">
        <p className="text-xs font-semibold uppercase tracking-[.16em] text-primary">Developer access</p>
        <h2 className="mt-1 text-xl font-semibold">Public API and webhooks</h2>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Create organization-scoped keys for message sending and status lookup. Secrets are shown once; store them in your server secret manager.
        </p>
      </div>

      {error && <p role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {oneTimeSecret && (
        <div className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <div className="font-semibold">Copy this {oneTimeSecret.label} now</div>
          <p className="mt-1 text-amber-900">Dispezo will not display it again.</p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <code className="min-w-0 flex-1 break-all rounded-lg bg-white px-3 py-2">{oneTimeSecret.value}</code>
            <button className="rounded-lg border border-amber-400 px-3 py-2 font-medium" onClick={() => navigator.clipboard.writeText(oneTimeSecret.value)}>Copy</button>
            <button className="rounded-lg border border-amber-400 px-3 py-2 font-medium" onClick={() => setOneTimeSecret(null)}>Dismiss</button>
          </div>
        </div>
      )}

      <div className="grid gap-8 lg:grid-cols-2">
        <div>
          <h3 className="font-semibold">API keys</h3>
          <form className="mt-3 flex gap-2" onSubmit={createKey}>
            <input className="min-w-0 flex-1 rounded-lg border border-input bg-background px-3 py-2 text-sm" value={keyName} onChange={(event) => setKeyName(event.target.value)} maxLength={80} aria-label="API key name" />
            <button disabled={busy || !keyName.trim()} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">Create key</button>
          </form>
          <div className="mt-4 space-y-2">
            {keys.length === 0 && <p className="text-sm text-muted-foreground">No API keys yet.</p>}
            {keys.map((key) => (
              <div key={key.id} className="flex items-center justify-between gap-3 rounded-xl border border-border p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{key.name} {key.revoked_at && <span className="text-red-600">· revoked</span>}</p>
                  <p className="mt-1 truncate font-mono text-xs text-muted-foreground">{key.key_prefix}… · {key.rate_limit_per_minute} requests/minute</p>
                </div>
                {!key.revoked_at && <button disabled={busy} onClick={() => remove(`/api/developer/keys/${key.id}`, "API key")} className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-xs font-medium disabled:opacity-50">Revoke</button>}
              </div>
            ))}
          </div>
        </div>

        <div>
          <h3 className="font-semibold">Status webhook</h3>
          <form className="mt-3 flex flex-col gap-2 sm:flex-row" onSubmit={createWebhook}>
            <input className="min-w-0 flex-1 rounded-lg border border-input bg-background px-3 py-2 text-sm" type="url" value={webhookUrl} onChange={(event) => setWebhookUrl(event.target.value)} placeholder="https://api.example.com/webhooks/dispezo" aria-label="Webhook URL" required />
            <button disabled={busy || !webhookUrl.trim()} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">Add endpoint</button>
          </form>
          <div className="mt-4 space-y-2">
            {webhooks.length === 0 && <p className="text-sm text-muted-foreground">No webhook endpoints yet.</p>}
            {webhooks.map((webhook) => (
              <div key={webhook.id} className="flex items-center justify-between gap-3 rounded-xl border border-border p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{webhook.url}</p>
                  <p className="mt-1 text-xs text-muted-foreground">message.status · secret {webhook.secret_prefix}…</p>
                </div>
                <button disabled={busy} onClick={() => remove(`/api/developer/webhooks/${webhook.id}`, "Webhook")} className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-xs font-medium disabled:opacity-50">Remove</button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
