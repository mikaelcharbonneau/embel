import type { ComponentProps } from "react";

/** A link to the rest of Embel. It loads the next page in full instead of swapping it in: this page has none of the
 * app's frame, and a swap to /sign-in would open the sign-in dialog on top of the posters. */
export function AppLink({ href, ...props }: Omit<ComponentProps<"a">, "href"> & { href: string }) {
  return <a href={href} {...props} />;
}
