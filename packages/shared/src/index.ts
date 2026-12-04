/**
 * Organization-scoped roles enforced by the backend authorization layer.
 */
export enum OrganizationRole {
  OWNER = 'OWNER',
  ADMIN = 'ADMIN',
  MANAGER = 'MANAGER',
  MEMBER = 'MEMBER',
}

/**
 * Explicit permissions evaluated by backend authorization guards.
 */
export enum Permission {
  ORG_READ = 'org:read',
  ORG_UPDATE = 'org:update',
  ORG_SETTINGS_UPDATE = 'org:settings:update',
  ORG_DELETE = 'org:delete',
  MEMBER_READ = 'member:read',
  MEMBER_INVITE = 'member:invite',
  MEMBER_ROLE_UPDATE = 'member:role:update',
  MEMBER_REMOVE = 'member:remove',
  TEAM_READ = 'team:read',
  TEAM_MANAGE = 'team:manage',
  PROJECT_READ = 'project:read',
  PROJECT_MANAGE = 'project:manage',
  TASK_READ = 'task:read',
  TASK_WRITE = 'task:write',
  TASK_DELETE = 'task:delete',
  FILE_READ = 'file:read',
  FILE_WRITE = 'file:write',
  FILE_DELETE = 'file:delete',
  AUDIT_READ = 'audit:read',
  REPORT_READ = 'report:read',
}

/**
 * Canonical role-to-permission matrix shared across backend and frontend.
 */
export const ROLE_PERMISSIONS: Record<OrganizationRole, readonly Permission[]> = {
  [OrganizationRole.OWNER]: Object.values(Permission),
  [OrganizationRole.ADMIN]: [
    Permission.ORG_READ,
    Permission.ORG_UPDATE,
    Permission.ORG_SETTINGS_UPDATE,
    Permission.MEMBER_READ,
    Permission.MEMBER_INVITE,
    Permission.MEMBER_ROLE_UPDATE,
    Permission.MEMBER_REMOVE,
    Permission.TEAM_READ,
    Permission.TEAM_MANAGE,
    Permission.PROJECT_READ,
    Permission.PROJECT_MANAGE,
    Permission.TASK_READ,
    Permission.TASK_WRITE,
    Permission.TASK_DELETE,
    Permission.FILE_READ,
    Permission.FILE_WRITE,
    Permission.FILE_DELETE,
    Permission.AUDIT_READ,
    Permission.REPORT_READ,
  ],
  [OrganizationRole.MANAGER]: [
    Permission.ORG_READ,
    Permission.MEMBER_READ,
    Permission.TEAM_READ,
    Permission.TEAM_MANAGE,
    Permission.PROJECT_READ,
    Permission.PROJECT_MANAGE,
    Permission.TASK_READ,
    Permission.TASK_WRITE,
    Permission.TASK_DELETE,
    Permission.FILE_READ,
    Permission.FILE_WRITE,
    Permission.FILE_DELETE,
    Permission.REPORT_READ,
  ],
  [OrganizationRole.MEMBER]: [
    Permission.ORG_READ,
    Permission.MEMBER_READ,
    Permission.TEAM_READ,
    Permission.PROJECT_READ,
    Permission.TASK_READ,
    Permission.TASK_WRITE,
    Permission.FILE_READ,
    Permission.FILE_WRITE,
    Permission.REPORT_READ,
  ],
};

export function hasPermissions(
  role: OrganizationRole,
  required: readonly Permission[],
): boolean {
  const granted = ROLE_PERMISSIONS[role];
  return required.every((perm) => granted.includes(perm));
}

/**
 * Standard API error response envelope shared across backend and frontend.
 */
export interface ApiErrorResponse {
  statusCode: number;
  error: string;
  message: string | string[];
  requestId?: string;
  timestamp: string;
  path: string;
}

/**
 * Standard health check status returned by /health/live and /health/ready.
 */
export interface HealthCheckResponse {
  status: 'ok' | 'degraded' | 'error';
  service: string;
  timestamp: string;
  uptimeSeconds: number;
}
