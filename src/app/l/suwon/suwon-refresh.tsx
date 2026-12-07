"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function SuwonRefresh({ enabled, manual = false }: { enabled: boolean; manual?: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [enabled, router]);
  return manual ? (
    <button type="button" className="rounded-lg bg-emerald-600 px-6 py-3 font-bold" onClick={() => router.refresh()}>
      다시 확인
    </button>
  ) : null;
}
