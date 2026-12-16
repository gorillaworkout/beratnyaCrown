"use client";

import { createContext, useCallback, useContext, useEffect, useState, ReactNode } from "react";
import { auth, db } from "./firebase";
import {
  User,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as firebaseSignOut,
  onAuthStateChanged,
} from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";

const OWNER_EMAIL = "darmawanbayu1@gmail.com";

type AuthContextType = {
  user: User | null;
  loading: boolean;
  isAdmin: boolean;
  role: string;
  isViewer: boolean;
  accessDenied: string;
  /** true sampai nomor ID ICA akun ini cocok; dashboard diganti popup verifikasi. */
  needsIca: boolean;
  completeIca: (role: string) => void;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  isAdmin: false,
  role: "athlete",
  isViewer: false,
  accessDenied: "",
  needsIca: false,
  completeIca: () => {},
  signInWithGoogle: async () => {},
  signOut: async () => {},
});

export function useAuth() {
  return useContext(AuthContext);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [role, setRole] = useState("athlete");
  const [accessDenied, setAccessDenied] = useState("");
  const [needsIca, setNeedsIca] = useState(false);

  const applyProfile = (firebaseUser: User, data: { role?: string; icaVerified?: boolean } | undefined) => {
    const owner = firebaseUser.email === OWNER_EMAIL;
    const verified = owner || data?.icaVerified === true;
    const userRole = data?.role || "athlete";
    setRole(userRole);
    setIsAdmin(owner || (verified && userRole === "admin"));
    setNeedsIca(!verified);
  };

  const completeIca = useCallback((nextRole: string) => {
    setRole(nextRole);
    setIsAdmin(nextRole === "admin" || auth.currentUser?.email === OWNER_EMAIL);
    setNeedsIca(false);
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      // Tahan dashboard sampai status ID ICA akun ini diketahui.
      if (firebaseUser) setLoading(true);
      setUser(firebaseUser);
      if (firebaseUser) {
        try {
          const athleteRef = doc(db, "crown-athletes", firebaseUser.uid);
          const athleteSnap = await getDoc(athleteRef);
          if (!athleteSnap.exists()) {
            const response = await fetch("/api/auth/access", {
              method: "POST",
              headers: { Authorization: `Bearer ${await firebaseUser.getIdToken()}` },
            });
            if (!response.ok) {
              const payload = (await response.json().catch(() => ({}))) as { error?: string };
              setAccessDenied(payload.error || "Login gagal. Silakan coba lagi.");
              await firebaseSignOut(auth);
              setUser(null);
              setRole("athlete");
              setIsAdmin(false);
              setLoading(false);
              return;
            }
            applyProfile(firebaseUser, (await getDoc(athleteRef)).data());
          } else {
            applyProfile(firebaseUser, athleteSnap.data());
          }
          setAccessDenied("");
        } catch (error) {
          console.error("Error upserting athlete:", error);
          // Profil gagal dibaca: popup akan menanyakan status ke server lagi.
          applyProfile(firebaseUser, undefined);
        }

        // Catat kunjungan. Satu catatan per sesi tab supaya refresh halaman
        // tidak membanjiri koleksi. Gagal mencatat tidak boleh memblokir login.
        try {
          const key = `crown-login-logged-${firebaseUser.uid}`;
          if (!sessionStorage.getItem(key)) {
            sessionStorage.setItem(key, "1");
            const coordsRaw = localStorage.getItem("crown-share-gps-coords");
            void firebaseUser.getIdToken().then((token) => fetch("/api/login-log", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                coords: coordsRaw ? JSON.parse(coordsRaw) : null,
              }),
            })).catch(() => {});
          }
        } catch {
          // sessionStorage bisa diblokir di mode privat — abaikan.
        }
      } else {
        setRole("athlete");
        setIsAdmin(false);
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const signInWithGoogle = async () => {
    setAccessDenied("");
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({
      prompt: 'select_account'
    });
    
    try {
      await signInWithPopup(auth, provider);
    } catch (err: any) {
      console.error("Login error:", err);
      // Ignore user cancellation
      if (
        err.code === "auth/cancelled-popup-request" ||
        err.code === "auth/popup-closed-by-user"
      ) {
        return;
      }
      
      // Jika diblokir oleh In-App Browser (WhatsApp/Line/Instagram)
      if (err.code === "auth/popup-blocked" || err.message?.toLowerCase().includes("popup")) {
        alert("Pop-up diblokir. Jika Anda membuka dari WhatsApp/Line/Instagram, silakan klik tombol titik tiga (⋮) di pojok kanan atas dan pilih 'Buka di Chrome/Safari'.");
        return;
      }
      
      throw err;
    }
  };

  const signOut = async () => {
    await firebaseSignOut(auth);
  };

  return (
    <AuthContext.Provider value={{ user, loading, isAdmin, role, isViewer: role === "viewer", accessDenied, needsIca, completeIca, signInWithGoogle, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}
