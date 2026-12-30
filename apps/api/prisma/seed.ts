import { PrismaClient } from "@prisma/client";
import { severityForScore } from "@brand-monitor/shared";

const prisma = new PrismaClient();

// Concat-term keywords feed the "brand + support/login/refund/..." candidate pattern in
// permutations.ts. Add any additional domains Jambojet legitimately owns to the
// brand_domains allowlist below -- do not guess these, confirm with the brand owner.
// Compound entries (e.g. "bookfly") are deliberately curated, real-world-realistic
// two-word phrases rather than a full cross-product of every keyword pair -- a blind
// pairwise combination of all keywords here would multiply DNS-check volume
// combinatorially (13 keywords -> 150+ ordered pairs) for mostly nonsensical
// combinations ("supportpay", "refundverify") that add cost without adding real
// detection value. Each compound just rides the existing single-keyword concat logic
// unmodified -- concatPatterns("bookfly") already produces "bookflyjambojet" etc.
const CONCAT_KEYWORDS = [
  "support", "login", "secure", "verify", "refund", "promo", "booking", "pay", "flights", "ke", "fly", "book", "my",
  "bookfly", "flybook", "mybooking", "securelogin", "verifyaccount",
  // Airline-specific terms -- generic enough to apply to any airline brand, not
  // Jambojet-specific phrasing, so this list stays reusable for a future second brand.
  "airways", "airlines", "checkin", "miles", "reservations", "tickets", "express",
];

// Short/common forms of the brand name (BrandKeyword.type "root_abbreviation") -- too
// generic to match alone in nrdMonitorJob.ts's brandMatcher (same reasoning as its
// MIN_VARIANT_LENGTH cutoff), so only trusted there together with a concat keyword.
// Added after flyjamboexpress.online (Dec 2026) went undetected: it drops "jet" from
// "jambojet" entirely, a 3-char deletion that no single-edit typo variant produces.
// Brand-specific by nature (unlike CONCAT_KEYWORDS), so this stays a short, curated list.
const ROOT_ABBREVIATIONS = ["jambo"];

// A small, curated subset of CONCAT_KEYWORDS also gets automatically paired with itself
// (permutations.ts's bounded 2-way combination) -- short, generic, high-signal
// booking/account action-words most plausible as a genuine two-word attacker compound,
// matching the real "book"+"fly" pattern seen this session. Deliberately excludes
// already-long or already-compound entries (reservations, verifyaccount, securelogin,
// booking) -- pairing those further produces unrealistic triple-length strings, not more
// realistic ones. A starting curation, adjustable the same way CONCAT_KEYWORDS is.
const CORE_CONCAT_KEYWORDS = new Set(["fly", "book", "checkin", "login", "verify", "pay"]);

async function seedDemoFinding(
  brandId: string,
  identifier: string,
  events: Array<{ delta: number; reason: string; ruleCode: string }>,
  extra: { registeredAt?: Date; registrar?: string; hasLoginForm?: boolean; hasPaymentForm?: boolean; title?: string }
) {
  const score = Math.max(0, Math.min(100, events.reduce((s, e) => s + e.delta, 0)));
  const severity = severityForScore(score);

  const finding = await prisma.finding.upsert({
    where: { brandId_identifier: { brandId, identifier } },
    create: { brandId, identifier, type: "domain", source: "seed_demo", riskScore: score, severity },
    update: { riskScore: score, severity, source: "seed_demo" },
  });

  await prisma.domainIntel.upsert({
    where: { findingId: finding.id },
    create: {
      findingId: finding.id,
      registrar: extra.registrar ?? "Example Registrar LLC",
      registeredAt: extra.registeredAt ?? new Date(),
      nameservers: ["ns1.example-hosting.com", "ns2.example-hosting.com"],
      ip: "203.0.113.42",
      dnsRecords: { a: ["203.0.113.42"], aaaa: [], ns: ["ns1.example-hosting.com"], mx: [] },
      whoisSource: "rdap",
    },
    update: {},
  });

  await prisma.websiteIntel.upsert({
    where: { findingId: finding.id },
    create: {
      findingId: finding.id,
      title: extra.title ?? "Account Verification Required",
      metaDescription: "Please verify your account to continue.",
      extractedText: "Verify your account details and payment information to avoid suspension.",
      hasLoginForm: extra.hasLoginForm ?? false,
      hasPaymentForm: extra.hasPaymentForm ?? false,
      looksParked: false,
      redirectChain: [`https://${identifier}/`],
    },
    update: {},
  });

  const scan = await prisma.scan.create({
    data: { findingId: finding.id, kind: "recheck", triggeredBy: "manual", score, severity, finishedAt: new Date() },
  });

  await prisma.findingScoreEvent.createMany({
    data: events.map((e) => ({ findingId: finding.id, scanId: scan.id, delta: e.delta, reason: e.reason, ruleCode: e.ruleCode })),
  });

  const positive = events.filter((e) => e.delta > 0);
  if (positive.length > 0) {
    await prisma.findingEvidence.createMany({
      data: positive.map((e) => ({ findingId: finding.id, scanId: scan.id, description: e.reason })),
    });
  }

  // Guaranteed worked examples don't need real ongoing recheck scheduling, but every
  // finding needs *some* nextScanAt for the dispatcher's query to be well-defined, and
  // lastScanId is what makes the detail page's "current breakdown" query find this scan.
  await prisma.finding.update({
    where: { id: finding.id },
    data: { lastScanId: scan.id, nextScanAt: new Date(Date.now() + 24 * 60 * 60 * 1000) },
  });
}

