-- Promociones automáticas en la caja.
CREATE TYPE "PromotionType" AS ENUM ('BUY_X_PAY_Y', 'X_FOR_PRICE', 'PERCENT_OFF');

ALTER TABLE "sales_lines" ADD COLUMN "promotionId" TEXT,
ADD COLUMN "promoDiscount" DECIMAL(12,2);

CREATE TABLE "promotions" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "PromotionType" NOT NULL,
    "buyQty" INTEGER,
    "payQty" INTEGER,
    "bundlePrice" DECIMAL(12,2),
    "percent" DECIMAL(5,2),
    "categoryId" TEXT,
    "startsOn" TIMESTAMP(3) NOT NULL,
    "endsOn" TIMESTAMP(3) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT NOT NULL,
    CONSTRAINT "promotions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "promotion_items" (
    "promotionId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    CONSTRAINT "promotion_items_pkey" PRIMARY KEY ("promotionId","variantId")
);

CREATE TABLE "promotion_branches" (
    "promotionId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    CONSTRAINT "promotion_branches_pkey" PRIMARY KEY ("promotionId","branchId")
);

CREATE INDEX "promotions_isActive_endsOn_idx" ON "promotions"("isActive", "endsOn");
CREATE INDEX "promotion_items_variantId_idx" ON "promotion_items"("variantId");

ALTER TABLE "promotions" ADD CONSTRAINT "promotions_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "product_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "promotion_items" ADD CONSTRAINT "promotion_items_promotionId_fkey" FOREIGN KEY ("promotionId") REFERENCES "promotions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "promotion_items" ADD CONSTRAINT "promotion_items_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "promotion_branches" ADD CONSTRAINT "promotion_branches_promotionId_fkey" FOREIGN KEY ("promotionId") REFERENCES "promotions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "promotion_branches" ADD CONSTRAINT "promotion_branches_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
