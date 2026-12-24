"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { apiFetch } from "../../../../lib/api";
import { useSession } from "../../../../lib/session";
import { canManage, useMyRole } from "../../../../lib/useMyRole";
import { NotificationPreferences } from "../../../../components/settings/NotificationPreferences";
import { PageHeader } from "../../../../components/ui/PageHeader";
import { Banner } from "../../../../components/ui/Banner";
import { LoadingRegion, Skeleton } from "../../../../components/Skeleton";

interface Member {
  userId: string;
  email: string;
  role: string;
}

// Owner/admin editing one member's own notification filter directly (as opposed to the
// org-wide default on /settings/notifications). Reached from Team via the bell icon.
export default function MemberNotificationsPage() {
  const { userId } = useParams<{ userId: string }>();
  const role = useMyRole();
  const { me } = useSession();
  const [member, setMember] = useState<Member | null | undefined>(undefined);

  useEffect(() => {
    apiFetch<Member[]>("/api/organization/members")
      .then((members) => setMember(members.find((m) => m.userId === userId) ?? null))
      .catch(() => setMember(null));
  }, [userId]);

  const editable = canManage(role) && !me?.adminView;

  return (
    <div className="max-w-2xl">
      <PageHeader
        title={member ? `Notifications \u2014 ${member.email}` : "Notifications"}
        description={
          <>
            Which brands and alert kinds this member sees in-app and gets emailed about.{" "}
            <Link href="/team" className="text-primary hover:underline">
              Back to Team
            </Link>
            .
          </>
        }
      />
      {!canManage(role) ? (
        <Banner tone="error">Only owners and admins can view a teammate&apos;s notification settings.</Banner>
      ) : member === undefined ? (
        <LoadingRegion label="Loading member">
          <Skeleton className="h-40 w-full" />
        </LoadingRegion>
      ) : member === null ? (
        <Banner tone="error">That person isn&apos;t a member of this organization.</Banner>
      ) : (
        <NotificationPreferences editable={editable} endpoint={`/api/organization/members/${userId}/notification-preferences`} />
      )}
    </div>
  );
}
