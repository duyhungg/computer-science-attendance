"use client";

import type { GoogleSignInOut, TokenPair } from "./types";

const BASE = "/api/v1";
const ACCESS = "att_access";
const REFRESH = "att_refresh";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function saveTokens(t: TokenPair): void {
  localStorage.setItem(ACCESS, t.access_token);
  localStorage.setItem(REFRESH, t.refresh_token);
}

export function clearTokens(): void {
  localStorage.removeItem(ACCESS);
  localStorage.removeItem(REFRESH);
}

export function hasToken(): boolean {
  return typeof window !== "undefined" && !!localStorage.getItem(ACCESS);
}

async function refresh(): Promise<boolean> {
  const token = localStorage.getItem(REFRESH);
  if (!token) return false;
  const r = await fetch(`${BASE}/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: token }),
  });
  if (!r.ok) return false;
  saveTokens((await r.json()) as TokenPair);
  return true;
}

function errorMessage(body: unknown, status: number): string {
  if (body && typeof body === "object" && "detail" in body) {
    const d = (body as { detail: unknown }).detail;
    if (typeof d === "string") return d;
    if (Array.isArray(d)) return "Dữ liệu không hợp lệ";
  }
  return `Lỗi ${status}`;
}

/**
 * Full page load on purpose: api() runs outside React, and the session state must reset.
 * Client navigation is not enough: with cacheComponents, Next keeps visited pages (and their
 * React state, e.g. the previous user's data or an open dialog) alive in the background.
 */
export function hardNavigate(path: string): void {
  window.location.assign(path);
}

/** Sign out and drop everything the previous user's pages kept in memory. */
export function logout(): void {
  clearTokens();
  hardNavigate("/login");
}

/** Session expired, or a generated password still to replace: leave for the right page. */
function redirectIfNeeded(status: number, header: (name: string) => string | null): void {
  if (status === 401) {
    clearTokens();
    if (!window.location.pathname.startsWith("/login")) hardNavigate("/login");
  }
  // Accounts with a generated password must choose their own first (enforced by the API).
  if (status === 403 && header("X-Password-Change-Required") === "1") {
    if (!window.location.pathname.startsWith("/account/password")) hardNavigate("/account/password");
  }
}

export async function api<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const headers = new Headers(init.headers);
  const token = localStorage.getItem(ACCESS);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const r = await fetch(`${BASE}${path}`, { ...init, headers });
  if (r.status === 401 && retry && (await refresh())) return api<T>(path, init, false);
  redirectIfNeeded(r.status, (name) => r.headers.get(name));
  if (!r.ok) {
    let body: unknown = null;
    try {
      body = await r.json();
    } catch {
      /* not json */
    }
    throw new ApiError(r.status, errorMessage(body, r.status));
  }
  if (r.status === 204) return undefined as T;
  return (await r.json()) as T;
}

type XhrResult = { status: number; body: unknown; header: (name: string) => string | null };

function postWithProgress(path: string, body: FormData, onProgress: (fraction: number) => void): Promise<XhrResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${BASE}${path}`);
    const token = localStorage.getItem(ACCESS);
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total);
    };
    xhr.onerror = () => reject(new ApiError(0, "Mất kết nối mạng, vui lòng thử lại"));
    xhr.ontimeout = xhr.onerror;
    xhr.onload = () => {
      let parsed: unknown = null;
      try {
        parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        /* not json */
      }
      resolve({ status: xhr.status, body: parsed, header: (name) => xhr.getResponseHeader(name) });
    };
    xhr.send(body);
  });
}

/** POST a multipart form like api(), reporting upload progress (fetch cannot). */
export async function upload<T>(
  path: string,
  body: FormData,
  onProgress: (fraction: number) => void,
  retry = true,
): Promise<T> {
  const r = await postWithProgress(path, body, onProgress);
  if (r.status === 401 && retry && (await refresh())) return upload<T>(path, body, onProgress, false);
  redirectIfNeeded(r.status, r.header);
  if (r.status < 200 || r.status >= 300) throw new ApiError(r.status, errorMessage(r.body, r.status));
  return r.body as T;
}

export async function login(email: string, password: string): Promise<void> {
  const body = new URLSearchParams({ username: email, password });
  const r = await fetch(`${BASE}/auth/login`, { method: "POST", body });
  if (!r.ok) {
    const data: unknown = await r.json().catch(() => null);
    throw new ApiError(r.status, errorMessage(data, r.status));
  }
  saveTokens((await r.json()) as TokenPair);
}

/** Fetch a protected image and return an object URL for <img>/<svg>. */
export async function protectedImageUrl(path: string): Promise<string> {
  const token = localStorage.getItem(ACCESS);
  const r = await fetch(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!r.ok) throw new ApiError(r.status, "Không tải được ảnh");
  return URL.createObjectURL(await r.blob());
}

export async function downloadFile(path: string, filename: string): Promise<void> {
  const url = await protectedImageUrl(`${BASE}${path}`);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export async function changePassword(current_password: string, new_password: string): Promise<void> {
  const tokens = await api<TokenPair>("/auth/change-password", {
    method: "POST",
    body: JSON.stringify({ current_password, new_password }),
  });
  saveTokens(tokens);
}

/** Spreadsheet apps run cells that start with = + - @ as formulas: keep them as text. */
export function csvCell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Public: which sign-in methods are enabled. */
export type AuthProviders = { google_client_id?: string | null; google_code_flow?: boolean };

export async function authProviders(): Promise<AuthProviders> {
  const r = await fetch(`${BASE}/auth/providers`);
  return r.ok ? ((await r.json()) as AuthProviders) : {};
}

/** The app's own Google button: trade the popup's authorization code for a verified ID token. */
export async function exchangeGoogleCode(code: string, redirectUri: string): Promise<string> {
  const r = await fetch(`${BASE}/auth/google/code`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, redirect_uri: redirectUri }),
  });
  let body: unknown = null;
  try {
    body = await r.json();
  } catch {
    /* not json */
  }
  if (!r.ok) throw new ApiError(r.status, errorMessage(body, r.status));
  return (body as { credential: string }).credential;
}

/** A Google account with no account yet: ask for the student code, then call signupWithGoogle. */
export type GoogleSignup = { credential: string; email: string; full_name: string };

async function postPublic<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data: unknown = await r.json().catch(() => null);
  if (!r.ok) throw new ApiError(r.status, errorMessage(data, r.status));
  return data as T;
}

/** Signs in and returns null, or returns what the sign-up form needs (ADR 0005). */
export async function loginWithGoogle(credential: string): Promise<GoogleSignup | null> {
  const out = await postPublic<GoogleSignInOut>("/auth/google", { credential });
  if (out.signup) return { credential, ...out.signup };
  if (!out.access_token || !out.refresh_token) throw new ApiError(500, "Đăng nhập Google thất bại");
  saveTokens({ access_token: out.access_token, refresh_token: out.refresh_token, token_type: out.token_type });
  return null;
}

export async function signupWithGoogle(credential: string, student_code: string, full_name: string): Promise<void> {
  saveTokens(await postPublic<TokenPair>("/auth/google/signup", { credential, student_code, full_name }));
}

export async function linkGoogle(credential: string): Promise<void> {
  saveTokens(await api<TokenPair>("/auth/google/link", { method: "POST", body: JSON.stringify({ credential }) }));
}
