/** The pages of the admin area, in the order of its tabs. Add a page here, its route under
 * src/app/admin and its server functions behind requireAdmin (docs/admin.md). */
export const adminSections = [{ id: "inspiration", label: "Inspiration", href: "/admin/inspiration" }] as const;
export type AdminSectionId = (typeof adminSections)[number]["id"];
