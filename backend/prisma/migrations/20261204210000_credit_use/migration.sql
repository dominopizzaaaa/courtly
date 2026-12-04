-- CreateEnum
CREATE TYPE "CreditUse" AS ENUM ('TABLE', 'CLASS', 'COACHING');

-- AlterTable
ALTER TABLE "CreditLot" ADD COLUMN     "usableFor" "CreditUse"[] DEFAULT ARRAY[]::"CreditUse"[];

-- AlterTable
ALTER TABLE "Package" ADD COLUMN     "usableFor" "CreditUse"[] DEFAULT ARRAY[]::"CreditUse"[];

