-- CreateEnum
CREATE TYPE "HandoffStatus" AS ENUM ('PENDING', 'QUEUED', 'ASSIGNED', 'ACTIVE', 'RESOLVED', 'ABANDONED', 'TRANSFERRED');

-- CreateEnum
CREATE TYPE "LiveChatAgentStatus" AS ENUM ('ONLINE', 'AWAY', 'BUSY', 'OFFLINE');

-- AlterEnum
ALTER TYPE "ChatbotIntent" ADD VALUE 'HUMAN_HANDOFF';

-- AlterTable: Add handoff fields to chatbot_conversations
ALTER TABLE "chatbot_conversations" ADD COLUMN "handoffStatus" "HandoffStatus";
ALTER TABLE "chatbot_conversations" ADD COLUMN "currentAgentId" TEXT;

-- CreateIndex
CREATE INDEX "chatbot_conversations_handoffStatus_idx" ON "chatbot_conversations"("handoffStatus");

-- AddForeignKey
ALTER TABLE "chatbot_conversations" ADD CONSTRAINT "chatbot_conversations_currentAgentId_fkey" FOREIGN KEY ("currentAgentId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "chatbot_handoffs" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "status" "HandoffStatus" NOT NULL DEFAULT 'PENDING',
    "priority" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT,
    "triggerType" TEXT,
    "triggerIntent" "ChatbotIntent",
    "botConfidence" DECIMAL(5,2),
    "assignedAgentId" TEXT,
    "queuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "assignedAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "resolutionNotes" TEXT,
    "transferredFromHandoffId" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "chatbot_handoffs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "chatbot_handoffs_conversationId_idx" ON "chatbot_handoffs"("conversationId");

-- CreateIndex
CREATE INDEX "chatbot_handoffs_status_idx" ON "chatbot_handoffs"("status");

-- CreateIndex
CREATE INDEX "chatbot_handoffs_assignedAgentId_idx" ON "chatbot_handoffs"("assignedAgentId");

-- CreateIndex
CREATE INDEX "chatbot_handoffs_queuedAt_idx" ON "chatbot_handoffs"("queuedAt");

-- AddForeignKey
ALTER TABLE "chatbot_handoffs" ADD CONSTRAINT "chatbot_handoffs_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "chatbot_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chatbot_handoffs" ADD CONSTRAINT "chatbot_handoffs_assignedAgentId_fkey" FOREIGN KEY ("assignedAgentId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "live_chat_agents" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "status" "LiveChatAgentStatus" NOT NULL DEFAULT 'OFFLINE',
    "maxConcurrentChats" INTEGER NOT NULL DEFAULT 5,
    "activeChats" INTEGER NOT NULL DEFAULT 0,
    "departments" TEXT[],
    "skills" TEXT[],
    "lastActiveAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "live_chat_agents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "live_chat_agents_employeeId_key" ON "live_chat_agents"("employeeId");

-- CreateIndex
CREATE INDEX "live_chat_agents_companyId_status_idx" ON "live_chat_agents"("companyId", "status");

-- CreateIndex
CREATE INDEX "live_chat_agents_status_idx" ON "live_chat_agents"("status");

-- AddForeignKey
ALTER TABLE "live_chat_agents" ADD CONSTRAINT "live_chat_agents_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_chat_agents" ADD CONSTRAINT "live_chat_agents_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
