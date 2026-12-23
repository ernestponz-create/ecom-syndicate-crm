/**
 * True when the signed-in user has the Assigned Only role.
 * Admins never count as assigned-only, matching public.is_assigned_only().
 *
 * Accepts react-admin UserIdentity (extra custom fields) as well as Sale-like objects.
 */
export function isAssignedOnlyIdentity(
  identity?: Record<string, unknown> | null,
): boolean {
  if (!identity) return false;
  return identity.assigned_only === true && identity.administrator !== true;
}
