"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  INSTALLMENT_PLAN_ID,
  shortMonthLabel,
  type InstallmentPlan,
} from "@/lib/installments";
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

const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });

/**
 * Bagian terstruktur untuk rencana cicilan Kejurda & Kejurnas di Information
 * Board: tabel rincian biaya + timeline termin. Data dibaca langsung dari
 * dokumen rencana (crown-installment-plans). Bila dokumen tidak ada,
 * bagian ini tidak tampil sama sekali.
 */
export function PlanInfoSection() {
  const [plan, setPlan] = useState<InstallmentPlan | null>(null);

  useEffect(() => onSnapshot(doc(db, "crown-installment-plans", INSTALLMENT_PLAN_ID), (snapshot) => {
    setPlan(snapshot.exists() ? ({ id: snapshot.id, ...snapshot.data() } as InstallmentPlan) : null);
  }), []);

  if (!plan) return null;

  const firstExpected = plan.terms[0]?.expected;

  return (
    <Card className="border-amber-500/25 bg-amber-950/10 text-foreground">
      <CardHeader className="pb-3 border-b border-border">
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle className="text-lg text-amber-100">{plan.name}</CardTitle>
            <CardDescription className="text-amber-200/60 mt-1">
              Biaya per atlet · total {rupiah.format(plan.totalTarget)}
            </CardDescription>
          </div>
          <span className="shrink-0 rounded-full border border-warning/30 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-warning">CICILAN</span>
        </div>
      </CardHeader>
      <CardContent className="space-y-5 pt-4">
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Rincian biaya</p>
          <Table>
            <TableHeader>
              <TableRow className="border-border">
                <TableHead className="text-muted-foreground">Item</TableHead>
                <TableHead className="text-right text-muted-foreground">Biaya</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {plan.items.map((item, index) => (
                <TableRow key={item.label} className={`border-border ${index % 2 === 1 ? "bg-card" : ""}`}>
                  <TableCell className="py-2 text-foreground">{item.label}</TableCell>
                  <TableCell className="py-2 text-right text-foreground">{rupiah.format(item.amount)}</TableCell>
                </TableRow>
              ))}
              <TableRow className="border-warning/25 bg-warning/10">
                <TableCell className="py-2 font-bold text-amber-100">Total per atlet</TableCell>
                <TableCell className="py-2 text-right font-bold text-amber-100">{rupiah.format(plan.totalTarget)}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Termin cicilan</p>
          <div className="flex flex-wrap gap-2">
            {plan.terms.map((term) => (
              <span
                key={term.month}
                className={`rounded-full border px-3 py-1.5 text-xs ${term.expected !== firstExpected ? "border-amber-500/40 bg-amber-500/15 text-amber-200" : "border-border bg-card text-foreground"}`}
              >
                <span className="font-semibold">{shortMonthLabel(term.month)}</span>
                {" · "}
                {rupiah.format(term.expected)}
              </span>
            ))}
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          Nominal bayar boleh beda tiap bulan — progres tiap atlet tercatat di{" "}
          <Link href="/dashboard/savings" className="font-medium text-warning hover:text-amber-200">
            Tabungan
          </Link>
          .
        </p>
      </CardContent>
    </Card>
  );
}
