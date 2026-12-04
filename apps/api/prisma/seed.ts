import { OrganizationRole, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  // Demo password hash placeholder; real Argon2id auth registration/login lands in Mission 3.
  const demoPasswordHash = '$argon2id$v=19$m=65536,t=3,p=4$ZGVtb3NhbHQ$ZGVtb2hhc2g';

  const alice = await prisma.user.upsert({
    where: { email: 'alice@flowdesk.dev' },
    update: { fullName: 'Alice Mercer' },
    create: {
      email: 'alice@flowdesk.dev',
      fullName: 'Alice Mercer',
      passwordHash: demoPasswordHash,
      isActive: true,
    },
  });

  const bob = await prisma.user.upsert({
    where: { email: 'bob@flowdesk.dev' },
    update: { fullName: 'Bob Vance' },
    create: {
      email: 'bob@flowdesk.dev',
      fullName: 'Bob Vance',
      passwordHash: demoPasswordHash,
      isActive: true,
    },
  });

  const acme = await prisma.organization.upsert({
    where: { slug: 'acme-corp' },
    update: { name: 'Acme Corporation' },
    create: {
      name: 'Acme Corporation',
      slug: 'acme-corp',
      settings: { timezone: 'UTC', allowPublicInvites: false },
    },
  });

  const globex = await prisma.organization.upsert({
    where: { slug: 'globex-inc' },
    update: { name: 'Globex Inc.' },
    create: {
      name: 'Globex Inc.',
      slug: 'globex-inc',
      settings: { timezone: 'America/New_York', allowPublicInvites: false },
    },
  });

  await prisma.organizationMembership.upsert({
    where: { organizationId_userId: { organizationId: acme.id, userId: alice.id } },
    update: { role: OrganizationRole.OWNER },
    create: {
      organizationId: acme.id,
      userId: alice.id,
      role: OrganizationRole.OWNER,
    },
  });

  await prisma.organizationMembership.upsert({
    where: { organizationId_userId: { organizationId: acme.id, userId: bob.id } },
    update: { role: OrganizationRole.MEMBER },
    create: {
      organizationId: acme.id,
      userId: bob.id,
      role: OrganizationRole.MEMBER,
    },
  });

  // Demonstrates multi-org membership with different roles per organization.
  await prisma.organizationMembership.upsert({
    where: { organizationId_userId: { organizationId: globex.id, userId: alice.id } },
    update: { role: OrganizationRole.MANAGER },
    create: {
      organizationId: globex.id,
      userId: alice.id,
      role: OrganizationRole.MANAGER,
    },
  });

  const existingSeedAudit = await prisma.auditLog.findFirst({
    where: {
      organizationId: acme.id,
      action: 'system.seed.executed',
    },
  });

  if (!existingSeedAudit) {
    await prisma.auditLog.create({
      data: {
        organizationId: acme.id,
        actorUserId: alice.id,
        action: 'system.seed.executed',
        resourceType: 'Organization',
        resourceId: acme.id,
        metadata: { source: 'prisma/seed.ts' },
      },
    });
  }
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error) => {
    console.error('Seed failed:', error);
    await prisma.$disconnect();
    process.exit(1);
  });
