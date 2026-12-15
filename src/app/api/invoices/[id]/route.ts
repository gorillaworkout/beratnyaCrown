import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";
import { invoiceTotals, validateInvoiceInput } from "@/lib/invoice";
import { ADMIN_ONLY, INVOICES, invoiceFromDoc } from "@/lib/invoice-server";
import { authErrorResponse, requireAdmin } from "@/lib/server-auth";

// Ubah isi invoice, atau { action: "cancel" | "restore" }. Invoice tidak pernah
// dihapus supaya nomor urut tidak bolong.
export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  try {
    const admin = await requireAdmin(request);
    const body = await request.json().catch(() => null);
    const ref = adminDb.collection(INVOICES).doc(params.id);
    const current = await ref.get();
    if (!current.exists) return Response.json({ error: "Invoice tidak ditemukan." }, { status: 404 });

    if (body?.action === "cancel" || body?.action === "restore") {
      await ref.update({
        cancelled: body.action === "cancel",
        updatedAt: FieldValue.serverTimestamp(),
        updatedByName: admin.name,
      });
    } else {
      const result = validateInvoiceInput(body);
      if (!result.ok) return Response.json({ error: result.error }, { status: 400 });
      const paid = invoiceTotals(invoiceFromDoc(current)).paid;
      if (invoiceTotals(result.value).total < paid) {
        return Response.json({ error: "Total baru lebih kecil dari pembayaran yang sudah tercatat." }, { status: 400 });
      }
      // Nomor tetap; tanggal terbit boleh berubah tanpa mengganti nomor.
      await ref.update({ ...result.value, updatedAt: FieldValue.serverTimestamp(), updatedByName: admin.name });
    }
    return Response.json({ invoice: invoiceFromDoc(await ref.get()) });
  } catch (error) {
    const authResponse = authErrorResponse(error, { forbidden: ADMIN_ONLY });
    if (authResponse) return authResponse;
    console.error("Failed to update invoice", error);
    return Response.json({ error: "Gagal menyimpan invoice." }, { status: 500 });
  }
}
