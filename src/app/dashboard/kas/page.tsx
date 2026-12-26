"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Calculator, CheckCircle2, Plus, XCircle, Wallet, ArrowUpCircle, ArrowDownCircle, Trash2, TrendingUp, Download } from "lucide-react";
import {

  getKasAthletes,
  getKasRecordsByDate,
  getKasSummary,
  saveKasRecord,
  getKasTransactions,
  addKasTransaction,
  deleteKasTransaction,
  getAllKasRecords,
  getTrainingDates,
  addCustomTrainingEvent,
  getKasDebts,
  addKasDebt,
  setKasDebtSettled,
  deleteKasDebt,
  getTrainingSessionsForMonth,
} from "@/lib/firebase/kas";
import type { KasAthlete, KasRecord, KasTransaction, KasDebt, TransactionType } from "@/lib/types/kas";
import { addIsoDays, type TrainingSession } from "@/lib/team-schedule";
import { KAS_STATUS_OPTIONS, kasStatusOf, kasStatusPatch, type KasStatus } from "@/lib/kas-status";
import { format } from "date-fns";
import { id as idLocale } from "date-fns/locale";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/app-shell";
import { useAuth } from "@/lib/auth-context";
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { kasOutstanding, kasPaidAmount, nextTrainingDates, reconcileKasPayment } from "@/lib/kas-payment";
import { arrearsRows, countsForArrears } from "@/lib/arrears";
import { kasCityBalance, monthlyProjection, sessionDatesForCity, summarizeCityKas, summarizeCityTransactions } from "@/lib/kas-city";
import { csvTable } from "@/lib/csv";
import { jakartaDateString } from "@/lib/jakarta-date";
import { newRequestId, sendMutation } from "@/lib/savings-client";

