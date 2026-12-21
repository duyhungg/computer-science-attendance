"use client";

/*
 * The app's own Google sign-in, as a full-page redirect (no popup).
 *
 * A popup cannot hand the code back: Google's sign-in pages send Cross-Origin-Opener-Policy,
 * which cuts the popup off from the page that opened it (window.opener is null on return, and
 * the popup looks "closed" at once). So the whole page goes to Google and comes back to
 * /google-callback, which finishes the sign-in and leaves what the login page must show
 * (the sign-up form, or an error) in sessionStorage.
 */

import { type GoogleSignup, exchangeGoogleCode, loginWithGoogle } from "@/lib/api";

const STATE_KEY = "att_google_state";
const RESULT_KEY = "att_google_result";

export type GoogleResult = { signup?: GoogleSignup; error?: string };

export function callbackUrl(): string {
  return `${window.location.origin}/google-callback`;
}

/** Go to Google's account chooser (consent only the first time). */
export function startGoogleSignIn(clientId: string): void {
  const state = crypto.randomUUID();
  sessionStorage.setItem(STATE_KEY, state);
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: callbackUrl(),
    response_type: "code",
    scope: "openid email profile",
    prompt: "select_account",
    access_type: "online",
    state,
  }).toString();
  window.location.assign(url.toString());
}

function leave(result: GoogleResult | null): void {
  if (result) sessionStorage.setItem(RESULT_KEY, JSON.stringify(result));
  window.location.replace("/login");
}

/** On /google-callback: check the state, trade the code, sign in; then leave the page. */
export async function finishGoogleSignIn(query: URLSearchParams): Promise<void> {
  const expected = sessionStorage.getItem(STATE_KEY);
  sessionStorage.removeItem(STATE_KEY);
  const code = query.get("code");
  const error = query.get("error");
  if (error === "access_denied") return leave(null); // closed the chooser or refused
  // A code we did not ask for (state missing or different) is never used: login CSRF.
  if (error || !code || !expected || query.get("state") !== expected) {
    return leave({ error: "Đăng nhập Google không thành công, vui lòng thử lại" });
  }
  try {
    const credential = await exchangeGoogleCode(code, callbackUrl());
    const signup = await loginWithGoogle(credential);
    if (signup) return leave({ signup });
    window.location.replace("/");
  } catch (err) {
    leave({ error: err instanceof Error ? err.message : "Đăng nhập Google thất bại" });
  }
}

/** On /login: what the callback left to show, once. */
export function takeGoogleResult(): GoogleResult | null {
  const raw = sessionStorage.getItem(RESULT_KEY);
  sessionStorage.removeItem(RESULT_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as GoogleResult;
  } catch {
    return null;
  }
}
