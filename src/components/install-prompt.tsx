"use client";

import { useState, useEffect, useCallback } from "react";
import { Download, X, Share, MoreVertical } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let globalDeferredPrompt: BeforeInstallPromptEvent | null = null;

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    globalDeferredPrompt = e as BeforeInstallPromptEvent;
  });
}

type Platform = "android" | "ios-safari" | "ios-chrome" | "desktop" | "unknown";

function detectPlatform(): Platform {
  if (typeof window === "undefined") return "unknown";
  const ua = navigator.userAgent;

  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  if (isIOS) {
    // CriOS = Chrome on iOS
    if (/CriOS/i.test(ua)) return "ios-chrome";
    return "ios-safari";
  }

  if (/Android/i.test(ua)) return "android";
  return "desktop";
}

export function InstallPrompt() {
  const [canInstall, setCanInstall] = useState(false);
  const [isInstalled, setIsInstalled] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [platform, setPlatform] = useState<Platform>("unknown");

  // Listen for re-show event (from InstallLink)
  useEffect(() => {
    const handler = () => {
      setDismissed(false);
      localStorage.removeItem("pwa-dismissed-at");
    };
    window.addEventListener("pwa-show-install", handler);
    return () => window.removeEventListener("pwa-show-install", handler);
  }, []);

  useEffect(() => {
    if (
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as any).standalone
    ) {
      setIsInstalled(true);
      return;
    }

    setPlatform(detectPlatform());

    const dismissedAt = localStorage.getItem("pwa-dismissed-at");
    if (dismissedAt) {
      const daysAgo =
        (Date.now() - parseInt(dismissedAt)) / (1000 * 60 * 60 * 24);
      if (daysAgo < 7) {
        setDismissed(true);
      } else {
        localStorage.removeItem("pwa-dismissed-at");
      }
    }

    if (globalDeferredPrompt) setCanInstall(true);

    const handler = (e: Event) => {
      e.preventDefault();
      globalDeferredPrompt = e as BeforeInstallPromptEvent;
      setCanInstall(true);
    };

    const installedHandler = () => {
      setIsInstalled(true);
      globalDeferredPrompt = null;
      setCanInstall(false);
    };

    window.addEventListener("beforeinstallprompt", handler);
    window.addEventListener("appinstalled", installedHandler);

    return () => {
      window.removeEventListener("beforeinstallprompt", handler);
      window.removeEventListener("appinstalled", installedHandler);
    };
  }, []);

  const handleInstall = useCallback(async () => {
    if (globalDeferredPrompt) {
      try {
        await globalDeferredPrompt.prompt();
        const { outcome } = await globalDeferredPrompt.userChoice;
        if (outcome === "accepted") setIsInstalled(true);
      } catch (e) {
        // prompt() can only be called once
      }
      globalDeferredPrompt = null;
      setCanInstall(false);
    }
  }, []);

  const handleDismiss = () => {
    setDismissed(true);
    localStorage.setItem("pwa-dismissed-at", Date.now().toString());
  };

  if (isInstalled || dismissed) return null;

  return (
    <div className="surface relative p-4">
      <button
        onClick={handleDismiss}
        className="absolute top-2 right-2 p-1.5 rounded-full text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors z-10"
        aria-label="Tutup"
      >
        <X className="h-4 w-4" />
      </button>

      <div className="flex items-center gap-3 mb-3">
        <div className="flex-shrink-0 rounded-lg bg-primary/15 p-2.5 text-primary">
          <Download className="h-5 w-5" />
        </div>
        <div>
          <h3 className="font-bold text-foreground text-sm sm:text-base">
            Install CrownHub di HP kamu
          </h3>
          <p className="text-xs text-muted-foreground">
            Buka langsung dari home screen — tanpa buka browser!
          </p>
        </div>
      </div>

      {/* Auto Install Button (Chrome Android with prompt) */}
      {canInstall && (
        <button
          onClick={handleInstall}
          className="tap w-full rounded-lg bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover mb-3"
        >
          Install sekarang
        </button>
      )}

      {/* iOS (Chrome or Safari — same steps, must use Safari) */}
      {!canInstall && (platform === "ios-chrome" || platform === "ios-safari") && (
        <div className="space-y-2.5">
          {platform === "ios-chrome" && (
            <div className="rounded-lg bg-warning/10 border border-warning/25 p-3 mb-1">
              <p className="text-xs text-warning">
                💡 Buka halaman ini di <strong>Safari</strong> dulu, lalu ikuti langkah di bawah.
              </p>
            </div>
          )}
          <p className="text-xs font-semibold text-foreground">
            Cara Install di iPhone:
          </p>
          <div className="flex items-start gap-3 rounded-lg bg-card border border-border p-3">
            <div className="flex-shrink-0 w-7 h-7 rounded-full bg-secondary flex items-center justify-center text-foreground font-bold text-xs mt-0.5">
              1
            </div>
            <div className="text-sm text-foreground/80">
              <p>Buka <strong className="text-foreground">Safari</strong>, ketik di address bar:</p>
              <p className="mt-1 font-mono text-xs text-warning bg-black/30 rounded px-2 py-1 select-all">app.crownallstar.com</p>
            </div>
          </div>
          <div className="flex items-start gap-3 rounded-lg bg-card border border-border p-3">
            <div className="flex-shrink-0 w-7 h-7 rounded-full bg-secondary flex items-center justify-center text-foreground font-bold text-xs mt-0.5">
              2
            </div>
            <div className="text-sm text-foreground/80">
              <p>Tap tombol <Share className="inline h-4 w-4 text-info -mt-0.5 mx-0.5" /> <strong className="text-foreground">Share</strong> di <strong className="text-foreground">bawah layar</strong> (kotak dengan panah ke atas)</p>
            </div>
          </div>
          <div className="flex items-start gap-3 rounded-lg bg-card border border-border p-3">
            <div className="flex-shrink-0 w-7 h-7 rounded-full bg-secondary flex items-center justify-center text-foreground font-bold text-xs mt-0.5">
              3
            </div>
            <div className="text-sm text-foreground/80">
              <p>Scroll ke bawah di menu Share, cari dan tap:</p>
              <p className="mt-1 inline-flex items-center gap-1.5 bg-secondary rounded-lg px-3 py-1.5 text-foreground font-medium text-xs">
                <span className="text-base">➕</span> Add to Home Screen
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3 rounded-lg bg-card border border-border p-3">
            <div className="flex-shrink-0 w-7 h-7 rounded-full bg-secondary flex items-center justify-center text-foreground font-bold text-xs mt-0.5">
              4
            </div>
            <div className="text-sm text-foreground/80">
              <p>Tap <strong className="text-foreground">&quot;Add&quot;</strong> di kanan atas — selesai! 🎉</p>
              <p className="text-xs text-subtle mt-1">Icon CrownHub akan muncul di home screen kamu</p>
            </div>
          </div>
        </div>
      )}

      {/* Android Chrome (no prompt yet) */}
      {!canInstall && platform === "android" && (
        <div className="space-y-2.5">
          <p className="text-xs font-semibold text-foreground">
            Cara Install (Chrome):
          </p>
          <div className="flex items-center gap-3 rounded-lg bg-card border border-border p-3">
            <div className="flex-shrink-0 w-7 h-7 rounded-full bg-secondary flex items-center justify-center text-foreground font-bold text-xs">
              1
            </div>
            <span className="text-sm text-foreground/80">
              Tap{" "}
              <MoreVertical className="inline h-4 w-4 text-foreground/80 -mt-0.5 mx-0.5" />{" "}
              <strong className="text-foreground">(titik tiga)</strong> di kanan atas
            </span>
          </div>
          <div className="flex items-center gap-3 rounded-lg bg-card border border-border p-3">
            <div className="flex-shrink-0 w-7 h-7 rounded-full bg-secondary flex items-center justify-center text-foreground font-bold text-xs">
              2
            </div>
            <span className="text-sm text-foreground/80">
              Pilih{" "}
              <strong className="text-foreground">
                &quot;Add to Home screen&quot;
              </strong>{" "}
              atau{" "}
              <strong className="text-foreground">&quot;Install app&quot;</strong>
            </span>
          </div>
          <div className="flex items-center gap-3 rounded-lg bg-card border border-border p-3">
            <div className="flex-shrink-0 w-7 h-7 rounded-full bg-secondary flex items-center justify-center text-foreground font-bold text-xs">
              3
            </div>
            <span className="text-sm text-foreground/80">
              Tap <strong className="text-foreground">&quot;Install&quot;</strong> —
              selesai! 🎉
            </span>
          </div>
        </div>
      )}

      {!canInstall && platform === "desktop" && (
        <div className="space-y-2.5">
          <p className="text-xs font-semibold text-foreground">
            Cara Install (Desktop Chrome):
          </p>
          <div className="flex items-center gap-3 rounded-lg bg-card border border-border p-3">
            <div className="flex-shrink-0 w-7 h-7 rounded-full bg-secondary flex items-center justify-center text-foreground font-bold text-xs">
              1
            </div>
            <span className="text-sm text-foreground/80">
              Klik icon <strong className="text-foreground">install (⊕)</strong> di address bar
            </span>
          </div>
          <div className="flex items-center gap-3 rounded-lg bg-card border border-border p-3">
            <div className="flex-shrink-0 w-7 h-7 rounded-full bg-secondary flex items-center justify-center text-foreground font-bold text-xs">
              2
            </div>
            <span className="text-sm text-foreground/80">
              Klik <strong className="text-foreground">&quot;Install&quot;</strong> — selesai! 🎉
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Small footer link to re-show the install banner after dismiss.
 * Only visible when app is not installed and banner was dismissed.
 */
export function InstallLink() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    // Show link only if dismissed and not in standalone
    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as any).standalone;

    if (isStandalone) return;

    const dismissedAt = localStorage.getItem("pwa-dismissed-at");
    if (dismissedAt) {
      setShow(true);
    }
  }, []);

  if (!show) return null;

  return (
    <button
      onClick={() => {
        window.dispatchEvent(new Event("pwa-show-install"));
        setShow(false);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }}
      className="text-xs text-warning hover:text-warning transition-colors"
    >
      📲 Install CrownHub di HP
    </button>
  );
}
