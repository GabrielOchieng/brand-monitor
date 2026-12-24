"use client";

import { NotificationPreferences } from "../../../components/settings/NotificationPreferences";
import { useSession } from "../../../lib/session";

export default function NotificationPreferencesPage() {
  const { me } = useSession();
  return <NotificationPreferences editable={!me?.adminView} />;
}
