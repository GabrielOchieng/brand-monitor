-- CreateTable
CREATE TABLE "notification_policies" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "default_brand_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "default_muted_kinds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "locked_kinds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_policies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "notification_policies_organization_id_key" ON "notification_policies"("organization_id");

-- AddForeignKey
ALTER TABLE "notification_policies" ADD CONSTRAINT "notification_policies_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RLS, same shape as webhook_configs (direct organization_id).
ALTER TABLE "notification_policies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notification_policies" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "notification_policies"
  USING ("organization_id" = current_setting('app.current_org_id', true));