export default function KasPage() {
  const [activeTab, setActiveTab] = useState<"daily" | "debt" | "transactions" | "recap">("daily");

  const [athletes, setAthletes] = useState<KasAthlete[]>([]);
  // Roster lengkap tanpa filter (dipakai mencocokkan user login dengan atletnya;
  // `athletes` di atas sudah difilter bebas kas/vakum).
  const [allAthletes, setAllAthletes] = useState<KasAthlete[]>([]);
  const [records, setRecords] = useState<KasRecord[]>([]);
  const [transactions, setTransactions] = useState<KasTransaction[]>([]);
  const [allRecords, setAllRecords] = useState<KasRecord[]>([]);
  const [selectedDate, setSelectedDate] = useState(""); // Will be set on first load
  const { user } = useAuth();
  const [isKasAdmin, setIsKasAdmin] = useState(false);
  const [cityFilter, setCityFilter] = useState("all");
  const [debts, setDebts] = useState<KasDebt[]>([]);
  const [projectionMonth, setProjectionMonth] = useState(() => jakartaDateString().slice(0, 7));
  const [projectionSessions, setProjectionSessions] = useState<TrainingSession[]>([]);
  const [projectionLoading, setProjectionLoading] = useState(false);

  // Modal Hutang
  const [showDebtModal, setShowDebtModal] = useState(false);
  const [debtCreditor, setDebtCreditor] = useState("");
  const [debtAmount, setDebtAmount] = useState("");
  const [debtCity, setDebtCity] = useState("");
  const [debtDesc, setDebtDesc] = useState("");
  const [debtDate, setDebtDate] = useState(() => jakartaDateString());

  const cities = useMemo(() => [...new Set(athletes.map((a) => a.city?.trim()).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, "id")), [athletes]);
  const visibleAthletes = useMemo(() => cityFilter === "all" ? athletes : athletes.filter((a) => a.city === cityFilter), [athletes, cityFilter]);
  // Every athlete on the roster, including kasExempt and vakum ones: their payments stay in their city's balance.
  const athleteCities = useMemo(() => new Map(allAthletes.map((athlete) => [athlete.id || "", athlete.city])), [allAthletes]);
  const notInArrears = useMemo(() => new Set(allAthletes.filter((a) => a.id && !countsForArrears(a)).map((a) => a.id as string)), [allAthletes]);
  const cityKas = useMemo(() => summarizeCityKas(allRecords, athleteCities, cityFilter, notInArrears), [allRecords, athleteCities, cityFilter, notInArrears]);

  const cityLedgers = useMemo(() => cities.map((city) => {
    const daily = summarizeCityKas(allRecords, athleteCities, city, notInArrears);
    const trx = summarizeCityTransactions(transactions, city);
    const debt = debts
      .filter((d) => !d.isSettled && d.city?.trim() === city)
      .reduce((sum, d) => sum + (d.amount || 0), 0);
    const balance = kasCityBalance({ settled: daily.settled, job: trx.job, otherIn: trx.otherIn, expense: trx.expense });
    return {
      city,
      daily,
      trx,
      debt,
      balance,
      netBalance: balance - debt,
    };
  }), [cities, allRecords, athleteCities, notInArrears, transactions, debts]);

  const unassignedTrx = useMemo(() => {
    const rows = transactions.filter((trx) => !trx.city?.trim());
    return {
      count: rows.length,
      income: rows.reduce((sum, trx) => sum + (trx.type === "IN_JOB" || trx.type === "IN_OTHER" ? trx.amount || 0 : 0), 0),
      expense: rows.reduce((sum, trx) => sum + (trx.type === "OUT_EXPENSE" ? trx.amount || 0 : 0), 0),
    };
  }, [transactions]);

  const visibleTransactions = useMemo(
    () => (cityFilter === "all" ? transactions : transactions.filter((trx) => trx.city === cityFilter)),
    [cityFilter, transactions],
  );
  const hiddenUnassignedTrxCount = cityFilter === "all" ? 0 : transactions.filter((trx) => !trx.city?.trim()).length;

  const gabunganDebt = useMemo(
    () => debts.filter((d) => !d.isSettled && !d.city?.trim()).reduce((sum, d) => sum + (d.amount || 0), 0),
    [debts],
  );
  const combinedNetBalance = useMemo(
    () => cityLedgers.reduce((sum, l) => sum + l.netBalance, 0) - gabunganDebt,
    [cityLedgers, gabunganDebt],
  );

  const noCityAthleteCount = useMemo(() => athletes.filter((a) => !a.city?.trim()).length, [athletes]);

  // Bulan sebelum bulan proyeksi, untuk tingkat realisasi bulan lalu.
  const prevMonth = useMemo(() => {
    const [year, month] = projectionMonth.split("-").map(Number);
    const prev = new Date(Date.UTC(year, month - 2, 1));
    return `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, "0")}`;
  }, [projectionMonth]);

  const projections = useMemo(() => cities.map((city) => {
    const dates = sessionDatesForCity(projectionSessions, city);
    const athleteCount = athletes.filter((a) => a.city?.trim() === city).length;
    const prev = summarizeCityKas(allRecords.filter((r) => r.date.startsWith(prevMonth)), athleteCities, city, notInArrears);
    const settledThis = summarizeCityKas(allRecords.filter((r) => r.date.startsWith(projectionMonth)), athleteCities, city, notInArrears).settled;
    return {
      city,
      dates,
      athleteCount,
      ...monthlyProjection({
        athleteCount,
        sessionDates: dates,
        billedPrevMonth: prev.billed,
        settledPrevMonth: prev.settled,
        settledThisMonth: settledThis,
      }),
    };
  }), [cities, projectionSessions, athletes, allRecords, athleteCities, notInArrears, prevMonth, projectionMonth]);

  useEffect(() => {
    let cancelled = false;
    setProjectionLoading(true);
    getTrainingSessionsForMonth(projectionMonth)
      .then((sessions) => { if (!cancelled) setProjectionSessions(sessions); })
      .catch((error) => console.error("Gagal memuat sesi proyeksi:", error))
      .finally(() => { if (!cancelled) setProjectionLoading(false); });
    return () => { cancelled = true; };
  }, [projectionMonth]);

  useEffect(() => {
    if (user?.email === "darmawanbayu1@gmail.com") {
      setIsKasAdmin(true);
      return;
    }
    if (user?.uid) {
      getDoc(doc(db, "crown-athletes", user.uid)).then(d => {
        if (d.exists() && d.data().role === "admin") {
          setIsKasAdmin(true);
        }
      });
    }
  }, [user]);
  const [loading, setLoading] = useState(true);

  const [summary, setSummary] = useState({
    totalBilled: 0, totalSettled: 0, totalJob: 0, totalOtherIn: 0, totalExpense: 0, currentBalance: 0
  });

  // Modal Add Athlete



  const [isSubmitting, setIsSubmitting] = useState(false);

  // Modal Transaction
  const [trainingDates, setTrainingDates] = useState<string[]>([]);
  const [unpaidRecords, setUnpaidRecords] = useState<KasRecord[]>([]);

  // Atlet milik user yang login — tab Tunggakan non-admin hanya menampilkan
  // tunggakannya sendiri. Cocokkan uid ke id doc atlet (doc dari login Google
  // punya id == uid), atau email (case-insensitive).
  const selfAthlete = useMemo(() => {
    if (!user) return null;
    return allAthletes.find((a) =>
      (user.uid && a.id === user.uid) ||
      (user.email && a.email && a.email.toLowerCase() === user.email.toLowerCase()),
    ) ?? null;
  }, [allAthletes, user]);

  // Daftar tanggal tunggakan milik sendiri, urut tanggal menaik.
  const selfUnpaid = useMemo(() => {
    if (!selfAthlete?.id) return [];
    return unpaidRecords
      .filter((r) => r.athleteId === selfAthlete.id)
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [unpaidRecords, selfAthlete]);

  const selfTotalUnpaid = useMemo(
    () => selfUnpaid.reduce((sum, r) => sum + kasOutstanding(r), 0),
    [selfUnpaid],
  );

  const selfName = selfAthlete?.name ?? "";

  // Bulk Payment Modal State
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [selectedAthleteForBulk, setSelectedAthleteForBulk] = useState<KasAthlete | null>(null);
  const [bulkPaymentRecords, setBulkPaymentRecords] = useState<{ record: KasRecord, toPay: number, selected: boolean }[]>([]);
  const [statusSaving, setStatusSaving] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [showFutureBulkModal, setShowFutureBulkModal] = useState(false);
  const [futureBulkAthleteId, setFutureBulkAthleteId] = useState("");
  const [futureBulkDates, setFutureBulkDates] = useState<string[]>([]);
  const [futureBulkSelected, setFutureBulkSelected] = useState<string[]>([]);
  const [futureBulkDebts, setFutureBulkDebts] = useState<{ date: string; outstanding: number }[]>([]);
  const [futureBulkRequestId, setFutureBulkRequestId] = useState("");
  const futureBulkLoadVersion = useRef(0);

  // Koreksi status langsung dari Tunggakan (mis. ternyata izin → jadi Hadir/Rp13rb,
  // bukan gratis lagi; tanpa izin = Alpa/Rp26rb). Nominal dihitung ulang; cron hanya
  // membuat record untuk tanggal yang belum ada, jadi perubahan ini tidak ditimpa jadi Alpa lagi.
  async function changeDebtStatus(record: KasRecord, status: KasStatus) {
    if (!isKasAdmin || !record.id || statusSaving || isSubmitting) return;
    const patch = kasStatusPatch(status);
    setStatusSaving(record.id);
    setStatusMessage(null);
    try {
      // Pertahankan nominal yang sudah diterima; perubahan status hanya
      // menghitung ulang sisa tagihan (mis. kas lunas lalu menjadi alpa).
      const payment = reconcileKasPayment(
        { ...record, ...patch },
        record.paidAmount ?? (record.isSettled ? record.totalBilled : undefined),
      );
      await saveKasRecord({ id: record.id, date: record.date, athleteId: record.athleteId, name: record.name, ...patch, ...payment });
      const updated = { ...record, ...patch, ...payment };
      setBulkPaymentRecords((prev) => prev
        .map((item) => item.record.id === record.id ? { record: updated, toPay: kasOutstanding(updated), selected: item.selected && kasOutstanding(updated) > 0 } : item)
        .filter((item) => item.toPay > 0));
      setUnpaidRecords((prev) => prev.map((r) => r.id === record.id ? updated : r).filter((r) => kasOutstanding(r) > 0));
      setAllRecords((prev) => prev.map((r) => r.id === record.id ? updated : r));
      setStatusMessage({ ok: true, text: patch.totalBilled === 0 ? "Status diubah — tagihan jadi Rp 0 dan dihapus dari tunggakan." : `Status diubah — tagihan jadi Rp ${patch.totalBilled.toLocaleString("id-ID")}.` });
      getKasSummary().then(setSummary).catch(console.error);
    } catch (error) {
      console.error(error);
      setStatusMessage({ ok: false, text: "Gagal mengubah status. Periksa koneksi lalu coba lagi." });
    } finally {
      setStatusSaving(null);
    }
  }

  const [showTrxModal, setShowTrxModal] = useState(false);
  const [trxType, setTrxType] = useState<TransactionType>("IN_JOB");
  const [trxAmount, setTrxAmount] = useState("");
  const [trxDesc, setTrxDesc] = useState("");
  const [trxCity, setTrxCity] = useState("");


  useEffect(() => {
    void loadData();
  }, [selectedDate, activeTab]);

  async function loadData() {
    setLoading(true);
    try {
      const p: Promise<any>[] = [
        getKasAthletes(),
        getKasSummary(),
        getTrainingDates(),
        getAllKasRecords() // Always fetch all records to find unpaid ones
      ];

      if (activeTab === "daily" && selectedDate) {
        p.push(getKasRecordsByDate(selectedDate));
      } else if (activeTab === "daily" && !selectedDate) {
        p.push(Promise.resolve([])); // Will be fetched after default date is set
      } else if (activeTab === "transactions") {
        p.push(getKasTransactions());
      } else if (activeTab === "recap" || activeTab === "debt") {
        p.push(Promise.resolve([])); // Handled by allRecords
      }

      // Transaksi selalu dimuat supaya ringkasan per kota punya data di semua tab.
      p.push(getKasTransactions());

      // Hutang selalu dimuat supaya saldo per kota bersih dari hutang.
      p.push(getKasDebts());

      const results = await Promise.all(p);
      setAthletes(results[0].filter((a: KasAthlete) => !a.kasExempt && !a.vakum).sort((a: KasAthlete, b: KasAthlete) => a.name.localeCompare(b.name)));
      setAllAthletes(results[0]);
      const dates = results[2];
      setTrainingDates(dates);

      const allRecs = results[3] || [];
      setAllRecords(allRecs);

      // Calculate summary from actual Firestore records only (no auto-Alpa)
      // Auto-Alpa was inflating totals for dates where admin hasn't inputted data yet
      let summaryData = results[1];
      setSummary(summaryData);

      // Smart default date: today if it's a training day, otherwise closest past training date
      if (!selectedDate && dates.length > 0 && activeTab === "daily") {
        const todayISO = jakartaDateString();
        if (dates.includes(todayISO)) {
          setSelectedDate(todayISO);
        } else {
          // dates are sorted desc, find first date <= today
          const closestPast = dates.find((d: string) => d <= todayISO);
          setSelectedDate(closestPast || dates[0]);
        }
      }

      // Calculate global unpaid — only from actual Firestore records
      setUnpaidRecords(arrearsRows(allRecs as KasRecord[], results[0] as KasAthlete[]));

      if (activeTab === "daily") setRecords(results[4] || []);
      setTransactions(results[5] || []);
      setDebts(results[6] || []);

    } catch (error) {
      console.error("Failed to load kas data:", error);
    } finally {
      setLoading(false);
    }
  }



  async function handleAddTransaction(e: React.FormEvent) {
    e.preventDefault();
    if (!trxAmount || !trxDesc.trim()) return;
    setIsSubmitting(true);
    try {
      const payload: Partial<KasTransaction> = {
        date: jakartaDateString(),
        type: trxType,
        amount: Number(trxAmount),
        description: trxDesc.trim(),
      };
      if (trxCity) payload.city = trxCity;
      await addKasTransaction(payload);
      setTrxAmount("");
      setTrxDesc("");
      setTrxCity("");
      setShowTrxModal(false);
      await loadData();
    } catch (error) {
      console.error(error);
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleDeleteTrx(id: string) {
    if (!confirm("Yakin hapus transaksi ini?")) return;
    try {
      await deleteKasTransaction(id);
      await loadData();
    } catch (error) {
      console.error(error);
    }
  }

  async function handleAddDebt(e: React.FormEvent) {
    e.preventDefault();
    if (!debtCreditor.trim() || !debtAmount) return;
    setIsSubmitting(true);
    try {
      const payload: Partial<KasDebt> = {
        date: debtDate || jakartaDateString(),
        creditor: debtCreditor.trim(),
        amount: Number(debtAmount),
        isSettled: false,
      };
      if (debtCity) payload.city = debtCity;
      if (debtDesc.trim()) payload.description = debtDesc.trim();
      await addKasDebt(payload);
      setDebtCreditor("");
      setDebtAmount("");
      setDebtCity("");
      setDebtDesc("");
      setDebtDate(jakartaDateString());
      setShowDebtModal(false);
      await loadData();
    } catch (error) {
      console.error(error);
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleToggleDebtSettled(debt: KasDebt) {
    if (!isKasAdmin || !debt.id) return;
    try {
      await setKasDebtSettled(debt.id, !debt.isSettled);
      await loadData();
    } catch (error) {
      console.error(error);
    }
  }

  async function handleDeleteDebt(id: string) {
    if (!confirm("Yakin hapus hutang ini?")) return;
    try {
      await deleteKasDebt(id);
      await loadData();
    } catch (error) {
      console.error(error);
    }
  }

  const getAthleteRecord = (athleteId: string): Partial<KasRecord> => {
    const existing = records.find((r) => r.athleteId === athleteId);
    if (existing) return existing;

    // No record = no checkboxes checked, no auto-Alpa
    return {
      athleteId: athleteId as string,
      paidKas: false,
      isLate: false,
      noNews: false,
      isExcused: false,
      isExcusedWork: false,
      isExcusedOther: false,
      isSettled: false,
      totalBilled: 0,
    };
  };

  const calculateTotal = (paidKas: boolean, isLate: boolean, noNews: boolean, isExcused: boolean, isExcusedWork?: boolean, isExcusedOther?: boolean) => {
    // LEGACY (sebelum Nov 2026, tidak lagi bisa dipilih): Izin Kerja/Sekolah → free
    if (isExcusedWork) return 0;
    // LEGACY: Izin Lainnya → Rp 23,000 (kas 13rb + denda 10rb)
    if (isExcusedOther) return 23000;
    // Legacy isExcused → free (backward compat)
    if (isExcused) return 0;
    if (noNews) return 26000;
    let total = 0;
    if (paidKas) total += 13000;
    if (isLate) total += 5000;
    return total;
  };

  async function handleRecordChange(
    athlete: KasAthlete,
    field: "paidKas" | "isLate" | "noNews",
    value: boolean,
  ) {
    const existingRecord = getAthleteRecord(athlete.id!);
    let newPaidKas = !!existingRecord.paidKas;
    let newIsLate = !!existingRecord.isLate;
    let newNoNews = !!existingRecord.noNews;
    let newIsExcused = !!existingRecord.isExcused;
    let newIsExcusedWork = !!existingRecord.isExcusedWork;
    let newIsExcusedOther = !!existingRecord.isExcusedOther;

    // Opsi Izin (kerja/lain) dihapus Nov 2026: atlet aktif wajib bayar kas.
    // Mengubah Kas/Telat/Alpa pada baris lama yang masih berflag izin akan
    // menghapus flag izin tersebut (baris kembali ditagih normal).
    if (field === "paidKas" || field === "isLate" || field === "noNews") {
      newIsExcused = false;
      newIsExcusedWork = false;
      newIsExcusedOther = false;
    }
    if (field === "paidKas") newPaidKas = value;
    if (field === "isLate") newIsLate = value;
    if (field === "noNews") {
      newNoNews = value;
      if (value) {
        newPaidKas = true;
        newIsLate = false;
      }
    }

    const totalBilled = calculateTotal(newPaidKas, newIsLate, newNoNews, newIsExcused, newIsExcusedWork, newIsExcusedOther);
    const payment = reconcileKasPayment(
      { ...existingRecord, totalBilled },
      existingRecord.paidAmount ?? (existingRecord.isSettled ? existingRecord.totalBilled : undefined),
    );

    const recordToSave: Partial<KasRecord> = {
      date: selectedDate,
      athleteId: athlete.id!,
      name: athlete.name,

      paidKas: newPaidKas,
      isLate: newIsLate,
      noNews: newNoNews,
      isExcused: newIsExcused,
      isExcusedWork: newIsExcusedWork,
      isExcusedOther: newIsExcusedOther,
      totalBilled,
      ...payment,
    };
    if (existingRecord.id) recordToSave.id = existingRecord.id;

    try {
      setRecords((prev) => {
        const filtered = prev.filter((r) => r.athleteId !== athlete.id);
        return [...filtered, recordToSave as KasRecord];
      });
      const newId = await saveKasRecord(recordToSave);

      // Keep the new ID so later clicks update the same document.
      if (!recordToSave.id) {
        setRecords((prev) => prev.map(r => r.athleteId === athlete.id ? { ...r, id: newId } : r));
      }

      // Refresh the summary without a full reload, which would jump the scroll.
      const s = await getKasSummary();
      setSummary(s);
    } catch (error) {
      console.error("Save error:", error);
      await loadData();
    }
  }

  async function handleSettledToggle(athlete: KasAthlete, isSettled: boolean) {
    const existingRecord = getAthleteRecord(athlete.id!);
    if ((existingRecord.totalBilled || 0) === 0) return;
    try {
      setRecords((prev) =>
        prev.map((r) => (r.athleteId === athlete.id ? { ...r, isSettled } : r)),
      );
      await saveKasRecord({
        id: existingRecord.id,
        date: selectedDate,
        athleteId: athlete.id!,
        name: athlete.name,

        isSettled,
        paidAmount: isSettled ? existingRecord.totalBilled : 0,
      });
      // Refresh the summary without a full reload.
      const s = await getKasSummary();
      setSummary(s);
    } catch (error) {
      console.error(error);
      await loadData();
    }
  }

  const todayTotal = useMemo(
    () => records.reduce((sum, item) => sum + (item.totalBilled || 0), 0),
    [records],
  );

  const exportToCSV = () => {
    if (allRecords.length === 0) return alert("Data kosong");
    const headers = ["Tanggal", "Nama Atlet", "Kas", "Telat", "Alpa", "Pengecualian", "Tagihan", "Lunas"];
    const rows = allRecords.map(r => [
      r.date, r.name, r.paidKas ? "Ya" : "Tidak", r.isLate ? "Ya" : "Tidak", r.noNews ? "Ya" : "Tidak", r.isExcused ? "Ya" : "Tidak", r.totalBilled, r.isSettled ? "Ya" : "Tidak"
    ]);

    const csvContent = csvTable([headers, ...rows]);
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", "Rekap_Kas_Crown.csv");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <main className="page max-w-6xl">
      <div className="flex w-full flex-col gap-6">
        <PageHeader
          title="Kas"
          description="Kas harian, tunggakan, uang job dan saldo tim."
          actions={isKasAdmin ? (
            <>
              <Button variant="outline" onClick={() => setShowTrxModal(true)}>
                <Wallet className="mr-1.5 h-4 w-4" /> Catat transaksi
              </Button>
              <Button onClick={() => { setStatusMessage(null); setFutureBulkRequestId(newRequestId()); setShowFutureBulkModal(true); }}>
                <CheckCircle2 className="mr-1.5 h-4 w-4" /> Bayar kas
              </Button>
            </>
          ) : undefined}
        />

        {/* What the signed-in athlete owes: the one number they open this page for. */}
        {!isKasAdmin && selfAthlete && !loading && (
          <section aria-label="Tagihan kamu" className="shield overflow-hidden">
            <div className="relative p-5 pl-7">
              <span aria-hidden className={`absolute inset-y-0 left-0 w-2 ${selfTotalUnpaid > 0 ? "bg-ribbon" : "bg-success"}`} />
              <p className="text-sm text-muted-foreground">Tagihan kas kamu</p>
              {selfTotalUnpaid > 0 ? (
                <>
                  <p className="display mt-1 text-6xl text-foreground">Rp {selfTotalUnpaid.toLocaleString("id-ID")}</p>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {selfUnpaid.length} latihan belum lunas, paling lama {new Date(`${selfUnpaid[0].date}T00:00:00`).toLocaleDateString("id-ID", { day: "numeric", month: "long" })}.
                  </p>
                  <Button variant="outline" className="mt-4" onClick={() => setActiveTab("debt")}>Lihat rincian</Button>
                </>
              ) : (
                <>
                  <p className="display mt-1 text-6xl text-success">Lunas</p>
                  <p className="mt-2 text-sm text-muted-foreground">Tidak ada tunggakan kas.</p>
                </>
              )}
            </div>
          </section>
        )}

        <header>
          <div role="tablist" aria-label="Bagian kas" className="-mx-1 flex gap-1 overflow-x-auto border-b border-border px-1">
            {([
              { key: "daily", label: "Harian" },
              { key: "debt", label: "Tunggakan" },
              { key: "transactions", label: "Job & Pengeluaran" },
              { key: "recap", label: "Export CSV" },
            ] as const).map(tab => (
              <button key={tab.key} onClick={() => setActiveTab(tab.key)} role="tab" aria-selected={activeTab === tab.key} className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${activeTab === tab.key ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>
                {tab.label}
              </button>
            ))}
          </div>
        </header>

        <section className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
          <div className="surface p-3">
            <p className="text-xs text-muted-foreground">Saldo tim</p>
            <p className="num mt-1 text-2xl text-foreground">
              Rp {summary.currentBalance.toLocaleString("id-ID")}
            </p>
            {cityFilter !== "all" && isKasAdmin ? <p className="mt-1 text-[10px] text-subtle">Saldo di atas masih gabungan semua kota — rincian per kota ada di Ringkasan per Kota di bawah.</p> : null}
          </div>
          <div className="surface p-3">
            <p className="text-xs text-muted-foreground">Pemasukan</p>
            <p className="num mt-1 text-2xl text-foreground">
              Rp {(summary.totalJob + summary.totalOtherIn).toLocaleString("id-ID")}
            </p>
          </div>
          <div className="surface p-3">
            <p className="text-xs text-muted-foreground">Kas lunas</p>
            <p className="num mt-1 text-2xl text-foreground">
              Rp {(cityFilter === "all" ? summary.totalSettled : cityKas.settled).toLocaleString("id-ID")}
            </p>
          </div>
          <div className="surface p-3">
            <p className="text-xs text-muted-foreground">Belum dibayar</p>
            <p className="num mt-1 text-2xl text-[#F0606E]">
              Rp {cityKas.outstanding.toLocaleString("id-ID")}
            </p>
          </div>
        </section>
        {cityFilter !== "all" ? (
          <p className="text-xs text-muted-foreground">
            Lunas dan piutang mengikuti kota atlet{cityKas.unknown > 0 ? `. ${cityKas.unknown} catatan tanpa kota tetap di angka gabungan` : ""}.
          </p>
        ) : null}

        {activeTab === "daily" && (
          <section className="surface overflow-hidden">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border bg-card p-4">
              <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
                <Calculator className="h-4 w-4 text-primary" />
                Kas Harian
              </h2>
              <div className="flex items-center gap-2">
                <label className="text-sm font-medium text-muted-foreground shrink-0">Tanggal:</label>
                {trainingDates.length > 0 ? (
                  <select
                    value={selectedDate}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    className="rounded-lg border border-border bg-black px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-ring min-w-0"
                  >
                    {trainingDates.map(date => (
                      <option key={date} value={date}>
                        {format(new Date(date), 'EEEE, dd MMM yyyy', { locale: idLocale })}
                      </option>
                    ))}
                    <option value="manual">-- Input Manual --</option>
                  </select>
                ) : null}

                {(!trainingDates.length || selectedDate === 'manual') && (
                  <div className="flex items-center gap-2">
                    <input
                      type="date"
                      value={selectedDate === 'manual' ? '' : selectedDate}
                      min="2026-04-01"
                      onChange={async (e) => {
                        const val = e.target.value;
                        setSelectedDate(val);
                        if (val && val !== 'manual' && !trainingDates.includes(val)) {
                          if (confirm(`Tanggal ${val} tidak ada di jadwal. Tambahkan sebagai Latihan Tambahan di kalender?`)) {
                            await addCustomTrainingEvent(val);
                            loadData();
                          }
                        }
                      }}
                      className="rounded-lg border border-border bg-black px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-ring"
                    />
                    {trainingDates.length === 0 && <span className="text-xs text-[#F0606E]">Jadwal dari kalender kosong, silakan input manual.</span>}
                  </div>
                )}
                <select value={cityFilter} onChange={(e) => setCityFilter(e.target.value)} aria-label="Filter kota" className="rounded-lg border border-border bg-black px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none">
                  <option value="all">Semua kota</option>
                  {cities.map((city) => <option key={city} value={city}>{city}</option>)}
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm text-foreground/80">
                <thead className="bg-white/[0.06] text-xs uppercase text-muted-foreground border-b border-border">
                  <tr>
                    <th className="pl-4 sm:pl-6 pr-2 py-3 font-medium text-left">Nama Atlet</th>
                    <th className="px-2 py-3 text-center font-medium w-[50px] sm:w-[60px]">Kas</th>
                    <th className="px-2 py-3 text-center font-medium w-[50px] sm:w-[60px]">Telat</th>
                    <th className="px-2 py-3 text-center font-medium w-[50px] sm:w-[60px]">Alpa</th>
                    <th className="px-3 py-3 text-right font-medium w-[90px] sm:w-[110px]">Tagihan</th>
                    <th className="px-3 py-3 text-center font-medium w-[70px] sm:w-[90px]">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="px-6 py-12 text-center text-subtle">Memuat data...</td>
                    </tr>
                  ) : athletes.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-6 py-12 text-center text-subtle">Belum ada atlet.</td>
                    </tr>
                  ) : (
                    visibleAthletes.map((athlete, idx) => {
                      const record = getAthleteRecord(athlete.id!);
                      const stripe = idx % 2 === 0 ? "bg-transparent" : "bg-white/[0.025]";
                      return (
                        <tr key={athlete.id} className={`${stripe} hover:bg-white/[0.05] transition-colors`}>
                          <td className="pl-4 sm:pl-6 pr-2 py-3 font-medium text-foreground truncate max-w-[120px] sm:max-w-none">{athlete.name}</td>
                          <td className="px-2 py-3 text-center">
                            <input type="checkbox" disabled={!isKasAdmin} checked={!!record.paidKas} onChange={(e) => handleRecordChange(athlete, "paidKas", e.target.checked)} className="w-4 h-4 rounded border-border bg-background text-primary focus:ring-ring focus:ring-offset-background cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed" />
                          </td>
                          <td className="px-2 py-3 text-center">
                            <input type="checkbox" checked={!!record.isLate} disabled={!isKasAdmin || !!record.noNews} onChange={(e) => handleRecordChange(athlete, "isLate", e.target.checked)} className="w-4 h-4 rounded border-border bg-background text-orange-500 focus:ring-orange-500 focus:ring-offset-background cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed" />
                          </td>
                          <td className="px-2 py-3 text-center">
                            <input type="checkbox" disabled={!isKasAdmin} checked={!!record.noNews} onChange={(e) => handleRecordChange(athlete, "noNews", e.target.checked)} className="w-4 h-4 rounded border-border bg-background text-red-500 focus:ring-red-500 focus:ring-offset-background cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed" />
                          </td>
                          <td className="px-3 py-3 text-right font-semibold text-primary">
                            {(record.totalBilled || 0) > 0 ? `Rp ${((record.totalBilled || 0) / 1000).toFixed(0)}rb` : <span className="text-subtle">-</span>}
                          </td>
                          <td className="px-3 py-3 text-center">
                            {(record.totalBilled || 0) > 0 || (record.paidAmount || 0) > 0 ? (
                              <button onClick={() => isKasAdmin && handleSettledToggle(athlete, kasOutstanding(record) > 0)} className={`inline-flex items-center justify-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${kasOutstanding(record) === 0 ? "bg-success/10 text-success hover:bg-success/15" : "bg-ribbon/10 text-[#F0606E] hover:bg-ribbon/15"}`}>
                                {kasOutstanding(record) === 0 ? <><CheckCircle2 className="h-3 w-3 hidden sm:block" />Lunas</> : <><XCircle className="h-3 w-3 hidden sm:block" />Belum Lunas</>}
                              </button>
                            ) : <span className="text-slate-700">-</span>}
                          </td>
                        </tr>
                      );
                    })
                  )}
                  <tr className="bg-white/[0.04] border-t border-border">
                    <td colSpan={4} className="pl-4 sm:pl-6 pr-2 py-3 text-right font-semibold text-foreground/80 text-sm">Total Tagihan Hari Ini</td>
                    <td className="px-3 py-3 text-right font-bold text-yellow-400 text-sm">
                      {todayTotal > 0 ? `Rp ${(todayTotal / 1000).toFixed(0)}rb` : "-"}
                    </td>
                    <td></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div className="px-4 sm:px-6 pb-4 pt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-subtle border-t border-border">
              <span><span className="inline-block w-2 h-2 rounded-full bg-primary mr-1.5"></span>Kas = 13rb</span>
              <span><span className="inline-block w-2 h-2 rounded-full bg-orange-500 mr-1.5"></span>Telat = +5rb</span>
              <span><span className="inline-block w-2 h-2 rounded-full bg-ribbon mr-1.5"></span>Alpa = 26rb</span>
            </div>
          </section>
        )}

        {activeTab === "transactions" && (
          <section className="surface overflow-hidden">
            <div className="flex flex-col gap-4 border-b border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between sm:p-6">
              <div className="flex items-center gap-3">
                <Wallet className="h-5 w-5 text-info" />
                <h2 className="text-lg font-semibold text-foreground">Uang Job & Pengeluaran Manual</h2>
              </div>
              <select value={cityFilter} onChange={(e) => setCityFilter(e.target.value)} aria-label="Filter kota" className="rounded-lg border border-border bg-black px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none">
                <option value="all">Semua kota</option>
                {cities.map((city) => <option key={city} value={city}>{city}</option>)}
              </select>
            </div>
            {cityFilter !== "all" ? (
              <p className="border-b border-border bg-card px-4 py-2 text-xs text-muted-foreground sm:px-6">
                Menampilkan hanya transaksi {cityFilter}. {hiddenUnassignedTrxCount} transaksi tanpa kota disembunyikan oleh filter ini.
              </p>
            ) : null}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm text-foreground/80">
                <thead className="bg-card text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-6 py-4 font-medium">Tanggal</th>
                    <th className="px-6 py-4 font-medium">Tipe</th>
                    <th className="px-6 py-4 font-medium">Kota</th>
                    <th className="px-6 py-4 font-medium">Keterangan</th>
                    <th className="px-6 py-4 font-medium text-right">Nominal</th>
                    <th className="px-6 py-4 font-medium text-center">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {loading ? (
                    <tr><td colSpan={6} className="px-6 py-12 text-center text-subtle">Memuat...</td></tr>
                  ) : visibleTransactions.length === 0 ? (
                    <tr><td colSpan={6} className="px-6 py-12 text-center text-subtle">Belum ada catatan transaksi.</td></tr>
                  ) : (
                    visibleTransactions.map((trx) => (
                      <tr key={trx.id} className="hover:bg-white/[0.02]">
                        <td className="px-6 py-4">{format(new Date(trx.date), 'dd MMM yyyy', { locale: idLocale })}</td>
                        <td className="px-6 py-4">
                          {trx.type === 'IN_JOB' && <span className="inline-flex items-center gap-1 text-info bg-indigo-500/10 px-2 py-1 rounded text-xs"><ArrowUpCircle className="w-3 h-3" /> Uang Job</span>}
                          {trx.type === 'IN_OTHER' && <span className="inline-flex items-center gap-1 text-success bg-success/10 px-2 py-1 rounded text-xs"><ArrowUpCircle className="w-3 h-3" /> Pemasukan</span>}
                          {trx.type === 'OUT_EXPENSE' && <span className="inline-flex items-center gap-1 text-[#F0606E] bg-ribbon/10 px-2 py-1 rounded text-xs"><ArrowDownCircle className="w-3 h-3" /> Pengeluaran</span>}
                        </td>
                        <td className="px-6 py-4">{trx.city || "Gabungan"}</td>
                        <td className="px-6 py-4 text-foreground">
                          {trx.description}
                        </td>
                        <td className={`px-6 py-4 text-right font-medium ${trx.type === 'OUT_EXPENSE' ? 'text-[#F0606E]' : 'text-success'}`}>
                          {trx.type === 'OUT_EXPENSE' ? '-' : '+'} Rp {trx.amount.toLocaleString('id-ID')}
                        </td>
                        <td className="px-4 py-4 text-center">
                          {isKasAdmin && <button onClick={() => handleDeleteTrx(trx.id!)} className="text-subtle hover:text-red-400 transition-colors"><Trash2 className="w-4 h-4 mx-auto" /></button>}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}



        {activeTab === "recap" && (
          <section className="surface overflow-hidden p-6">
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <TrendingUp className="w-12 h-12 text-cyan-500/50 mb-4" />
              <h2 className="text-xl font-semibold text-foreground mb-2">Rekap Kas Semua Tanggal</h2>
              <p className="text-muted-foreground max-w-md mb-6">Unduh file CSV untuk melihat riwayat absensi, tagihan, dan tunggakan seluruh atlet di semua tanggal latihan.</p>

              <button
                onClick={exportToCSV}
                className="flex items-center justify-center gap-2 rounded-xl bg-white text-black px-6 py-3 font-semibold transition-all hover:bg-slate-200 active:scale-95"
              >
                <Download className="h-4 w-4" />
                Export Rekap Kas (CSV)
              </button>
            </div>
          </section>
        )}


        {activeTab === "debt" && (
          <section className="mt-8 surface overflow-hidden">
            <div className="border-b border-border bg-card p-4 sm:p-6 flex items-center justify-between gap-3">
              <h2 className="text-lg font-semibold text-foreground">{isKasAdmin ? "Atlet dengan Tunggakan" : "Tunggakan Saya"}</h2>
              {isKasAdmin ? (
                <select value={cityFilter} onChange={(e) => setCityFilter(e.target.value)} aria-label="Filter kota" className="rounded-lg border border-border bg-black px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none">
                  <option value="all">Semua kota</option>
                  {cities.map((city) => <option key={city} value={city}>{city}</option>)}
                </select>
              ) : null}
            </div>
            <div className="p-4 sm:p-6">
              {!isKasAdmin ? (
                selfUnpaid.length === 0 ? (
                  selfAthlete ? (
                    <div className="text-center py-8">
                      <p className="text-lg font-bold text-success">Lunas!</p>
                      <p className="text-subtle">Kamu tidak punya tunggakan.</p>
                    </div>
                  ) : (
                    <div className="text-center text-subtle py-8">Akun ini tidak terdaftar sebagai atlet, jadi tidak ada tunggakan yang ditampilkan.</div>
                  )
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    <div className="rounded-xl border border-ribbon/30 bg-red-500/5 p-4 flex flex-col justify-between">
                      <div>
                        <h3 className="font-bold text-foreground text-lg">{selfName}</h3>
                        <p className="text-xs text-muted-foreground mb-3">{selfUnpaid.length}x Latihan Belum Bayar</p>
                        <div className="text-2xl font-black text-[#F0606E] mb-4">Rp {selfTotalUnpaid.toLocaleString("id-ID")}</div>
                        <div className="mb-4 space-y-1">
                          {selfUnpaid.map((r) => (
                            <div key={r.id ?? r.date} className="flex items-center justify-between gap-2 rounded-lg bg-black/30 px-3 py-2 text-sm">
                              <span className="text-foreground/80">{format(new Date(`${r.date}T00:00:00`), "EEEE, dd MMM yyyy", { locale: idLocale })}</span>
                              <span className="font-semibold text-[#F0606E]">Rp {kasOutstanding(r).toLocaleString("id-ID")}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                      <div>
                        <button
                          onClick={() => {
                            if (!isKasAdmin) return;
                          }}
                          className="w-full rounded-lg px-4 py-2 text-sm font-semibold transition-colors bg-card text-subtle cursor-not-allowed"
                        >
                          Bayar Tagihan
                        </button>
                        <p className="mt-2 text-center text-[11px] text-subtle">Pelunasan hanya bisa dilakukan admin — hubungi admin untuk melunasi.</p>
                      </div>
                    </div>
                  </div>
                )
              ) : visibleAthletes.filter(a => unpaidRecords.some(r => r.athleteId === a.id)).length === 0 ? (
                <div className="text-center text-subtle py-8">Hebat! Tidak ada atlet yang nunggak.</div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {visibleAthletes.map(athlete => {
                    const athleteUnpaid = unpaidRecords.filter(r => r.athleteId === athlete.id);
                    if (athleteUnpaid.length === 0) return null;
                    const totalUnpaid = athleteUnpaid.reduce((sum, r) => sum + kasOutstanding(r), 0);
                    return (
                      <div key={athlete.id} className="rounded-xl border border-ribbon/30 bg-red-500/5 p-4 flex flex-col justify-between">
                        <div>
                          <h3 className="font-bold text-foreground text-lg">{athlete.name}</h3>
                          <p className="text-xs text-muted-foreground mb-3">{athleteUnpaid.length}x Latihan Belum Bayar</p>
                          <div className="text-2xl font-black text-[#F0606E] mb-4">Rp {totalUnpaid.toLocaleString('id-ID')}</div>
                        </div>
                        <button
                          onClick={() => {
                            if (!isKasAdmin) return;
                            setSelectedAthleteForBulk(athlete);
                            setStatusMessage(null);
                            setBulkPaymentRecords(athleteUnpaid
                              .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
                              .map(r => ({ record: r, toPay: kasOutstanding(r), selected: false })));
                            setShowBulkModal(true);
                          }}
                          className={`w-full rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${isKasAdmin ? "bg-ribbon/15 text-[#F0606E] hover:bg-red-500/30" : "bg-card text-subtle cursor-not-allowed"}`}
                        >
                          Bayar Tagihan
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}


        {isKasAdmin && (
        <section>
          <h2 className="display mb-3 text-2xl text-foreground">Per kota</h2>
          {cities.length === 0 ? (
            <p className="text-xs text-muted-foreground">Belum ada kota pada data atlet.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {cityLedgers.map(({ city, daily, trx, debt, netBalance }) => (
                <div key={city} className="surface p-3">
                  <p className="font-semibold text-foreground">{city}</p>
                  <dl className="mt-2 space-y-1 text-xs text-foreground/80">
                    <div className="flex justify-between"><dt>Kas lunas</dt><dd className="font-semibold text-primary">Rp {daily.settled.toLocaleString("id-ID")}</dd></div>
                    <div className="flex justify-between"><dt>Pemasukan job</dt><dd className="font-semibold text-success">Rp {trx.job.toLocaleString("id-ID")}</dd></div>
                    <div className="flex justify-between"><dt>Pemasukan lain</dt><dd className="font-semibold text-success">Rp {trx.otherIn.toLocaleString("id-ID")}</dd></div>
                    <div className="flex justify-between"><dt>Pengeluaran</dt><dd className="font-semibold text-[#F0606E]">Rp {trx.expense.toLocaleString("id-ID")}</dd></div>
                    <div className="flex justify-between"><dt>Piutang</dt><dd className="font-semibold text-[#F0606E]">Rp {daily.outstanding.toLocaleString("id-ID")}</dd></div>
                    {debt > 0 ? <div className="flex justify-between"><dt>Hutang belum lunas</dt><dd className="font-semibold text-[#F0606E]">− Rp {debt.toLocaleString("id-ID")}</dd></div> : null}
                  </dl>
                  {netBalance < 0 ? (
                    <p className="mt-2 text-sm font-bold text-[#F0606E]">Butuh subsidi Rp {(-netBalance).toLocaleString("id-ID")}</p>
                  ) : (
                    <p className="mt-2 text-sm font-bold text-success">{debt > 0 ? "Saldo bersih" : "Saldo"} Rp {netBalance.toLocaleString("id-ID")}</p>
                  )}
                </div>
              ))}
            </div>
          )}
          {unassignedTrx.count > 0 ? (
            <p className="mt-2 text-xs text-muted-foreground">
              {unassignedTrx.count} transaksi (pemasukan Rp {unassignedTrx.income.toLocaleString("id-ID")}, pengeluaran Rp {unassignedTrx.expense.toLocaleString("id-ID")}) belum dipisah kota — tidak masuk ke saldo kota mana pun.
            </p>
          ) : null}
        </section>
        )}

        <section className="surface overflow-hidden">
          <div className="flex flex-col gap-4 border-b border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between sm:p-6">
            <div>
              <h2 className="text-lg font-semibold text-foreground">Hutang Kas</h2>
              <p className="text-xs text-muted-foreground mt-0.5">Hutang yang harus dibayar dari kas — mengurangi saldo kota sampai ditandai lunas.</p>
            </div>
            {isKasAdmin && (
              <button onClick={() => setShowDebtModal(true)} className="flex items-center gap-2 rounded-xl bg-ribbon/15 border border-ribbon/40 px-3 py-2 text-xs font-semibold text-[#F0606E] hover:bg-ribbon/25">
                <Plus className="h-3.5 w-3.5" /> Tambah Hutang
              </button>
            )}
          </div>
          {loading ? (
            <p className="px-6 py-8 text-center text-sm text-subtle">Memuat...</p>
          ) : debts.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-subtle">Belum ada hutang kas.</p>
          ) : (
            <ul className="divide-y divide-border">
              {debts.map((debt) => (
                <li key={debt.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground">{debt.creditor}</p>
                    <p className="text-xs text-muted-foreground">
                      {format(new Date(debt.date), 'dd MMM yyyy', { locale: idLocale })} · {debt.city || "Gabungan"}{debt.description ? ` · ${debt.description}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className={`text-sm font-bold ${debt.isSettled ? "text-subtle line-through" : "text-[#F0606E]"}`}>Rp {debt.amount.toLocaleString("id-ID")}</span>
                    <span className={`rounded px-2 py-1 text-xs ${debt.isSettled ? "bg-success/10 text-success" : "bg-ribbon/10 text-[#F0606E]"}`}>{debt.isSettled ? "Lunas" : "Belum lunas"}</span>
                    {isKasAdmin && (
                      <>
                        <button onClick={() => handleToggleDebtSettled(debt)} className="text-xs font-semibold text-primary hover:text-primary-hover">{debt.isSettled ? "Batalkan lunas" : "Tandai lunas"}</button>
                        <button onClick={() => handleDeleteDebt(debt.id!)} aria-label="Hapus hutang" className="text-subtle hover:text-red-400 transition-colors"><Trash2 className="w-4 h-4" /></button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {gabunganDebt > 0 ? (
            <p className="border-t border-border bg-card px-4 py-3 text-xs text-muted-foreground sm:px-6">
              Hutang gabungan belum lunas Rp {gabunganDebt.toLocaleString("id-ID")} — total bersih gabungan (jumlah saldo bersih kota) Rp {combinedNetBalance.toLocaleString("id-ID")}.
            </p>
          ) : null}
        </section>

        <section className="surface overflow-hidden">
          <div className="flex flex-col gap-4 border-b border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between sm:p-6">
            <div>
              <h2 className="text-lg font-semibold text-foreground">Proyeksi Bulanan</h2>
              <p className="text-xs text-muted-foreground mt-0.5">Perkiraan pemasukan kas per kota dalam satu bulan, dari jadwal latihan dan roster atlet saat ini.</p>
            </div>
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              Bulan
              <input type="month" value={projectionMonth} onChange={(e) => { if (e.target.value) setProjectionMonth(e.target.value); }} className="rounded-lg border border-border bg-black px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none" />
            </label>
          </div>
          <div className="p-4 sm:p-6">
            <p className="mb-4 text-xs text-muted-foreground">Proyeksi memakai roster atlet saat ini (dianggap tetap sepanjang bulan) dan tarif hadir Rp13.000 — telat/alpa menaikkan tagihan tapi belum tentu jadi pemasukan. Tingkat realisasi bulan lalu adalah angka tercatat.</p>
            {projectionLoading ? (
              <p className="py-8 text-center text-sm text-subtle">Memuat jadwal...</p>
            ) : cities.length === 0 ? (
              <p className="py-8 text-center text-sm text-subtle">Belum ada kota pada data atlet.</p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {projections.map((p) => (
                  <div key={p.city} className="surface p-3">
                    <p className="text-sm font-bold text-foreground">{p.city}</p>
                    <dl className="mt-2 space-y-1 text-xs text-foreground/80">
                      <div className="flex justify-between"><dt>Sesi latihan</dt><dd className="font-semibold text-foreground">{p.sessions} tanggal</dd></div>
                      <div className="flex justify-between"><dt>Atlet aktif</dt><dd className="font-semibold text-foreground">{p.athleteCount}</dd></div>
                      <div className="flex justify-between"><dt>Proyeksi tagihan (semua hadir)</dt><dd className="font-semibold text-primary">Rp {p.baseline.toLocaleString("id-ID")}</dd></div>
                      <div className="flex justify-between"><dt>Realisasi bulan lalu (tercatat)</dt><dd className="font-semibold text-foreground">{p.realization === null ? "Belum ada data" : `${Math.round(p.realization * 100)}%`}</dd></div>
                      <div className="flex justify-between"><dt>Proyeksi pemasukan realistis</dt><dd className="font-semibold text-success">{p.realistic === null ? "—" : `Rp ${p.realistic.toLocaleString("id-ID")}`}</dd></div>
                      <div className="flex justify-between"><dt>Sudah masuk bulan ini</dt><dd className="font-semibold text-success">Rp {p.settled.toLocaleString("id-ID")}</dd></div>
                      <div className="flex justify-between"><dt>Sisa proyeksi</dt><dd className="font-semibold text-foreground">{p.remaining === null ? "—" : `Rp ${p.remaining.toLocaleString("id-ID")}`}</dd></div>
                    </dl>
                    <p className="mt-2 text-[11px] leading-relaxed text-subtle">Tanggal: {p.dates.length > 0 ? p.dates.map((d) => format(new Date(`${d}T00:00:00`), "d MMM", { locale: idLocale })).join(", ") : "—"}</p>
                  </div>
                ))}
              </div>
            )}
            {noCityAthleteCount > 0 ? (
              <p className="mt-3 text-xs text-muted-foreground">{noCityAthleteCount} atlet aktif tanpa kota — tidak masuk proyeksi kota mana pun.</p>
            ) : null}
          </div>
        </section>


        {showFutureBulkModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-4">
            <div className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-2xl border border-border bg-[#111] p-5 sm:p-6">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-xl font-bold text-foreground">Bayar Kas Bulk</h3>
                  <p className="mt-1 text-sm text-muted-foreground">Pilih atlet, lalu tunggakan dan latihan yang mau dibayar.</p>
                </div>
                <button onClick={() => setShowFutureBulkModal(false)} aria-label="Tutup"><XCircle className="h-6 w-6 text-muted-foreground hover:text-foreground" /></button>
              </div>

              <label className="mb-2 text-xs font-semibold text-muted-foreground">Atlet</label>
              <select
                value={futureBulkAthleteId}
                onChange={async (e) => {
                  const athleteId = e.target.value;
                  const loadVersion = ++futureBulkLoadVersion.current;
                  setFutureBulkAthleteId(athleteId);
                  setFutureBulkDates([]);
                  setFutureBulkSelected([]);
                  setFutureBulkDebts([]);
                  setStatusMessage(null);
                  const athlete = athletes.find((a) => a.id === athleteId);
                  if (!athlete) return;
                  const today = jakartaDateString();
                  const debts = allRecords
                    .filter((r) => r.athleteId === athleteId && r.date <= today && kasOutstanding(r) > 0)
                    .map((r) => ({ date: r.date, outstanding: kasOutstanding(r) }))
                    .sort((a, b) => a.date.localeCompare(b.date));
                  setFutureBulkDebts(debts);
                  setFutureBulkSelected(debts.map((d) => d.date));
                  try {
                    const paidDates = new Set(allRecords.filter((r) => r.athleteId === athleteId && kasPaidAmount(r) >= 13000).map((r) => r.date));
                    // From yesterday, so today's training can be paid before kas-sync bills it after midnight.
                    const debtDates = new Set(debts.map((d) => d.date));
                    const dates = nextTrainingDates(await getTrainingDates(athlete), addIsoDays(today, -1), 24).filter((date) => !paidDates.has(date) && !debtDates.has(date));
                    if (futureBulkLoadVersion.current !== loadVersion) return;
                    setFutureBulkDates(dates);
                    setFutureBulkSelected(debts.map((d) => d.date));
                  } catch {
                    if (futureBulkLoadVersion.current === loadVersion) setStatusMessage({ ok: false, text: "Gagal memuat Calendar. Coba pilih atlet lagi." });
                  }
                }}
                className="w-full rounded-xl border border-border bg-black px-3 py-3 text-sm text-foreground"
              >
                <option value="">Pilih atlet...</option>
                {athletes.map((athlete) => <option key={athlete.id} value={athlete.id}>{athlete.name} · {athlete.city || "Bandung"}</option>)}
              </select>

              {futureBulkAthleteId && (
                <>
                  <div className="min-h-0 flex-1 overflow-y-auto">
                  <div className="my-3 flex items-center justify-between gap-3">
                    <p className="text-sm font-semibold text-foreground/80">Tunggakan</p>
                    {futureBulkDebts.length > 0 && <p className="text-xs font-medium text-[#F0606E]">Rp {futureBulkDebts.reduce((sum, d) => sum + d.outstanding, 0).toLocaleString("id-ID")}</p>}
                  </div>
                  <div className="rounded-xl border border-border bg-card">
                    {futureBulkDebts.length === 0 ? <p className="p-4 text-sm text-muted-foreground">Tidak ada tunggakan.</p> : (
                      <ul className="divide-y divide-border">
                        {futureBulkDebts.map(({ date, outstanding }) => {
                          const checked = futureBulkSelected.includes(date);
                          return <li key={date}>
                            <label className={`flex cursor-pointer items-center gap-3 px-4 py-3 ${checked ? "bg-ribbon/10" : "hover:bg-white/[0.03]"}`}>
                              <input type="checkbox" checked={checked} onChange={() => setFutureBulkSelected((prev) => checked ? prev.filter((d) => d !== date) : [...prev, date].sort())} className="h-4 w-4 accent-rose-500" />
                              <span className="flex-1 text-sm text-foreground">{format(new Date(`${date}T00:00:00`), "EEEE, dd MMM yyyy", { locale: idLocale })}</span>
                              <span className="text-sm font-bold text-[#F0606E]">Rp {outstanding.toLocaleString("id-ID")}</span>
                            </label>
                          </li>;
                        })}
                      </ul>
                    )}
                  </div>
                  <div className="my-3 flex items-center justify-between gap-3">
                    <p className="text-sm font-semibold text-foreground/80">Bayar di muka</p>
                    <button onClick={() => setFutureBulkSelected((prev) => [...prev.filter((d) => futureBulkDebts.some((x) => x.date === d)), ...futureBulkDates.slice(0, 8)].sort())} className="shrink-0 text-xs font-medium text-primary hover:text-primary-hover">Pilih 8 Terdekat</button>
                  </div>
                  <div className="rounded-xl border border-border bg-card">
                    {futureBulkDates.length === 0 ? <p className="p-4 text-sm text-subtle">Tidak ada jadwal mendatang untuk kota atlet ini.</p> : (
                      <ul className="divide-y divide-border">
                        {futureBulkDates.map((date) => {
                          const checked = futureBulkSelected.includes(date);
                          return <li key={date}>
                            <label className={`flex cursor-pointer items-center gap-3 px-4 py-3 ${checked ? "bg-primary/10" : "hover:bg-white/[0.03]"}`}>
                              <input type="checkbox" checked={checked} onChange={() => setFutureBulkSelected((prev) => checked ? prev.filter((d) => d !== date) : [...prev, date].sort())} className="h-4 w-4 accent-[hsl(var(--primary))]" />
                              <span className="flex-1 text-sm text-foreground">{format(new Date(`${date}T00:00:00`), "EEEE, dd MMM yyyy", { locale: idLocale })}</span>
                              <span className="text-sm font-bold text-primary-hover">Rp 13.000</span>
                            </label>
                          </li>;
                        })}
                      </ul>
                    )}
                  </div>
                  </div>
                  <div className="mt-4 rounded-xl border border-border bg-card p-4">
                    <p className="text-xs text-muted-foreground">{futureBulkSelected.length} tanggal dipilih</p>
                    <p className="mt-0.5 text-lg font-black text-primary">Rp {futureBulkSelected.reduce((sum, date) => sum + (futureBulkDebts.find((d) => d.date === date)?.outstanding ?? 13000), 0).toLocaleString("id-ID")}</p>
                  </div>
                </>
              )}

              {statusMessage && !statusMessage.ok && <p role="alert" className="mt-3 rounded-lg border border-ribbon/40 bg-ribbon/10 px-3 py-2 text-xs text-rose-200">{statusMessage.text}</p>}

              <div className="mt-4 flex gap-3">
                <button onClick={() => setShowFutureBulkModal(false)} className="flex-1 rounded-xl border border-border px-4 py-3 text-sm font-medium text-foreground hover:bg-secondary">Batal</button>
                <button
                  disabled={isSubmitting || futureBulkSelected.length === 0}
                  onClick={async () => {
                    const athlete = athletes.find((a) => a.id === futureBulkAthleteId);
                    if (!athlete) return;
                    setIsSubmitting(true);
                    try {
                      const result = await sendMutation(fetch, "/api/kas/bulk-pay", {
                        method: "POST",
                        headers: { "Content-Type": "application/json", Authorization: `Bearer ${await user?.getIdToken()}` },
                        body: JSON.stringify({ requestId: futureBulkRequestId, athleteId: athlete.id, dates: futureBulkSelected }),
                      });
                      if (!result.ok) throw new Error(result.error);
                      setShowFutureBulkModal(false);
                      setFutureBulkAthleteId("");
                      setFutureBulkDates([]);
                      setFutureBulkSelected([]);
                      setFutureBulkDebts([]);
                      await loadData();
                    } catch (error) {
                      console.error(error);
                      setStatusMessage({ ok: false, text: error instanceof Error ? error.message : "Pembayaran bulk gagal. Periksa koneksi lalu coba lagi." });
                    } finally {
                      setIsSubmitting(false);
                    }
                  }}
                  className="flex-1 rounded-xl bg-primary px-4 py-3 text-sm font-bold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
                >{isSubmitting ? "Memproses..." : `Bayar ${futureBulkSelected.length} Tanggal`}</button>
              </div>
            </div>
          </div>
        )}

        {showTrxModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-4">
            <div className="w-full max-w-md rounded-2xl border border-border bg-[#111] p-6">
              <h3 className="mb-4 text-xl font-bold text-foreground">Catat Transaksi</h3>
              <form onSubmit={handleAddTransaction}>
                <div className="space-y-4">
                  <div>
                    <label className="mb-2 block text-sm font-medium text-muted-foreground">Jenis Transaksi</label>
                    <select value={trxType} onChange={(e) => setTrxType(e.target.value as TransactionType)} className="w-full rounded-xl border border-border bg-black px-4 py-3 text-foreground">
                      <option value="IN_JOB">Pemasukan Uang Job / Lomba</option>
                      <option value="IN_OTHER">Pemasukan Lainnya (Donasi dll)</option>
                      <option value="OUT_EXPENSE">Pengeluaran Tim (Beli matras dll)</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-2 block text-sm font-medium text-muted-foreground">Kota</label>
                    <select value={trxCity} onChange={(e) => setTrxCity(e.target.value)} className="w-full rounded-xl border border-border bg-black px-4 py-3 text-foreground">
                      <option value="">Gabungan (tidak dipisah kota)</option>
                      {cities.map((city) => <option key={city} value={city}>{city}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="mb-2 block text-sm font-medium text-muted-foreground">Nominal (Rp)</label>
                    <input type="number" required value={trxAmount} onChange={(e) => setTrxAmount(e.target.value)} className="w-full rounded-xl border border-border bg-black px-4 py-3 text-foreground placeholder-slate-600" placeholder="1000000" />
                  </div>
                  <div>
                    <label className="mb-2 block text-sm font-medium text-muted-foreground">Keterangan</label>
                    <input type="text" required value={trxDesc} onChange={(e) => setTrxDesc(e.target.value)} className="w-full rounded-xl border border-border bg-black px-4 py-3 text-foreground placeholder-slate-600" placeholder="Contoh: Honor DBL / Beli lakban..." />
                  </div>
                </div>
                <div className="mt-8 flex gap-3">
                  <button type="button" onClick={() => setShowTrxModal(false)} className="flex-1 rounded-xl border border-border bg-transparent px-4 py-3 text-sm font-medium text-foreground hover:bg-secondary">Batal</button>
                  <button type="submit" disabled={isSubmitting} className="flex-1 rounded-xl bg-indigo-500 px-4 py-3 text-sm font-bold text-foreground hover:bg-indigo-400 disabled:opacity-50">
                    {isSubmitting ? "Menyimpan..." : "Simpan Transaksi"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {showDebtModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-4">
            <div className="w-full max-w-md rounded-2xl border border-border bg-[#111] p-6">
              <h3 className="mb-4 text-xl font-bold text-foreground">Tambah Hutang Kas</h3>
              <form onSubmit={handleAddDebt}>
                <div className="space-y-4">
                  <div>
                    <label className="mb-2 block text-sm font-medium text-muted-foreground">Kreditur (yang harus dibayar)</label>
                    <input type="text" required value={debtCreditor} onChange={(e) => setDebtCreditor(e.target.value)} className="w-full rounded-xl border border-border bg-black px-4 py-3 text-foreground placeholder-slate-600" placeholder="Contoh: Aadi" />
                  </div>
                  <div>
                    <label className="mb-2 block text-sm font-medium text-muted-foreground">Nominal (Rp)</label>
                    <input type="number" required value={debtAmount} onChange={(e) => setDebtAmount(e.target.value)} className="w-full rounded-xl border border-border bg-black px-4 py-3 text-foreground placeholder-slate-600" placeholder="400000" />
                  </div>
                  <div>
                    <label className="mb-2 block text-sm font-medium text-muted-foreground">Kota</label>
                    <select value={debtCity} onChange={(e) => setDebtCity(e.target.value)} className="w-full rounded-xl border border-border bg-black px-4 py-3 text-foreground">
                      <option value="">Gabungan (tidak dipisah kota)</option>
                      {cities.map((city) => <option key={city} value={city}>{city}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="mb-2 block text-sm font-medium text-muted-foreground">Tanggal</label>
                    <input type="date" required value={debtDate} onChange={(e) => setDebtDate(e.target.value)} className="w-full rounded-xl border border-border bg-black px-4 py-3 text-foreground" />
                  </div>
                  <div>
                    <label className="mb-2 block text-sm font-medium text-muted-foreground">Keterangan (opsional)</label>
                    <input type="text" value={debtDesc} onChange={(e) => setDebtDesc(e.target.value)} className="w-full rounded-xl border border-border bg-black px-4 py-3 text-foreground placeholder-slate-600" placeholder="Contoh: Pinjaman dana talangan" />
                  </div>
                </div>
                <div className="mt-8 flex gap-3">
                  <button type="button" onClick={() => setShowDebtModal(false)} className="flex-1 rounded-xl border border-border bg-transparent px-4 py-3 text-sm font-medium text-foreground hover:bg-secondary">Batal</button>
                  <button type="submit" disabled={isSubmitting} className="flex-1 rounded-xl bg-rose-500 px-4 py-3 text-sm font-bold text-white hover:bg-rose-400 disabled:opacity-50">
                    {isSubmitting ? "Menyimpan..." : "Simpan Hutang"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}


        {/* MODAL BULK PAYMENT - Pilih tanggal latihan yang mau dibayar */}
        {showBulkModal && selectedAthleteForBulk && (() => {
          const selectedTotal = bulkPaymentRecords.filter(r => r.selected).reduce((sum, r) => sum + r.toPay, 0);
          const selectedCount = bulkPaymentRecords.filter(r => r.selected).length;
          const allSelected = bulkPaymentRecords.length > 0 && selectedCount === bulkPaymentRecords.length;
          return (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-4">
              <div className="w-full max-w-lg rounded-2xl border border-border bg-[#111] p-6 max-h-[90vh] flex flex-col">
                <div className="flex justify-between items-center mb-4">
                  <div>
                    <h3 className="text-xl font-bold text-foreground">Bayar Tagihan</h3>
                    <p className="text-sm text-muted-foreground mt-0.5">{selectedAthleteForBulk.name}</p>
                  </div>
                  <button onClick={() => setShowBulkModal(false)}><XCircle className="w-6 h-6 text-muted-foreground hover:text-foreground transition-colors" /></button>
                </div>

                <div className="flex items-center justify-between mb-3">
                  <p className="text-sm font-semibold text-foreground/80">Centang yang mau dibayar. Salah catat? Ubah statusnya — langsung tersimpan.</p>
                  <button
                    onClick={() => {
                      const newVal = !allSelected;
                      setBulkPaymentRecords(prev => prev.map(r => ({ ...r, selected: newVal })));
                    }}
                    className="shrink-0 whitespace-nowrap pl-3 text-xs font-medium text-primary hover:text-primary-hover transition-colors"
                  >
                    {allSelected ? "Batal Semua" : "Pilih Semua"}
                  </button>
                </div>

                <div className="rounded-xl bg-card border border-border overflow-y-auto max-h-[40vh] flex-1 min-h-0">
                  <ul className="divide-y divide-border">
                    {bulkPaymentRecords.map((r, i) => (
                      <li
                        key={r.record.id ?? i}
                        onClick={() => {
                          setBulkPaymentRecords(prev => prev.map((item, idx) =>
                            idx === i ? { ...item, selected: !item.selected } : item
                          ));
                        }}
                        className={`flex items-center gap-3 px-4 py-3 cursor-pointer transition-colors ${r.selected ? 'bg-primary/10' : 'hover:bg-white/[0.03]'}`}
                      >
                        <input
                          type="checkbox"
                          checked={r.selected}
                          onChange={() => { }}
                          className="w-4 h-4 rounded border-border bg-background accent-[hsl(var(--primary))] focus:ring-ring focus:ring-offset-background pointer-events-none"
                        />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm text-foreground font-medium">
                            {format(new Date(r.record.date), 'EEEE, dd MMM yyyy', { locale: idLocale })}
                          </p>
                          <select
                            aria-label={`Ubah status ${r.record.date}`}
                            value={kasStatusOf(r.record)}
                            disabled={!r.record.id || statusSaving !== null || isSubmitting}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => changeDebtStatus(r.record, e.target.value as KasStatus)}
                            className="mt-1.5 h-8 w-full max-w-[220px] rounded-md border border-border bg-black/60 px-2 text-[13px] text-foreground disabled:opacity-50"
                          >
                            {KAS_STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label.split(" — ")[0]}</option>)}
                          </select>
                          {statusSaving === r.record.id && <p className="mt-1 text-[11px] text-primary">Menyimpan...</p>}
                        </div>
                        <span className={`text-sm font-bold shrink-0 ${r.selected ? 'text-primary' : 'text-foreground'}`}>
                          Rp {r.toPay.toLocaleString('id-ID')}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
                {bulkPaymentRecords.length === 0 && <p className="mt-3 text-center text-sm text-success">Tidak ada tunggakan tersisa untuk atlet ini.</p>}
                {statusMessage && <p role="status" className={`mt-3 rounded-lg border px-3 py-2 text-xs ${statusMessage.ok ? "border-success/30 bg-success/10 text-emerald-200" : "border-ribbon/40 bg-ribbon/10 text-rose-200"}`}>{statusMessage.text}</p>}

                <div className="mt-4 rounded-xl bg-card border border-border p-4">
                  <div className="flex justify-between items-center">
                    <div>
                      <p className="text-xs text-muted-foreground">Dipilih: {selectedCount} dari {bulkPaymentRecords.length} latihan</p>
                      <p className="text-lg font-black text-primary mt-0.5">
                        Rp {selectedTotal.toLocaleString('id-ID')}
                      </p>
                    </div>
                  </div>
                </div>

                <button
                  onClick={async () => {
                    const toSettle = bulkPaymentRecords.filter(r => r.selected);
                    if (toSettle.length === 0) return;
                    setIsSubmitting(true);

                    try {
                      // One server transaction for all selected dates: either every date is settled or none is.
                      const result = await sendMutation(fetch, "/api/kas/bulk-pay", {
                        method: "POST",
                        headers: { "Content-Type": "application/json", Authorization: `Bearer ${await user?.getIdToken()}` },
                        body: JSON.stringify({
                          requestId: newRequestId(),
                          athleteId: selectedAthleteForBulk.id,
                          dates: toSettle.map((r) => r.record.date),
                        }),
                      });
                      if (!result.ok) throw new Error(result.error);
                      setShowBulkModal(false);
                      await loadData();
                    } catch (e) {
                      console.error(e);
                      setStatusMessage({ ok: false, text: e instanceof Error ? e.message : "Pembayaran gagal. Periksa koneksi lalu coba lagi." });
                    } finally {
                      setIsSubmitting(false);
                    }
                  }}
                  disabled={isSubmitting || statusSaving !== null || selectedCount === 0}
                  className="mt-4 w-full rounded-xl bg-primary px-4 py-3 text-sm font-bold text-primary-foreground hover:bg-primary-hover disabled:opacity-50 transition-colors"
                >
                  {isSubmitting ? "Memproses..." : selectedCount === 0 ? "Pilih latihan yang mau dibayar" : `Lunasi ${selectedCount} Latihan — Rp ${selectedTotal.toLocaleString('id-ID')}`}
                </button>
              </div>
            </div>
          );
        })()}


      </div>
    </main>
  );
}
