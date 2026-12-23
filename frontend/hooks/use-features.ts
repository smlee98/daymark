import { useSyncExternalStore } from "react";

import { hasScmCapability, type ScmCapabilities } from "@/lib/scm-capabilities";
import { api, AUTH_CHANGED, getJwt, type ApiError } from "@/lib/api";

export interface FeatureState {
  enabled: boolean;
  configured: boolean;
  connected: boolean;
  can_manage: boolean;
}

export interface Features {
  scm: FeatureState & ScmCapabilities;
  llm: FeatureState;
  mcp: FeatureState & { opted_in: boolean; usable: boolean };
  public_api_url: string | null;
}

interface Snapshot {
  features: Features | null;
  loading: boolean;
  error: string | null;
}

const EMPTY: Snapshot = { features: null, loading: false, error: null };
const listeners = new Set<() => void>();
let snapshot = EMPTY;
let session: string | null = null;
let request: { controller: AbortController; result?: Promise<void> } | null = null;

function publish(next: Snapshot) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

function syncSession() {
  const jwt = getJwt();
  if (jwt === session) return;
  request?.controller.abort();
  request = null;
  session = jwt;
  publish(EMPTY);
}

export function refreshFeatures(): Promise<void> {
  syncSession();
  if (!session) return Promise.resolve();
  if (request?.result) return request.result;

  const controller = new AbortController();
  const pending: NonNullable<typeof request> = { controller };
  const applies = () => !controller.signal.aborted && request === pending && getJwt() === session;
  request = pending;
  pending.result = api<Features>("/features", { signal: controller.signal })
    .then((features) => {
      if (applies()) publish({ features, loading: false, error: null });
    })
    .catch((error: ApiError) => {
      if (applies()) publish({ ...EMPTY, error: error?.message || "연동 상태를 불러오지 못했습니다" });
    })
    .finally(() => {
      if (request === pending) request = null;
    });
  publish({ ...snapshot, loading: true, error: null });
  return pending.result;
}

function onAuthChange() {
  if (getJwt() !== session) void refreshFeatures();
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) {
    window.addEventListener(AUTH_CHANGED, onAuthChange);
    window.addEventListener("storage", onAuthChange);
  }
  listeners.add(listener);
  syncSession();
  if (session && !snapshot.features && !snapshot.error && !request) void refreshFeatures();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.removeEventListener(AUTH_CHANGED, onAuthChange);
      window.removeEventListener("storage", onAuthChange);
    }
  };
}

export function useFeatures() {
  const state = useSyncExternalStore(subscribe, () => getJwt() === session ? snapshot : EMPTY, () => EMPTY);
  return { ...state, refresh: refreshFeatures };
}

export function isConfigured(feature?: FeatureState) {
  return !!feature?.enabled && feature.configured;
}

export function isConnected(feature?: FeatureState) {
  return isConfigured(feature) && !!feature?.connected;
}

export function hasGitGuide(scm?: Features["scm"]) {
  return !!scm && isConfigured(scm) && hasScmCapability(scm, "webhooks");
}

export function isFeatureTabAvailable(tab: string, features: Features | null) {
  switch (tab) {
    case "scm":
      return isConfigured(features?.scm);
    case "scmmanage":
      return isConnected(features?.scm);
    case "mcp":
      return !!features?.mcp.can_manage;
    case "guide":
      return !!features?.mcp.usable || hasGitGuide(features?.scm);
    default:
      return true;
  }
}
