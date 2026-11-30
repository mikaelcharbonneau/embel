import type { Metadata } from "next";
import { AdminWorkspace } from "@/components/admin/admin-workspace";
import { InspirationAdmin } from "@/components/admin/inspiration-admin";

export const metadata: Metadata = { title: "Admin · Inspiration" };
export default function AdminInspirationPage() {
  return (
    <AdminWorkspace section="inspiration">
      <InspirationAdmin />
    </AdminWorkspace>
  );
}
