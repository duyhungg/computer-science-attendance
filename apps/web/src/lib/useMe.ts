"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, hasToken } from "./api";
import type { Me } from "./types";

export function useMe(): { me: Me | null; loading: boolean } {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  useEffect(() => {
    if (!hasToken()) {
      router.replace("/login");
      return;
    }
    api<Me>("/auth/me")
      .then(setMe)
      .catch(() => setMe(null))
      .finally(() => setLoading(false));
  }, [router]);
  return { me, loading };
}
