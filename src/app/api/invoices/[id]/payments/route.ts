import { randomUUID } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";
import { invoiceTotals, validatePayment } from "@/lib/invoice";
import { ADMIN_ONLY, INVOICES, invoiceFromDoc } from "@/lib/invoice-server";
import { authErrorResponse, requireAdmin } from "@/lib/server-auth";

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function mutate(request: Request, id: string, change: (invoice: ReturnType<typeof invoiceFromDoc>, body: Record<string, unknown>) => unknown[]) {
  try {
    const admin = await requireAdmin(request);
    const body = (await request.json().catch(() => ({}))) ?? {};
    const ref = adminDb.collection(INVOICES).doc(id);
    await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new HttpError(404, "Invoice tidak ditemukan.");
      const invoice = invoiceFromDoc(snap);
      if (invoice.cancelled) throw new HttpError(400, "Invoice sudah dibatalkan.");
      tx.update(ref, { payments: change(invoice, body), updatedAt: FieldValue.serverTimestamp(), updatedByName: admin.name });
    });
    return Response.json({ invoice: invoiceFromDoc(await ref.get()) });
  } catch (error) {
    if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status });
    const authResponse = authErrorResponse(error, { forbidden: ADMIN_ONLY });
    if (authResponse) return authResponse;
    console.error("Failed to update invoice payments", error);
    return Response.json({ error: "Gagal menyimpan pembayaran." }, { status: 500 });
  }
}

export function POST(request: Request, { params }: { params: { id: string } }) {
  return mutate(request, params.id, (invoice, body) => {
    const result = validatePayment(body, invoiceTotals(invoice).remaining);
    if (!result.ok) throw new HttpError(400, result.error);
    return [...invoice.payments, { id: randomUUID(), ...result.value }];
  });
}

export function DELETE(request: Request, { params }: { params: { id: string } }) {
  return mutate(request, params.id, (invoice, body) => {
    const next = invoice.payments.filter((p) => p.id !== body.paymentId);
    if (next.length === invoice.payments.length) throw new HttpError(404, "Pembayaran tidak ditemukan.");
    return next;
  });
}
