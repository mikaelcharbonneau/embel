import type { Page } from "@playwright/test";

/** A read sent beside the page, with the page's cookies. A server closes a connection after a few idle seconds, and a
 * read sent at that very moment is lost ("read ECONNRESET"), so it goes out again on a new connection. Any answer counts,
 * whatever its status: only a lost read is repeated. */
export const read = (page: Page, url: string) => page.request.get(url, { maxRetries: 2 });
