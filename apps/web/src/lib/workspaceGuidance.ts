export function inboxGuidance(enabled: boolean, connected: boolean) {
  if (connected) return "Page inbox access is read-only. You can review recent conversations and draft replies here.";
  if (!enabled) return "Messenger is not configured on this deployment. Ask the site administrator to enable Page inbox access. Connecting Facebook alone does not enable it.";
  return "Choose Connect Page inbox to allow read-only access to recent conversations and draft replies.";
}
