"use client";

/* Google Identity Services ("Sign in with Google"), loaded from Google on demand, for Google's
   own button. Only the typed subset this app uses is declared. The app's own button does not
   need it: see GoogleButton (OAuth popup to /google-callback). */

type CredentialResponse = { credential: string };

type GsiButtonOptions = {
  type?: "standard" | "icon";
  theme?: "outline" | "filled_blue" | "filled_black";
  size?: "large" | "medium" | "small";
  text?: "signin_with" | "continue_with" | "signup_with" | "signin";
  shape?: "rectangular" | "pill" | "circle" | "square";
  logo_alignment?: "left" | "center";
  width?: number;
  locale?: string;
};

type GoogleAccountsId = {
  initialize(options: {
    client_id: string;
    callback: (r: CredentialResponse) => void;
    ux_mode?: "popup" | "redirect";
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
  }): void;
  renderButton(parent: HTMLElement, options: GsiButtonOptions): void;
  disableAutoSelect(): void;
};

type GoogleAccounts = { id: GoogleAccountsId };

declare global {
  interface Window {
    google?: { accounts: GoogleAccounts };
  }
}

const SRC = "https://accounts.google.com/gsi/client";
let loading: Promise<GoogleAccounts> | null = null;

export function loadGoogleAccounts(): Promise<GoogleAccounts> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts);
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SRC;
    script.async = true;
    script.defer = true;
    script.onload = () =>
      window.google?.accounts?.id ? resolve(window.google.accounts) : reject(new Error("GIS missing"));
    script.onerror = () => {
      loading = null;
      reject(new Error("Không tải được Google"));
    };
    document.head.appendChild(script);
  });
  return loading;
}

export async function loadGoogleIdentity(): Promise<GoogleAccountsId> {
  return (await loadGoogleAccounts()).id;
}
