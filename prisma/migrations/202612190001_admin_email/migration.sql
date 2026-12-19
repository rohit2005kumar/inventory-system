ALTER TABLE "Owner" ADD COLUMN "email" TEXT;
CREATE UNIQUE INDEX "Owner_email_key" ON "Owner"("email");
