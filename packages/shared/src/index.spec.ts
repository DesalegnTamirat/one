import { describe, expect, it } from 'vitest';
import { OrganizationRole, Permission, hasPermissions } from './index';

describe('RBAC permissions matrix', () => {
  it('defines the four expected organization-scoped roles', () => {
    expect(Object.values(OrganizationRole)).toEqual(['OWNER', 'ADMIN', 'MANAGER', 'MEMBER']);
  });

  it('grants all permissions to OWNER and restricts MEMBER from admin actions', () => {
    expect(hasPermissions(OrganizationRole.OWNER, [Permission.ORG_DELETE, Permission.AUDIT_READ])).toBe(true);
    expect(hasPermissions(OrganizationRole.MEMBER, [Permission.TASK_WRITE])).toBe(true);
    expect(hasPermissions(OrganizationRole.MEMBER, [Permission.MEMBER_INVITE])).toBe(false);
    expect(hasPermissions(OrganizationRole.MANAGER, [Permission.PROJECT_MANAGE])).toBe(true);
    expect(hasPermissions(OrganizationRole.MANAGER, [Permission.ORG_SETTINGS_UPDATE])).toBe(false);
  });
});
