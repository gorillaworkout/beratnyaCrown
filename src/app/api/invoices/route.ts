import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";
import { formatInvoiceNumber, validateInvoiceInput } from "@/lib/invoice";
import { ADMIN_ONLY, INVOICES, invoiceFromDoc } from "@/lib/invoice-server";
import { isValidRequestId } from "@/lib/savings-client";
import { authErrorResponse, requireAdmin } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireAdmin(request);
    const snapshot = await adminDb.collection(INVOICES).orderBy("createdAt", "desc").limit(500).get();
    return Response.json({ invoices: snapshot.docs.map(invoiceFromDoc) });
  } catch (error) {
    const authResponse = authErrorResponse(error, { forbidden: ADMIN_ONLY });
    if (authResponse) return authResponse;
    console.error("Failed to list invoices", error);
    return Response.json({ error: "Gagal memuat invoice." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const admin = await requireAdmin(request);
    const body = await request.json().catch(() => null);
    // requestId = ID dokumen, jadi klik ganda / retry tidak membuat invoice kedua
    // dan tidak menghabiskan nomor urut.
    if (!body || !isValidRequestId(body.requestId)) {
      return Response.json({ error: "Muat ulang halaman lalu coba lagi." }, { status: 400 });
    }
    const result = validateInvoiceInput(body);
    if (!result.ok) return Response.json({ error: result.error }, { status: 400 });

    const [year, month] = result.value.issueDate.split("-").map(Number);
    const ref = adminDb.collection(INVOICES).doc(body.requestId);
    const counterRef = adminDb.collection("crown-counters").doc(`invoice-${year}-${String(month).padStart(2, "0")}`);

    const created = await adminDb.runTransaction(async (tx) => {
      const [existing, counter] = await tx.getAll(ref, counterRef);
      if (existing.exists) return false;
      const seq = Number(counter.data()?.value ?? 0) + 1;
      tx.set(counterRef, { value: seq, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      tx.set(ref, {
        ...result.value,
        number: formatInvoiceNumber(year, month, seq),
        payments: [],
        cancelled: false,
        createdByUid: admin.uid,
        createdByName: admin.name,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      return true;
    });
    const saved = await ref.get();
    return Response.json({ invoice: invoiceFromDoc(saved), duplicate: !created }, { status: created ? 201 : 200 });
  } catch (error) {
    const authResponse = authErrorResponse(error, { forbidden: ADMIN_ONLY });
    if (authResponse) return authResponse;
    console.error("Failed to create invoice", error);
    return Response.json({ error: "Gagal menyimpan invoice." }, { status: 500 });
  }
}
