import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";
import { validateSettings } from "@/lib/invoice";
import { ADMIN_ONLY, INVOICE_SETTINGS_DOC, settingsFromData } from "@/lib/invoice-server";
import { authErrorResponse, requireAdmin } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireAdmin(request);
    const snap = await adminDb.doc(INVOICE_SETTINGS_DOC).get();
    return Response.json({ settings: settingsFromData(snap.data()) });
  } catch (error) {
    const authResponse = authErrorResponse(error, { forbidden: ADMIN_ONLY });
    if (authResponse) return authResponse;
    console.error("Failed to load invoice settings", error);
    return Response.json({ error: "Gagal memuat pengaturan invoice." }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const admin = await requireAdmin(request);
    const result = validateSettings(await request.json().catch(() => null));
    if (!result.ok) return Response.json({ error: result.error }, { status: 400 });
    await adminDb.doc(INVOICE_SETTINGS_DOC).set({ ...result.value, updatedAt: FieldValue.serverTimestamp(), updatedByName: admin.name });
    return Response.json({ settings: result.value });
  } catch (error) {
    const authResponse = authErrorResponse(error, { forbidden: ADMIN_ONLY });
    if (authResponse) return authResponse;
    console.error("Failed to save invoice settings", error);
    return Response.json({ error: "Gagal menyimpan pengaturan invoice." }, { status: 500 });
  }
}
