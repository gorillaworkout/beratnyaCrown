"use client";

import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Megaphone, Receipt, Users, Trophy, ChevronRight, FileText, CalendarDays, ExternalLink, Dumbbell, Flag, Plus, Trash2, RefreshCw, Pencil, Check, X } from "lucide-react";
import { useState, useEffect } from "react";
import { useAuth } from "@/lib/auth-context";
import { db } from "@/lib/firebase";
import { collection, onSnapshot, doc, deleteDoc, addDoc, updateDoc, orderBy, query } from "firebase/firestore";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { InstallPrompt, InstallLink } from "@/components/install-prompt";
import { EditableInfoSection } from "@/components/editable-info-section";
import { PlanInfoSection } from "@/components/plan-info-section";
import { PaymentMethods } from "@/components/payment-methods";
import { PageHeader } from "@/components/app-shell";
import { NextSessionCard } from "@/components/next-session-card";

const glassCardClass =
  "border-border bg-card text-foreground transition-all hover:bg-white/[0.07]";

type Milestone = {
  id: string;
  date: string;
  title: string;
  description: string;
  status: "done" | "current" | "upcoming" | "delayed";
};

type FinanceNeed = {
  id?: string;
  itemName: string;
  estimatedPrice: number;
  status: 'BELUM_DIBELI' | 'SUDAH_DIBELI';
};

