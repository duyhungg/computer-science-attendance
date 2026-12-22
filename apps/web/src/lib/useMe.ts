"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, hasToken, session } from "./api";
import type { Me } from "./types";

/** The signed-in account: known at once after the first page, and refreshed in the background. */
export function useMe(): { me: Me | null; loading: boolean } {
  const [me, setMe] = useState<Me | null>(session.me);
  const [loading, setLoading] = useState(!session.me);
  const router = useRouter();
  useEffect(() => {
    if (!hasToken()) {
      router.replace("/login");
      return;
    }
    api<Me>("/auth/me")
      .then((m) => {
        session.me = m;
        setMe(m);
      })
      .catch(() => setMe(session.me)) // a network error keeps the page; a 401 cleared it
      .finally(() => setLoading(false));
  }, [router]);
  return { me, loading };
}
