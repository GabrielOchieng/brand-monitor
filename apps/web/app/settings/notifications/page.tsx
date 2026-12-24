"use client";

import { NotificationPreferences } from "../../../components/settings/NotificationPreferences";
import { NotificationPolicySettings } from "../../../components/settings/NotificationPolicySettings";
import { SettingsHead } from "../../../components/settings/Section";
import { useSession } from "../../../lib/session";
import { canManage, useMyRole } from "../../../lib/useMyRole";

export default function NotificationPreferencesPage() {
  const { me } = useSession();
  const role = useMyRole();
  const editable = !me?.adminView;
  return (
    <div className="space-y-10">
      {canManage(role) && <NotificationPolicySettings editable={editable} />}
      <div className="space-y-3.5">
        <SettingsHead title="My notifications" description="Your own personal filter, on top of anything above." />
        <NotificationPreferences editable={editable} />
      </div>
    </div>
  );
}
