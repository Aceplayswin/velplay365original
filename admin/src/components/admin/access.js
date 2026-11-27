/** Whether `access` from `/api/v1/admin/access/me` may open `module`.

Unrestricted accounts (no role) and a still-loading profile see everything.
`module` may be one key or a list — any matching view grant is enough.
*/
export function canView(access, module) {
  if (!access || access.unrestricted || module == null || module === '') return true;
  const keys = Array.isArray(module) ? module : [module];
  const grants = access.permissions ?? [];
  return keys.some((key) =>
    grants.some((p) => p.module === key && p.permission === 'view'),
  );
}

/** Whether `access` may take `permission` (an action or "also allowed to"
extra) on `module`. Same leniency as canView — the API enforces it anyway.
*/
export function canDo(access, module, permission) {
  if (!access || access.unrestricted) return true;
  return (access.permissions ?? []).some(
    (p) => p.module === module && p.permission === permission,
  );
}
