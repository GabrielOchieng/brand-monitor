// Every kind a Notification can carry (MENTIONS_IMPROVEMENT_PLAN.md's notification-preferences
// follow-up): the org-level alert rule kinds (routes/alertRules.ts's ALERT_KINDS) plus a few ad
// hoc kinds for notices that aren't rule-driven. Used to validate and label a member's
// personally muted kinds (NotificationPreference.mutedKinds) -- keep in sync with ALERT_KINDS
// when a new rule kind is added there.
export const NOTIFICATION_KIND_LABELS: Record<string, string> = {
  severity_threshold: "Severity threshold reached",
  new_finding: "New finding",
  score_increase: "Score increase",
  website_activated: "Site went live",
  site_reactivated: "Live again after takedown",
  registration_changed: "Registration changed",
  public_report: "Public scam report",
  takedown_activity: "Takedown activity",
  mention_spike: "Mention volume/sentiment spike",
  fact_check: "Fact-check published",
  manual_search: "Manual search finished",
};

export const NOTIFICATION_KINDS = Object.keys(NOTIFICATION_KIND_LABELS);
