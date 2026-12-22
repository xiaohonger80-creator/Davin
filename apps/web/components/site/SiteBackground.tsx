"use client";

import { useEffect } from "react";

/** Angkor Wat background layer. The photo is attached after the page has loaded, then fades in (see .site-bg). */
export function SiteBackground() {
  useEffect(() => {
    const ready = () => document.documentElement.classList.add("bg-ready");
    if (document.readyState === "complete") ready();
    else {
      addEventListener("load", ready, { once: true });
      return () => removeEventListener("load", ready);
    }
  }, []);
  return <div className="site-bg" aria-hidden />;
}
