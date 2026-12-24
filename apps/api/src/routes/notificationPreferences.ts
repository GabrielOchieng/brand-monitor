import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authenticate } from "../lib/auth";
import { withTenant } from "../lib/tenant";
import { normalizeBrandIds, normalizeMutedKinds } from "../lib/notificationPreference";

const PreferenceSchema = z.object({
  brandIds: z.array(z.string()).max(200),
  mutedKinds: z.array(z.string()).max(50),
});

// A member's personal notification filter (brands + muted kinds), on top of the org's own
// alert rules (routes/alertRules.ts). Any authenticated member sets their own -- this isn't an
// org-wide setting, so no role gate beyond being signed in.
export async function notificationPreferenceRoutes(app: FastifyInstance) {
  app.get("/api/notification-preferences", { preHandler: authenticate }, async (request, reply) => {
    const orgId = request.auth!.orgId;
    const userId = request.auth!.userId;
    const pref = await withTenant(orgId, (tx) =>
      tx.notificationPreference.findUnique({ where: { userId_organizationId: { userId, organizationId: orgId } } })
    );
    return reply.send({ brandIds: pref?.brandIds ?? [], mutedKinds: pref?.mutedKinds ?? [] });
  });

  app.put("/api/notification-preferences", { preHandler: authenticate }, async (request, reply) => {
    const parsed = PreferenceSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: "invalid_request", details: parsed.error.flatten() });
    const orgId = request.auth!.orgId;
    const userId = request.auth!.userId;

    const saved = await withTenant(orgId, async (tx) => {
      const orgBrandIds = new Set((await tx.brand.findMany({ where: { organizationId: orgId }, select: { id: true } })).map((b) => b.id));
      const brandIds = normalizeBrandIds(parsed.data.brandIds, orgBrandIds);
      const mutedKinds = normalizeMutedKinds(parsed.data.mutedKinds);
      return tx.notificationPreference.upsert({
        where: { userId_organizationId: { userId, organizationId: orgId } },
        create: { userId, organizationId: orgId, brandIds, mutedKinds },
        update: { brandIds, mutedKinds },
      });
    });
    return reply.send({ brandIds: saved.brandIds, mutedKinds: saved.mutedKinds });
  });
}
