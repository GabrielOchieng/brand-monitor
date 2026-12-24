import type { FastifyInstance } from "fastify";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { authenticate, requireRole } from "../lib/auth";
import { withTenant } from "../lib/tenant";
import { effectivePreference, normalizeBrandIds, normalizeMutedKinds } from "../lib/notificationPreference";

const PreferenceSchema = z.object({
  brandIds: z.array(z.string()).max(200),
  mutedKinds: z.array(z.string()).max(50),
});

const PolicySchema = z.object({
  defaultBrandIds: z.array(z.string()).max(200),
  defaultMutedKinds: z.array(z.string()).max(50),
  lockedKinds: z.array(z.string()).max(50),
});

type Tx = Prisma.TransactionClient | PrismaClient;

// Shared by a member editing their own preference (self-service) and an admin editing
// someone else's (routes/members.ts) -- same normalization, same effective-preference shape.
export async function getEffectivePreference(tx: Tx, orgId: string, userId: string) {
  const [pref, policy] = await Promise.all([
    tx.notificationPreference.findUnique({ where: { userId_organizationId: { userId, organizationId: orgId } } }),
    tx.notificationPolicy.findUnique({ where: { organizationId: orgId } }),
  ]);
  return effectivePreference(pref, policy);
}

export async function saveNotificationPreference(
  tx: Tx,
  orgId: string,
  userId: string,
  input: { brandIds: string[]; mutedKinds: string[] }
) {
  const orgBrandIds = new Set((await tx.brand.findMany({ where: { organizationId: orgId }, select: { id: true } })).map((b) => b.id));
  const brandIds = normalizeBrandIds(input.brandIds, orgBrandIds);
  const mutedKinds = normalizeMutedKinds(input.mutedKinds);
  await tx.notificationPreference.upsert({
    where: { userId_organizationId: { userId, organizationId: orgId } },
    create: { userId, organizationId: orgId, brandIds, mutedKinds },
    update: { brandIds, mutedKinds },
  });
  return getEffectivePreference(tx, orgId, userId);
}

// A member's personal notification filter (brands + muted kinds), on top of the org's own
// alert rules (routes/alertRules.ts) and the org's notification policy (below). Any
// authenticated member reads/sets their own -- no role gate beyond being signed in.
export async function notificationPreferenceRoutes(app: FastifyInstance) {
  app.get("/api/notification-preferences", { preHandler: authenticate }, async (request, reply) => {
    const { orgId, userId } = request.auth!;
    const effective = await withTenant(orgId, (tx) => getEffectivePreference(tx, orgId, userId));
    return reply.send(effective);
  });

  app.put("/api/notification-preferences", { preHandler: authenticate }, async (request, reply) => {
    const parsed = PreferenceSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: "invalid_request", details: parsed.error.flatten() });
    const { orgId, userId } = request.auth!;
    const effective = await withTenant(orgId, (tx) => saveNotificationPreference(tx, orgId, userId, parsed.data));
    return reply.send(effective);
  });

  // GET is open to any member (so "My notifications" can show locked-kind badges and the
  // org default); only an owner/admin can change it.
  app.get("/api/notification-policy", { preHandler: authenticate }, async (request, reply) => {
    const orgId = request.auth!.orgId;
    const policy = await withTenant(orgId, (tx) => tx.notificationPolicy.findUnique({ where: { organizationId: orgId } }));
    return reply.send({
      defaultBrandIds: policy?.defaultBrandIds ?? [],
      defaultMutedKinds: policy?.defaultMutedKinds ?? [],
      lockedKinds: policy?.lockedKinds ?? [],
    });
  });

  app.put(
    "/api/notification-policy",
    { preHandler: [authenticate, requireRole("owner", "admin")] },
    async (request, reply) => {
      const parsed = PolicySchema.safeParse(request.body);
      if (!parsed.success) return reply.status(400).send({ error: "invalid_request", details: parsed.error.flatten() });
      const orgId = request.auth!.orgId;
      const saved = await withTenant(orgId, async (tx) => {
        const orgBrandIds = new Set((await tx.brand.findMany({ where: { organizationId: orgId }, select: { id: true } })).map((b) => b.id));
        const defaultBrandIds = normalizeBrandIds(parsed.data.defaultBrandIds, orgBrandIds);
        const defaultMutedKinds = normalizeMutedKinds(parsed.data.defaultMutedKinds);
        const lockedKinds = normalizeMutedKinds(parsed.data.lockedKinds);
        return tx.notificationPolicy.upsert({
          where: { organizationId: orgId },
          create: { organizationId: orgId, defaultBrandIds, defaultMutedKinds, lockedKinds },
          update: { defaultBrandIds, defaultMutedKinds, lockedKinds },
        });
      });
      return reply.send({ defaultBrandIds: saved.defaultBrandIds, defaultMutedKinds: saved.defaultMutedKinds, lockedKinds: saved.lockedKinds });
    }
  );
}
