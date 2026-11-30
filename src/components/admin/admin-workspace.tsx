"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useAccountSession } from "@/components/workspace/account-session";
import { Button, ButtonLink } from "@/components/ui/button";
import { EmptyState, LoadingRegion, Skeleton } from "@/components/ui/feedback";
import { adminSections, type AdminSectionId } from "./admin-sections";
import "@/styles/admin.css";

/** The frame every admin page shares: the title and one tab per page. Each page checks admin
 * access with its own first request; the server refuses everyone else. */
export function AdminWorkspace({ section, children }: { section: AdminSectionId; children: ReactNode }) {
  const { session, refresh } = useAccountSession();
  if (session.status === "signed_out")
    return (
      <div className="e-container e-page">
        <EmptyState
          icon="lock"
          headingLevel={1}
          title="Sign in to continue"
          action={
            <ButtonLink variant="primary" href="/sign-in">
              Sign in
            </ButtonLink>
          }
        />
      </div>
    );
  return (
    <div className="admin e-container e-page">
      <header className="admin-heading">
        <h1 className="admin-heading__title">Admin</h1>
      </header>
      <nav className="e-tabs admin-tabs" aria-label="Admin pages">
        {adminSections.map((item) => (
          <Link
            key={item.id}
            className="e-tab"
            href={item.href}
            aria-current={item.id === section ? "page" : undefined}
          >
            {item.label}
          </Link>
        ))}
      </nav>
      {session.status === "ready" ? (
        children
      ) : session.status !== "checking" ? (
        <EmptyState
          danger
          icon="circle-alert"
          title="Your account could not be checked"
          action={
            <Button variant="primary" onClick={refresh}>
              Try again
            </Button>
          }
        />
      ) : (
        <LoadingRegion label="Checking your account">
          <Skeleton shape="block" />
        </LoadingRegion>
      )}
    </div>
  );
}
