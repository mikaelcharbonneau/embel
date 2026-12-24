import { expect, it } from "vitest";
import { appConfig as config } from "../../next.config";

it("lets browsers keep public pictures and fonts without caching admin uploads", async () => {
  const headers = await config.headers!();
  const cached = headers.filter((row) =>
    row.headers.some((header) => header.key === "Cache-Control" && header.value.includes("max-age=86400")),
  );
  expect(cached.map((row) => row.source)).toEqual([
    "/inspiration/brands/:path*",
    "/inspiration/logos/:path*",
    "/home-examples/:path*",
    "/landing/:version/:picture.webp",
    "/fonts/:path*",
  ]);
  expect(cached.some((row) => row.source.startsWith("/inspiration/uploads"))).toBe(false);
  // The landing page itself has to change with a release.
  expect(cached.some((row) => row.source === "/landing/:path*")).toBe(false);
});
