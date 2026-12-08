// Custom styles (supabase/migrations/20261208150000_custom_styles.sql, docs/custom-styles.md):
// functions where auth.uid() is the signed-in person. Each checks that person's membership of the
// style's workspace (fluid_private.require_member or fluid_private.style_for_write) before acting.
export const personFunctions = {
  "public.create_style(uuid,uuid)": "the person starting a style in a workspace they belong to; recorded as its author",
  "public.save_style_changes(uuid,bigint,jsonb)": "the person saving a style of a workspace they belong to",
  "public.delete_style(uuid)": "the person deleting a style of a workspace they belong to",
};

export const workspaceTables = ["public.styles", "public.style_board_items"];