async function main() {
  // To see the seeded data when signed in, set SEED_ORG_ID to your org's id (and optionally
  // SEED_USER_ID/SEED_USER_EMAIL), or create a user in the seeded org with
  // `npm run auth:create-user -- --email you@example.com --org seed-org-jambojet`.
  const orgId = process.env.SEED_ORG_ID ?? "seed-org-jambojet";
  const userId = process.env.SEED_USER_ID;
  const userEmail = process.env.SEED_USER_EMAIL;

  const org = await prisma.organization.upsert({
    where: { id: orgId },
    create: { id: orgId, name: "Jambojet — POC" },
    update: {},
  });

  if (userId && userEmail) {
    await prisma.user.upsert({
      where: { id: userId },
      create: { id: userId, email: userEmail },
      update: { email: userEmail },
    });
    await prisma.membership.upsert({
      where: { userId_organizationId: { userId, organizationId: org.id } },
      create: { userId, organizationId: org.id, role: "owner" },
      update: { role: "owner" },
    });
  }

  const brand = await prisma.brand.upsert({
    where: { id: "seed-brand-jambojet" },
    create: { id: "seed-brand-jambojet", organizationId: org.id, name: "Jambojet", primaryDomain: "jambojet.com" },
    // Re-running with a different SEED_ORG_ID must actually move the brand (and via RLS,
    // its findings) to the new org -- an empty update here silently left a stale org_id
    // in place the first time this was exercised for real, hiding all the seeded data
    // from the new org without any error.
    update: { organizationId: org.id },
  });

  await prisma.brandDomain.upsert({
    where: { brandId_domain: { brandId: brand.id, domain: "jambojet.com" } },
    create: { brandId: brand.id, domain: "jambojet.com", type: "primary" },
    update: {},
  });

  await prisma.brandKeyword.upsert({
    where: { brandId_keyword: { brandId: brand.id, keyword: "jambojet" } },
    create: { brandId: brand.id, keyword: "jambojet", type: "name" },
    update: {},
  });
  await prisma.brandKeyword.upsert({
    where: { brandId_keyword: { brandId: brand.id, keyword: "jambo jet" } },
    create: { brandId: brand.id, keyword: "jambo jet", type: "name" },
    update: {},
  });
  for (const kw of CONCAT_KEYWORDS) {
    const type = CORE_CONCAT_KEYWORDS.has(kw) ? "concat_term_core" : "concat_term";
    await prisma.brandKeyword.upsert({
      where: { brandId_keyword: { brandId: brand.id, keyword: kw } },
      create: { brandId: brand.id, keyword: kw, type },
      // Was `update: {}` -- a no-op on conflict meant a `type` correction here (e.g. this
      // one, promoting existing keywords to concat_term_core) would never retroactively
      // apply to an already-seeded row on re-run.
      update: { type },
    });
  }
  for (const kw of ROOT_ABBREVIATIONS) {
    await prisma.brandKeyword.upsert({
      where: { brandId_keyword: { brandId: brand.id, keyword: kw } },
      create: { brandId: brand.id, keyword: kw, type: "root_abbreviation" },
      update: { type: "root_abbreviation" },
    });
  }

  // Guaranteed worked example (source=seed_demo) so the "explainable score" walkthrough
  // doesn't depend on what happens to be registered in the wild on demo day.
  await seedDemoFinding(
    brand.id,
    "jambojet-secure-login.xyz",
    [
      { delta: 30, reason: "Domain strongly resembles protected brand (92% similarity)", ruleCode: "DOMAIN_SIMILARITY_HIGH" },
      { delta: 30, reason: "Domain registered less than 24 hours ago", ruleCode: "DOMAIN_AGE_LT_24H" },
      { delta: 15, reason: "Website favicon matches the protected brand's favicon", ruleCode: "FAVICON_MATCH" },
      { delta: 15, reason: "Login form detected on website", ruleCode: "LOGIN_FORM_DETECTED" },
      { delta: 10, reason: "Registered under a TLD with elevated abuse history", ruleCode: "HIGH_RISK_TLD" },
    ],
    { registeredAt: new Date(Date.now() - 6 * 60 * 60 * 1000), hasLoginForm: true, title: "Jambojet Account Verification" }
  );

  await seedDemoFinding(
    brand.id,
    "jambojet-promo.top",
    [
      { delta: 15, reason: "Domain moderately resembles protected brand (68% similarity)", ruleCode: "DOMAIN_SIMILARITY_MEDIUM" },
      { delta: 10, reason: "Registered under a TLD with elevated abuse history", ruleCode: "HIGH_RISK_TLD" },
      { delta: 15, reason: "Payment-related form or language detected on website", ruleCode: "PAYMENT_FORM_DETECTED" },
    ],
    { registeredAt: new Date(Date.now() - 20 * 24 * 60 * 60 * 1000), hasPaymentForm: true, title: "Claim Your Jambojet Prize" }
  );

  console.log(`Seeded organization "${org.name}" and brand "${brand.name}" with 2 demo findings.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