export default function InfoDashboardPage() {
  const { user, isAdmin } = useAuth();

  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [isMilestonesLoading, setIsMilestonesLoading] = useState(true);

  const [needs, setNeeds] = useState<FinanceNeed[]>([]);

  // Form State for Admin
  const [newDate, setNewDate] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");

  // State for Editing
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDate, setEditDate] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const [editDesc, setEditDesc] = useState("");

  useEffect(() => {
    const q = query(collection(db, "crown-milestones"), orderBy("date", "asc"));
    const unsub = onSnapshot(q, (snapshot) => {
      const ms: Milestone[] = [];
      snapshot.forEach((doc) => {
        ms.push({ id: doc.id, ...doc.data() } as Milestone);
      });
      setMilestones(ms);
      setIsMilestonesLoading(false);
    });

    const qNeeds = query(collection(db, "crown_finance_needs"), orderBy("createdAt", "desc"));
    const unsubNeeds = onSnapshot(qNeeds, (snapshot) => {
      const ns: FinanceNeed[] = [];
      snapshot.forEach((doc) => {
        ns.push({ id: doc.id, ...doc.data() } as FinanceNeed);
      });
      setNeeds(ns);
    });

    return () => {
      unsub();
      unsubNeeds();
    };
  }, []);

  const handleAddMilestone = async () => {
    if (!newDate || !newTitle) return;
    await addDoc(collection(db, "crown-milestones"), {
      date: newDate,
      title: newTitle,
      description: newDesc,
      status: "upcoming"
    });
    setNewDate("");
    setNewTitle("");
    setNewDesc("");
  };

  const handleDeleteMilestone = async (id: string) => {
    if (confirm("Hapus milestone ini?")) {
      await deleteDoc(doc(db, "crown-milestones", id));
    }
  };

  const handleStatusChange = async (id: string, currentStatus: Milestone["status"]) => {
    const nextStatus = currentStatus === "upcoming" ? "current" : currentStatus === "current" ? "done" : currentStatus === "done" ? "delayed" : "upcoming";
    await updateDoc(doc(db, "crown-milestones", id), { status: nextStatus });
  };

  const startEditing = (ms: Milestone) => {
    setEditingId(ms.id);
    setEditDate(ms.date);
    setEditTitle(ms.title);
    setEditDesc(ms.description || "");
  };

  const cancelEditing = () => {
    setEditingId(null);
    setEditDate("");
    setEditTitle("");
    setEditDesc("");
  };

  const handleUpdateMilestone = async (id: string) => {
    if (!editDate || !editTitle) return;
    await updateDoc(doc(db, "crown-milestones", id), {
      date: editDate,
      title: editTitle,
      description: editDesc,
    });
    cancelEditing();
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case "done": return "bg-success/15 border-success/30 text-success";
      case "current": return "bg-warning/15 border-warning/30 text-warning animate-pulse";
      case "delayed": return "bg-ribbon/15 border-ribbon/40 text-[#F0606E]";
      default: return "bg-secondary/20 border-border text-muted-foreground";
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case "done": return "✅";
      case "current": return "🔥";
      case "delayed": return "⚠️";
      default: return "⏳";
    }
  };

  const firstName = (user?.displayName || "").split(" ")[0];
  const pendingNeeds = needs.filter(n => n.status === 'BELUM_DIBELI');
  const pendingNeedsTotal = pendingNeeds.reduce((sum, n) => sum + n.estimatedPrice, 0);

  return (
    <main className="page">
      <div className="space-y-8">
        <PageHeader
          title={`Halo${firstName ? `, ${firstName}` : ""}`}
          description="Jadwal, tagihan dan kabar terbaru tim Crown Allstar."
        />

        <NextSessionCard />

        <InstallPrompt />

        <div className="pt-2">
          <h2 className="display mb-4 text-3xl text-foreground">Target & Timeline Tim
          </h2>

          <Card className="mb-6 border-border bg-card text-foreground">
            <CardHeader className="pb-3 border-b border-border">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-lg text-foreground">Roadmap Menuju Kejurda 2026</CardTitle>
                  <CardDescription className="mt-1 text-muted-foreground">
                    Target tim dari minggu ke minggu.
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-6">

              <div className="relative border-l-2 border-border ml-3 md:ml-4 space-y-6">

                {isMilestonesLoading ? (
                  <p className="text-muted-foreground ml-6 text-sm">Memuat timeline...</p>
                ) : milestones.length === 0 ? (
                  <p className="text-muted-foreground ml-6 text-sm">Belum ada target yang dibuat.</p>
                ) : milestones.map((ms, index) => (
                  <div key={ms.id} className="relative pl-6 md:pl-8 group">
                    <div className={`absolute -left-[9px] top-1.5 h-4 w-4 rounded-full border-2 border-card flex items-center justify-center text-[8px]
                      ${ms.status === 'done' ? 'bg-success' : ms.status === 'current' ? 'bg-primary ring-2 ring-primary/30' : ms.status === 'delayed' ? 'bg-ribbon' : 'bg-secondary'}
                    `}>
                    </div>

                    <div className={`p-4 rounded-xl border border-border transition-all
                      ${ms.status === 'current' ? 'border-primary/40 bg-primary/[0.06]' : 'bg-secondary/40'}
                    `}>
                      {editingId === ms.id ? (
                        <div className="space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div className="space-y-1">
                              <label className="text-xs text-muted-foreground">Tanggal</label>
                              <Input type="date" value={editDate} onChange={e => setEditDate(e.target.value)} className="bg-black/40 border-border text-foreground h-8 text-sm" />
                            </div>
                            <div className="space-y-1">
                              <label className="text-xs text-muted-foreground">Judul</label>
                              <Input type="text" value={editTitle} onChange={e => setEditTitle(e.target.value)} className="bg-black/40 border-border text-foreground h-8 text-sm" />
                            </div>
                          </div>
                          <div className="space-y-1">
                            <label className="text-xs text-muted-foreground">Keterangan Tambahan</label>
                            <Input type="text" value={editDesc} onChange={e => setEditDesc(e.target.value)} className="bg-black/40 border-border text-foreground h-8 text-sm" />
                          </div>
                          <div className="flex items-center gap-2 pt-2">
                            <button onClick={() => handleUpdateMilestone(ms.id)} className="text-xs flex items-center gap-1 text-success bg-success/10 hover:bg-success/15 px-3 py-1.5 rounded transition-colors border border-success/25">
                              <Check className="h-3 w-3" /> Simpan Perubahan
                            </button>
                            <button onClick={cancelEditing} className="text-xs flex items-center gap-1 text-muted-foreground hover:text-foreground bg-secondary hover:bg-secondary/70 px-3 py-1.5 rounded transition-colors border border-border">
                              <X className="h-3 w-3" /> Batal
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex flex-wrap items-start justify-between gap-3 mb-2">
                            <div>
                              <p className="mb-1 text-xs font-medium text-muted-foreground">
                                {new Date(ms.date).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                              </p>
                              <h3 className={`text-lg font-bold ${ms.status === 'done' ? 'text-foreground/80 line-through decoration-success/50' : ms.status === 'delayed' ? 'text-muted-foreground line-through decoration-ribbon/60' : 'text-foreground'}`}>
                                {ms.title}
                              </h3>
                            </div>
                            <Badge className={`${getStatusColor(ms.status)} px-2 py-0.5 flex items-center gap-1.5 cursor-pointer select-none`} onClick={() => isAdmin && handleStatusChange(ms.id, ms.status)}>
                              <span>{getStatusIcon(ms.status)}</span>
                              <span className="capitalize text-xs font-semibold">{ms.status === 'current' ? 'In Progress' : ms.status === 'delayed' ? 'Tertunda' : ms.status}</span>
                            </Badge>
                          </div>

                          {ms.description && (
                            <p className={`text-sm ${ms.status === 'done' ? 'text-subtle' : ms.status === 'delayed' ? 'text-muted-foreground' : 'text-foreground/80'}`}>
                              {ms.description}
                            </p>
                          )}

                          {isAdmin && (
                            <div className="flex flex-wrap items-center gap-1.5 mt-3">
                              <button onClick={() => startEditing(ms)} className="tap inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs text-foreground hover:bg-secondary">
                                <Pencil className="h-3 w-3" /> Edit
                              </button>
                              <button onClick={() => handleDeleteMilestone(ms.id)} className="tap inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs text-[#F0606E] hover:bg-ribbon/10">
                                <Trash2 className="h-3 w-3" /> Hapus
                              </button>
                              <button onClick={() => handleStatusChange(ms.id, ms.status)} className="tap inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs text-foreground hover:bg-secondary">
                                <RefreshCw className="h-3 w-3" /> Ubah Status
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {isAdmin && (
                <div className="mt-8 pt-6 border-t border-border">
                  <h4 className="mb-3 flex items-center gap-2 text-sm font-semibold text-foreground">
                    <Plus className="h-4 w-4" /> Tambah target
                  </h4>
                  <div className="grid sm:grid-cols-2 md:grid-cols-4 gap-3 items-end">
                    <div className="space-y-1 md:col-span-1">
                      <label className="text-xs text-muted-foreground">Tanggal</label>
                      <Input type="date" value={newDate} onChange={e => setNewDate(e.target.value)} className="bg-black/20 border-border text-foreground [color-scheme:dark] h-9" />
                    </div>
                    <div className="space-y-1 md:col-span-1">
                      <label className="text-xs text-muted-foreground">Judul Target</label>
                      <Input type="text" placeholder="Contoh: Mulai Running" value={newTitle} onChange={e => setNewTitle(e.target.value)} className="bg-black/20 border-border text-foreground h-9" />
                    </div>
                    <div className="space-y-1 md:col-span-2 flex gap-2">
                      <div className="flex-1 space-y-1">
                        <label className="text-xs text-muted-foreground">Keterangan Tambahan</label>
                        <Input type="text" placeholder="Detail..." value={newDesc} onChange={e => setNewDesc(e.target.value)} className="bg-black/20 border-border text-foreground h-9" />
                      </div>
                      <div className="flex items-end">
                        <Button onClick={handleAddMilestone} disabled={!newTitle || !newDate} className="h-9 bg-primary hover:bg-primary-hover text-primary-foreground px-3">
                          Tambah
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

            </CardContent>
          </Card>
        </div>

        <PaymentMethods />

        <div className="grid gap-6 md:grid-cols-2">
          <div className="space-y-6">
            <h2 className="display mb-4 text-3xl text-foreground">Administrasi & Keuangan
            </h2>

            <PlanInfoSection />

            <p className="pt-2 text-sm font-medium text-muted-foreground">Pengumuman</p>
            <EditableInfoSection category="finance" />

          </div>

          <div className="space-y-6">
            <h2 className="display mb-4 text-3xl text-foreground">Event & Kompetisi
            </h2>

            <p className="text-sm font-medium text-muted-foreground">Pengumuman</p>
            <EditableInfoSection category="event" />
          </div>
        </div>

        <details className="surface group p-4">
          <summary className="cursor-pointer list-none text-sm font-medium text-muted-foreground">
            <span className="mr-2 inline-block transition-transform group-open:rotate-90">›</span>
            Arsip: tugas latihan libur Lebaran (18–30 Maret)
          </summary>
          <div className="mt-4">

          <Card className="border-border bg-background text-foreground">
            <CardHeader className="pb-3 border-b border-border">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-lg text-foreground">Wajib untuk Semua Atlet!</CardTitle>
                  <CardDescription className="mt-1 text-muted-foreground">
                    Selama libur latihan, setiap atlet wajib menyetor video bukti latihan.
                  </CardDescription>
                </div>
                
              </div>
            </CardHeader>
            <CardContent className="pt-4">
              <div className="grid sm:grid-cols-2 gap-4 mb-6">
                <div className="rounded-xl bg-card p-4 border border-border">
                  <div className="flex items-center gap-2 mb-2">
                    <Dumbbell className="h-4 w-4 text-primary" />
                    <h3 className="font-semibold text-foreground">Target Latihan</h3>
                  </div>
                  <ul className="list-disc pl-5 text-sm text-foreground/80 space-y-1">
                    <li><strong className="text-primary-hover">2x Set</strong> Strength Training</li>
                    <li><strong className="text-warning">2x Set</strong> Cardio Training</li>
                    <li>Waktu bebas (18 - 30 Maret)</li>
                  </ul>
                </div>
                <div className="rounded-xl bg-card p-4 border border-border">
                  <div className="flex items-center gap-2 mb-2">
                    <ExternalLink className="h-4 w-4 text-success" />
                    <h3 className="font-semibold text-foreground">Upload Bukti Video</h3>
                  </div>
                  <div className="space-y-2 mt-3">
                    <a href="https://drive.google.com/drive/folders/1aq6-xg0TJoeqFgJmaT1ZDPXIHfo0YlvV?usp=drive_link" target="_blank" rel="noreferrer" className="flex items-center justify-between p-2 rounded bg-primary/10 hover:bg-primary/15 border border-primary/30 transition-colors">
                      <span className="text-xs font-medium text-primary-hover">Upload Strength</span>
                      <ChevronRight className="h-3 w-3 text-primary" />
                    </a>
                    <a href="https://drive.google.com/drive/folders/1TkGCEmdf2OlVsHcCqvIa74Ea0lDZeirf?usp=sharing" target="_blank" rel="noreferrer" className="flex items-center justify-between p-2 rounded bg-warning/10 hover:bg-warning/15 border border-warning/25 transition-colors">
                      <span className="text-xs font-medium text-warning">Upload Cardio</span>
                      <ChevronRight className="h-3 w-3 text-warning" />
                    </a>
                  </div>
                </div>
              </div>

              <div className="grid gap-6 lg:grid-cols-2">
                <div className="overflow-x-auto rounded-xl border border-border bg-black/20">
                  <div className="bg-secondary py-2 px-3 border-b border-border">
                    <h4 className="font-semibold text-foreground text-sm">💪 STRENGTH TRAINING (Lower & Upper)</h4>
                  </div>
                  <Table>
                    <TableHeader>
                      <TableRow className="border-border hover:bg-transparent">
                        <TableHead className="text-muted-foreground text-xs">Gerakan</TableHead>
                        <TableHead className="text-muted-foreground text-xs text-center w-20">Repetisi</TableHead>
                        <TableHead className="text-muted-foreground text-xs text-center w-16">Set</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      <TableRow className="border-border hover:bg-secondary">
                        <TableCell className="text-sm font-medium"><a href="https://www.youtube.com/watch?v=CVaEhXotL7M" target="_blank" className="hover:text-primary transition-colors flex items-center gap-1">Squat Jumps <ExternalLink className="h-2.5 w-2.5" /></a></TableCell>
                        <TableCell className="text-sm text-center">10</TableCell>
                        <TableCell className="text-sm text-center">3</TableCell>
                      </TableRow>
                      <TableRow className="border-border hover:bg-secondary">
                        <TableCell className="text-sm font-medium"><a href="https://www.youtube.com/watch?v=IODxDxX7oi4" target="_blank" className="hover:text-primary transition-colors flex items-center gap-1">Push up <ExternalLink className="h-2.5 w-2.5" /></a></TableCell>
                        <TableCell className="text-sm text-center">15</TableCell>
                        <TableCell className="text-sm text-center">3</TableCell>
                      </TableRow>
                      <TableRow className="border-border hover:bg-secondary">
                        <TableCell className="text-sm font-medium"><a href="https://www.youtube.com/watch?v=L8fvypPrzzs" target="_blank" className="hover:text-primary transition-colors flex items-center gap-1">Walking Lunges <ExternalLink className="h-2.5 w-2.5" /></a></TableCell>
                        <TableCell className="text-sm text-center">20</TableCell>
                        <TableCell className="text-sm text-center">3</TableCell>
                      </TableRow>
                      <TableRow className="border-border hover:bg-secondary">
                        <TableCell className="text-sm font-medium"><a href="https://www.youtube.com/watch?v=pSHjTRCQxIw" target="_blank" className="hover:text-primary transition-colors flex items-center gap-1">Plank <ExternalLink className="h-2.5 w-2.5" /></a></TableCell>
                        <TableCell className="text-sm text-center">30 Sec</TableCell>
                        <TableCell className="text-sm text-center">3</TableCell>
                      </TableRow>
                      <TableRow className="border-border hover:bg-secondary">
                        <TableCell className="text-sm font-medium"><a href="https://www.youtube.com/watch?v=-M4-G8p8fmc" target="_blank" className="hover:text-primary transition-colors flex items-center gap-1">Calf Raises <ExternalLink className="h-2.5 w-2.5" /></a></TableCell>
                        <TableCell className="text-sm text-center">20</TableCell>
                        <TableCell className="text-sm text-center">3</TableCell>
                      </TableRow>
                      <TableRow className="border-border hover:bg-secondary">
                        <TableCell className="text-sm font-medium"><a href="https://www.youtube.com/watch?v=FjjdDItXEQQ" target="_blank" className="hover:text-primary transition-colors flex items-center gap-1">Handstand <ExternalLink className="h-2.5 w-2.5" /></a></TableCell>
                        <TableCell className="text-sm text-center">30 Sec</TableCell>
                        <TableCell className="text-sm text-center">3</TableCell>
                      </TableRow>
                      <TableRow className="border-border hover:bg-secondary">
                        <TableCell className="text-sm font-medium"><a href="https://www.youtube.com/watch?v=WxgJS48wf1M" target="_blank" className="hover:text-primary transition-colors flex items-center gap-1">Handstand Pushup <ExternalLink className="h-2.5 w-2.5" /></a></TableCell>
                        <TableCell className="text-sm text-center">5</TableCell>
                        <TableCell className="text-sm text-center">3</TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </div>

                <div className="overflow-x-auto rounded-xl border border-border bg-black/20">
                  <div className="bg-secondary py-2 px-3 border-b border-border">
                    <h4 className="font-semibold text-foreground text-sm">🏃‍♀️ CARDIO TRAINING</h4>
                  </div>
                  <Table>
                    <TableHeader>
                      <TableRow className="border-border hover:bg-transparent">
                        <TableHead className="text-muted-foreground text-xs">Gerakan</TableHead>
                        <TableHead className="text-muted-foreground text-xs text-center w-20">Repetisi</TableHead>
                        <TableHead className="text-muted-foreground text-xs text-center w-16">Set</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      <TableRow className="border-border hover:bg-secondary">
                        <TableCell className="text-sm font-medium"><a href="https://www.youtube.com/watch?v=auBLPXO8Fww" target="_blank" className="hover:text-warning transition-colors flex items-center gap-1">Burpee <ExternalLink className="h-2.5 w-2.5" /></a></TableCell>
                        <TableCell className="text-sm text-center">10</TableCell>
                        <TableCell className="text-sm text-center">3</TableCell>
                      </TableRow>
                      <TableRow className="border-border hover:bg-secondary">
                        <TableCell className="text-sm font-medium"><a href="https://www.youtube.com/watch?v=nmwgirgXLYM" target="_blank" className="hover:text-warning transition-colors flex items-center gap-1">Mountain Climber <ExternalLink className="h-2.5 w-2.5" /></a></TableCell>
                        <TableCell className="text-sm text-center">30 Sec</TableCell>
                        <TableCell className="text-sm text-center">3</TableCell>
                      </TableRow>
                      <TableRow className="border-border hover:bg-secondary">
                        <TableCell className="text-sm font-medium"><a href="https://www.youtube.com/watch?v=DfjpR6dzLVg" target="_blank" className="hover:text-warning transition-colors flex items-center gap-1">High Knees <ExternalLink className="h-2.5 w-2.5" /></a></TableCell>
                        <TableCell className="text-sm text-center">30 Sec</TableCell>
                        <TableCell className="text-sm text-center">3</TableCell>
                      </TableRow>
                      <TableRow className="hover:bg-secondary">
                        <TableCell className="text-sm font-medium"><a href="https://www.youtube.com/watch?v=9FGilxCbdz8" target="_blank" className="hover:text-warning transition-colors flex items-center gap-1">Bicycle Crunches <ExternalLink className="h-2.5 w-2.5" /></a></TableCell>
                        <TableCell className="text-sm text-center">30 Sec</TableCell>
                        <TableCell className="text-sm text-center">3</TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </div>
              </div>
            </CardContent>
          </Card>
          </div>
        </details>

        {/* TEMPORARILY HIDDEN SECTION - PERATURAN & PANDUAN TIM 
<!-- General Info / SOP -->
        <div className="pt-4">
          <h2 className="display mb-4 text-3xl text-foreground">Peraturan & Panduan Tim
          </h2>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="group flex cursor-pointer items-center justify-between rounded-xl border border-border bg-card p-4 transition-all hover:bg-secondary">
              <div className="flex items-center gap-3">
                <div className="rounded-lg bg-info/20 p-2 text-info">
                  <FileText className="h-5 w-5" />
                </div>
                <div>
                  <p className="font-medium text-foreground">SOP Latihan</p>
                  <p className="text-xs text-muted-foreground">Aturan keterlambatan & izin</p>
                </div>
              </div>
              <ChevronRight className="h-5 w-5 text-subtle transition-transform group-hover:translate-x-1 group-hover:text-white" />
            </div>

            <div className="group flex cursor-pointer items-center justify-between rounded-xl border border-border bg-card p-4 transition-all hover:bg-secondary">
              <div className="flex items-center gap-3">
                <div className="rounded-lg bg-ribbon/15 p-2 text-[#F0606E]">
                  <FileText className="h-5 w-5" />
                </div>
                <div>
                  <p className="font-medium text-foreground">Sistem Hukuman</p>
                  <p className="text-xs text-muted-foreground">Panduan fisik & denda</p>
                </div>
              </div>
              <ChevronRight className="h-5 w-5 text-subtle transition-transform group-hover:translate-x-1 group-hover:text-white" />
            </div>

            <div className="group flex cursor-pointer items-center justify-between rounded-xl border border-border bg-card p-4 transition-all hover:bg-secondary">
              <div className="flex items-center gap-3">
                <div className="rounded-lg bg-success/15 p-2 text-success">
                  <FileText className="h-5 w-5" />
                </div>
                <div>
                  <p className="font-medium text-foreground">Struktur Tim</p>
                  <p className="text-xs text-muted-foreground">Kapten & Pengurus 2026</p>
                </div>
              </div>
              <ChevronRight className="h-5 w-5 text-subtle transition-transform group-hover:translate-x-1 group-hover:text-white" />
            </div>
          </div>
        </div>
*/}


        <div className="pt-8 mb-4">
          <h2 className="display mb-4 text-3xl text-foreground">Struktur Pengurus Tim (2026)
          </h2>

          <Card className="border-info/20 bg-info/10 text-foreground">
            <CardHeader className="pb-4 border-b border-border">
              <CardTitle className="text-lg text-foreground">Jajaran Kepengurusan Crown Allstar</CardTitle>
              <CardDescription className="text-muted-foreground mt-1">
                Daftar pengurus yang bertanggung jawab atas operasional dan kebutuhan tim. Jangan ragu untuk menghubungi mereka sesuai divisinya masing-masing.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-6">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                
                <div className="rounded-xl border border-border bg-secondary/40 p-4 space-y-3">
                  <h3 className="font-semibold text-foreground text-sm border-b border-border pb-2 ">Pimpinan Tim</h3>
                  <div className="space-y-2">
                    <div className="flex flex-col">
                      <span className="text-foreground font-medium">Bayu</span>
                      <span className="text-xs text-muted-foreground">Captain</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="text-foreground font-medium">Dilla</span>
                      <span className="text-xs text-muted-foreground">Co-Captain</span>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-secondary/40 p-4 space-y-3">
                  <h3 className="font-semibold text-foreground text-sm border-b border-border pb-2 ">Divisi Keuangan</h3>
                  <div className="space-y-2">
                    <div className="flex flex-col">
                      <span className="text-foreground font-medium">Yuni</span>
                      <span className="text-xs text-muted-foreground">Bendahara Tabungan</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="text-foreground font-medium">Nanda & Aisa</span>
                      <span className="text-xs text-muted-foreground">Bendahara Harian (Daily)</span>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-secondary/40 p-4 space-y-3">
                  <h3 className="font-semibold text-foreground text-sm border-b border-border pb-2 ">Logistik & Medis</h3>
                  <div className="space-y-2">
                    <div className="flex flex-col">
                      <span className="text-foreground font-medium">Amay</span>
                      <span className="text-xs text-muted-foreground">Kepala Logistik</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="text-foreground font-medium">Zaidan</span>
                      <span className="text-xs text-muted-foreground">Co-Logistik</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="text-foreground font-medium">Malika</span>
                      <span className="text-xs text-muted-foreground">P3K / Medis</span>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-secondary/40 p-4 space-y-3">
                  <h3 className="font-bold text-muted-foreground-hover text-sm border-b border-border pb-2 ">Humas & Kreatif</h3>
                  <div className="space-y-2">
                    <div className="flex flex-col">
                      <span className="text-foreground font-medium">Lula & Renan</span>
                      <span className="text-xs text-muted-foreground">Humas (Konten & Sponsor)</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="text-foreground font-medium">Malika</span>
                      <span className="text-xs text-muted-foreground">Desain Kaos / Merchandise</span>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-secondary/40 p-4 space-y-3">
                  <h3 className="font-semibold text-foreground text-sm border-b border-border pb-2 ">Official & Lapangan</h3>
                  <div className="space-y-2">
                    <div className="flex flex-col">
                      <span className="text-foreground font-medium">Adeo</span>
                      <span className="text-xs text-muted-foreground">Liaison Officer (LO) / Official</span>
                    </div>
                  </div>
                </div>

              </div>
            </CardContent>
          </Card>
        </div>

        <div className="mt-8 border-t border-border pt-6 text-center space-y-3">
          <p className="text-xs text-subtle">
            Punya pertanyaan terkait informasi di atas? Silakan hubungi pengurus tim atau pelatih.
          </p>
          <InstallLink />

        </div>
      </div>
    </main>
  );
}

