import { describe, expect, it } from 'vitest';
import { OrganizationRole } from './index';

describe('OrganizationRole', () => {
  it('defines the four expected organization-scoped roles', () => {
    expect(Object.values(OrganizationRole)).toEqual(['OWNER', 'ADMIN', 'MANAGER', 'MEMBER']);
  });
});
