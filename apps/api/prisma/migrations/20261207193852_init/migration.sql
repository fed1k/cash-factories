-- CreateEnum
CREATE TYPE "Stage" AS ENUM ('KIOSK', 'STORE', 'CHAIN');

-- CreateEnum
CREATE TYPE "GameStatus" AS ENUM ('ACTIVE', 'BANKRUPT');

-- CreateEnum
CREATE TYPE "LedgerType" AS ENUM ('PURCHASE', 'SALE', 'RENT', 'SALARY', 'WRITEOFF', 'UPGRADE', 'LOCATION_OPEN');

-- CreateEnum
CREATE TYPE "ParamKey" AS ENUM ('TREND', 'WEEKDAY_0', 'WEEKDAY_1', 'WEEKDAY_2', 'WEEKDAY_3', 'WEEKDAY_4', 'WEEKDAY_5', 'WEEKDAY_6', 'SAFETY', 'MARKUP');

-- CreateEnum
CREATE TYPE "EventSource" AS ENUM ('SALES', 'USER', 'RESET', 'TRANSFER');

-- CreateTable
CREATE TABLE "games" (
    "id" TEXT NOT NULL,
    "seed" INTEGER NOT NULL,
    "stage" "Stage" NOT NULL DEFAULT 'KIOSK',
    "status" "GameStatus" NOT NULL DEFAULT 'ACTIVE',
    "day" INTEGER NOT NULL DEFAULT 1,
    "cash" INTEGER NOT NULL,
    "autoReorder" BOOLEAN NOT NULL DEFAULT false,
    "autoPricing" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "games_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "unitCost" INTEGER NOT NULL,
    "refPrice" INTEGER NOT NULL,
    "baseDemand" DOUBLE PRECISION NOT NULL,
    "shelfLifeDays" INTEGER NOT NULL,
    "elasticity" DOUBLE PRECISION NOT NULL,
    "unlockStage" "Stage" NOT NULL,
    "sortOrder" INTEGER NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "locations" (
    "id" TEXT NOT NULL,
    "gameId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "footfall" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "rentPerDay" INTEGER NOT NULL,
    "salaryPerDay" INTEGER NOT NULL,
    "openedOnDay" INTEGER NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listings" (
    "locationId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "price" INTEGER NOT NULL,

    CONSTRAINT "listings_pkey" PRIMARY KEY ("locationId","productId")
);

-- CreateTable
CREATE TABLE "stock_batches" (
    "id" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "unitCost" INTEGER NOT NULL,
    "receivedDay" INTEGER NOT NULL,
    "expiresOnDay" INTEGER NOT NULL,

    CONSTRAINT "stock_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_records" (
    "id" TEXT NOT NULL,
    "gameId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "day" INTEGER NOT NULL,
    "price" INTEGER NOT NULL,
    "forecast" DOUBLE PRECISION NOT NULL,
    "forecastBreakdown" JSONB NOT NULL,
    "available" INTEGER NOT NULL,
    "sold" INTEGER NOT NULL,
    "trueDemand" INTEGER NOT NULL,
    "stockout" BOOLEAN NOT NULL,
    "expired" INTEGER NOT NULL,
    "revenue" INTEGER NOT NULL,
    "cogs" INTEGER NOT NULL,

    CONSTRAINT "sales_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entries" (
    "id" TEXT NOT NULL,
    "gameId" TEXT NOT NULL,
    "locationId" TEXT,
    "day" INTEGER NOT NULL,
    "type" "LedgerType" NOT NULL,
    "amount" INTEGER NOT NULL,
    "costValue" INTEGER,
    "productId" TEXT,
    "qty" INTEGER,
    "memo" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adaptation_params" (
    "id" TEXT NOT NULL,
    "gameId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "key" "ParamKey" NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "initialValue" DOUBLE PRECISION NOT NULL,
    "min" DOUBLE PRECISION NOT NULL,
    "max" DOUBLE PRECISION NOT NULL,
    "updatedDay" INTEGER,

    CONSTRAINT "adaptation_params_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adaptation_events" (
    "id" TEXT NOT NULL,
    "gameId" TEXT NOT NULL,
    "day" INTEGER NOT NULL,
    "locationId" TEXT,
    "productId" TEXT,
    "key" TEXT NOT NULL,
    "oldValue" DOUBLE PRECISION,
    "newValue" DOUBLE PRECISION,
    "source" "EventSource" NOT NULL,
    "rule" TEXT NOT NULL,
    "evidence" JSONB NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "adaptation_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adaptation_config" (
    "gameId" TEXT NOT NULL,
    "lrTrend" DOUBLE PRECISION NOT NULL DEFAULT 0.10,
    "lrWeekday" DOUBLE PRECISION NOT NULL DEFAULT 0.25,
    "deadBand" DOUBLE PRECISION NOT NULL DEFAULT 0.05,
    "errorClamp" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "stockoutUplift" DOUBLE PRECISION NOT NULL DEFAULT 1.15,
    "safetyStep" DOUBLE PRECISION NOT NULL DEFAULT 0.05,
    "markupStep" DOUBLE PRECISION NOT NULL DEFAULT 0.05,

    CONSTRAINT "adaptation_config_pkey" PRIMARY KEY ("gameId")
);

-- CreateIndex
CREATE INDEX "stock_batches_locationId_productId_idx" ON "stock_batches"("locationId", "productId");

-- CreateIndex
CREATE INDEX "sales_records_gameId_day_idx" ON "sales_records"("gameId", "day");

-- CreateIndex
CREATE UNIQUE INDEX "sales_records_locationId_productId_day_key" ON "sales_records"("locationId", "productId", "day");

-- CreateIndex
CREATE INDEX "ledger_entries_gameId_day_idx" ON "ledger_entries"("gameId", "day");

-- CreateIndex
CREATE INDEX "adaptation_params_gameId_idx" ON "adaptation_params"("gameId");

-- CreateIndex
CREATE UNIQUE INDEX "adaptation_params_locationId_productId_key_key" ON "adaptation_params"("locationId", "productId", "key");

-- CreateIndex
CREATE INDEX "adaptation_events_gameId_day_idx" ON "adaptation_events"("gameId", "day");

-- AddForeignKey
ALTER TABLE "locations" ADD CONSTRAINT "locations_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "games"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listings" ADD CONSTRAINT "listings_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_batches" ADD CONSTRAINT "stock_batches_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_records" ADD CONSTRAINT "sales_records_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "games"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "games"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "adaptation_params" ADD CONSTRAINT "adaptation_params_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "games"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "adaptation_events" ADD CONSTRAINT "adaptation_events_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "games"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "adaptation_config" ADD CONSTRAINT "adaptation_config_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "games"("id") ON DELETE CASCADE ON UPDATE CASCADE;
