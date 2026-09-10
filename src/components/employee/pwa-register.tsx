"use client";

import { useEffect } from "react";

export function PwaRegister() {
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // Installability is a nice-to-have, not a functional requirement
        // — silently skip if registration fails (e.g. unsupported browser).
      });
    }
  }, []);

  return null;
}
