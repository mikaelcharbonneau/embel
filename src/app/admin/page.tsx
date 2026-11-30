import { redirect } from "next/navigation";
import { adminSections } from "@/components/admin/admin-sections";

/** The admin area opens on its first page. */
export default function AdminPage() {
  redirect(adminSections[0].href);
}
