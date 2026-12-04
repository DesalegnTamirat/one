import { OrganizationRole } from '@flowdesk/shared';

export default function HomePage() {
  const roles = Object.values(OrganizationRole);

  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col justify-center px-6 py-16">
      <span className="mb-3 inline-flex w-fit rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
        Mission 1 — Foundation Ready
      </span>
      <h1 className="text-4xl font-bold tracking-tight text-white">FlowDesk</h1>
      <p className="mt-4 text-lg text-slate-300">
        Multi-tenant SaaS business operations platform built as a modular monolith with NestJS,
        Next.js, PostgreSQL, Redis, and S3-compatible storage.
      </p>
      <div className="mt-8 rounded-xl border border-slate-800 bg-slate-900/60 p-5">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
          Configured Organization Roles
        </h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {roles.map((role) => (
            <span
              key={role}
              className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1 text-sm font-mono text-slate-200"
            >
              {role}
            </span>
          ))}
        </div>
      </div>
    </main>
  );
}
