"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import { Clock, IdCard, LogOut } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { bearerHeaders } from "@/lib/client-auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Step = "loading" | "code" | "confirm" | "taken" | "reported" | "manual" | "pending";

class ApiError extends Error {
  constructor(message: string, public code: string) {
    super(message);
  }
}

const field = "h-11 border-border bg-black/40 text-foreground";

/** Popup wajib: menggantikan seluruh isi dashboard sampai nomor ID ICA akun ini cocok. */
export function IcaGate() {
  const { user, completeIca, skipIca, signOut } = useAuth();
  const [step, setStep] = useState<Step>("loading");
  const [revoked, setRevoked] = useState(false);
  const [memberCode, setMemberCode] = useState("");
  const [maskedName, setMaskedName] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const api = useCallback(
    async (body?: Record<string, string>) => {
      const response = await fetch("/api/ica", {
        method: body ? "POST" : "GET",
        headers: await bearerHeaders(user),
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new ApiError(data.error || "Gagal memproses. Coba lagi.", data.code || "");
      return data;
    },
    [user],
  );

  const checkStatus = useCallback(async () => {
    const data = await api();
    if (data.verified) return completeIca(data.role);
    setRevoked(data.status === "revoked");
    setStep(data.status === "pending" ? "pending" : "code");
  }, [api, completeIca]);

  useEffect(() => {
    checkStatus().catch((e: Error) => {
      setError(e.message);
      setStep("code");
    });
  }, [checkStatus]);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (e) {
      if (e instanceof ApiError && e.code === "taken") setStep("taken");
      else setError(e instanceof Error ? e.message : "Gagal memproses. Coba lagi.");
    } finally {
      setBusy(false);
    }
  };

  const back = () => {
    setError("");
    setStep("code");
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-4 text-foreground">
      <div role="dialog" aria-modal="true" aria-labelledby="ica-title" className="w-full max-w-md rounded-2xl border border-border bg-card p-5 sm:p-6">
        <div className="mb-5 flex items-center gap-3">
          <Image src="/logo-crown-new.png" alt="" width={40} height={40} />
          <div className="min-w-0">
            <h1 id="ica-title" className="text-lg font-bold text-foreground">Verifikasi ID card ICA</h1>
            <p className="truncate text-xs text-subtle">{user?.email}</p>
          </div>
        </div>

        {step === "loading" && <p className="py-6 text-center text-sm text-muted-foreground">Memuat...</p>}

        {step === "code" && (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run(async () => { setMaskedName((await api({ action: "lookup", memberCode })).maskedName); setStep("confirm"); }); }}>
            {revoked && <p className="rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm text-warning">Akses akun ini dicabut admin. Masukkan ID ICA milikmu sendiri, atau hubungi admin Crown.</p>}
            <p className="text-sm text-muted-foreground">Untuk membuka web Crown, masukkan nomor ID yang tertulis di ID card ICA kamu. Cukup sekali.</p>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">Nomor ID ICA</span>
              <Input autoFocus required value={memberCode} onChange={(e) => setMemberCode(e.target.value)} inputMode="numeric" autoComplete="off" placeholder="Contoh: 0032600000000" className={`${field} font-mono tracking-wider`} />
            </label>
            <p className="text-xs text-subtle">Nama dan tanggal lahirmu di ICA akan disimpan dan bisa dilihat admin Crown.</p>
            <Button type="submit" disabled={busy || !memberCode.trim()} className="h-11 w-full bg-primary text-primary-foreground hover:bg-primary-hover">{busy ? "Mencari..." : "Cek nomor ID"}</Button>
            <button type="button" onClick={() => { setError(""); setStep("manual"); }} className="w-full text-center text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">Saya tidak punya ID ICA</button>
          </form>
        )}

        {step === "confirm" && (
          <div className="space-y-4">
            <div className="rounded-xl border border-border bg-card p-4 text-center">
              <IdCard className="mx-auto mb-2 h-6 w-6 text-primary-hover" />
              <p className="text-sm text-muted-foreground">Apakah ini kamu?</p>
              <p className="mt-1 break-words text-lg font-bold text-foreground">{maskedName}</p>
              <p className="font-mono text-xs text-subtle">{memberCode}</p>
            </div>
            <p className="text-xs text-subtle">ID ini akan terhubung ke {user?.email} dan terlihat oleh admin. Jangan pakai ID orang lain.</p>
            <Button disabled={busy} onClick={() => void run(async () => completeIca((await api({ action: "claim", memberCode })).role))} className="h-11 w-full bg-primary text-primary-foreground hover:bg-primary-hover">{busy ? "Menyimpan..." : "Ya, ini saya"}</Button>
            <Button variant="outline" disabled={busy} onClick={back} className="h-11 w-full border-border bg-transparent">Bukan, ganti nomor</Button>
          </div>
        )}

        {step === "taken" && (
          <div className="space-y-4">
            <p className="rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm text-warning">Nomor ID {memberCode} sudah dipakai akun Google lain. Kalau itu akun lamamu, keluar lalu masuk dengan akun itu.</p>
            <Button disabled={busy} onClick={() => void run(async () => { await api({ action: "report", memberCode }); setStep("reported"); })} className="h-11 w-full bg-primary text-primary-foreground hover:bg-primary-hover">{busy ? "Mengirim..." : "Ini ID saya, laporkan ke admin"}</Button>
            <Button variant="outline" disabled={busy} onClick={back} className="h-11 w-full border-border bg-transparent">Ganti nomor</Button>
          </div>
        )}

        {step === "reported" && (
          <div className="space-y-4">
            <p className="rounded-lg border border-success/30 bg-success/10 p-3 text-sm text-success">Laporan terkirim. Setelah admin memeriksa, buka lagi halaman ini dan masukkan nomor ID-mu.</p>
            <Button variant="outline" onClick={back} className="h-11 w-full border-border bg-transparent">Kembali</Button>
          </div>
        )}

        {step === "manual" && (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api({ action: "manual", name }); setStep("pending"); }); }}>
            <p className="text-sm text-muted-foreground">Isi nama lengkapmu. Admin Crown akan memeriksa dulu sebelum akunmu bisa dibuka.</p>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">Nama lengkap</span>
              <Input autoFocus required minLength={3} maxLength={100} value={name} onChange={(e) => setName(e.target.value)} className={field} />
            </label>
            <Button type="submit" disabled={busy} className="h-11 w-full bg-primary text-primary-foreground hover:bg-primary-hover">{busy ? "Mengirim..." : "Kirim ke admin"}</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={back} className="h-11 w-full border-border bg-transparent">Kembali</Button>
          </form>
        )}

        {step === "pending" && (
          <div className="space-y-4">
            <div className="rounded-xl border border-border bg-card p-4 text-center">
              <Clock className="mx-auto mb-2 h-6 w-6 text-warning" />
              <p className="font-semibold text-foreground">Menunggu persetujuan admin</p>
              <p className="mt-1 text-sm text-muted-foreground">Hubungi admin Crown kalau belum dibuka juga.</p>
            </div>
            <Button disabled={busy} onClick={() => void run(checkStatus)} className="h-11 w-full bg-primary text-primary-foreground hover:bg-primary-hover">{busy ? "Mengecek..." : "Cek lagi"}</Button>
            <Button variant="outline" onClick={back} className="h-11 w-full border-border bg-transparent">Saya punya ID ICA</Button>
          </div>
        )}

        {error && <p role="alert" className="mt-4 rounded-lg border border-ribbon/40 bg-ribbon/10 p-3 text-sm text-[#F0606E]">{error}</p>}

        {skipIca && (
          <Button variant="outline" disabled={busy} onClick={skipIca} className="mt-4 h-11 w-full border-border bg-transparent">Nanti saja (khusus owner)</Button>
        )}

        <button onClick={() => void signOut()} className="mx-auto mt-5 flex items-center gap-1.5 text-xs text-subtle hover:text-foreground">
          <LogOut className="h-3.5 w-3.5" /> Keluar / ganti akun Google
        </button>
      </div>
    </div>
  );
}
