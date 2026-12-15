import { eq, sql } from "drizzle-orm";
import Message, { type MessageType } from "#shared/components/message";
import { requireDatabase } from "./config_store";
import { consoleMessages, serverConfigs } from "./schema";

const historyLimit = 10_000;
const batchSize = 1_000;
type PendingMessage = { serverName: string; message: Message };
const pending: PendingMessage[] = [];
let scheduled: ReturnType<typeof setTimeout> | undefined;
let flushing: Promise<void> | undefined;
let retryDelay = 1_000;

function scheduleFlush(delay: number): void {
  if (scheduled) return;
  scheduled = setTimeout(() => {
    scheduled = undefined;
    void flushConsoleMessages().catch((error) =>
      console.error("Could not persist console messages:", error),
    );
  }, delay);
  scheduled.unref();
}

export function queueConsoleMessages(
  serverName: string,
  messages: Message[],
): void {
  pending.push(...messages.map((message) => ({ serverName, message })));
  scheduleFlush(100);
}

export async function flushConsoleMessages(): Promise<void> {
  if (scheduled) {
    clearTimeout(scheduled);
    scheduled = undefined;
  }
  while (pending.length || flushing) {
    flushing ??= writePendingMessages().finally(() => {
      flushing = undefined;
    });
    await flushing;
  }
}

async function writePendingMessages(): Promise<void> {
  while (pending.length) {
    const batch = pending.splice(0, batchSize);
    try {
      await requireDatabase().transaction(async (tx) => {
        const names = [...new Set(batch.map((entry) => entry.serverName))];
        await tx
          .insert(serverConfigs)
          .values(names.map((serverName) => ({ serverName })))
          .onConflictDoNothing();
        await tx.insert(consoleMessages).values(
          batch.map(({ serverName, message }) => ({
            serverName,
            uuid: message.uuid,
            timestamp: message.timestamp,
            type: message.type,
            text: message.text.replaceAll("\0", "\uFFFD"),
          })),
        );
        for (const serverName of names) {
          await tx.execute(sql`
              DELETE FROM ${consoleMessages}
              WHERE ${consoleMessages.serverName} = ${serverName}
                AND ${consoleMessages.id} < (
                  SELECT ${consoleMessages.id} FROM ${consoleMessages}
                  WHERE ${consoleMessages.serverName} = ${serverName}
                  ORDER BY ${consoleMessages.id} DESC
                  OFFSET ${historyLimit - 1} LIMIT 1
                )
            `);
        }
      });
      retryDelay = 1_000;
    } catch (error) {
      pending.unshift(...batch);
      scheduleFlush(retryDelay);
      retryDelay = Math.min(retryDelay * 2, 30_000);
      throw error;
    }
  }
}

export async function deleteConsoleMessages(serverName: string): Promise<void> {
  await flushConsoleMessages();
  await requireDatabase()
    .delete(consoleMessages)
    .where(eq(consoleMessages.serverName, serverName));
}

export async function getConsoleMessages(
  serverName: string,
): Promise<Message[]> {
  await flushConsoleMessages();
  const rows = await requireDatabase()
    .select()
    .from(consoleMessages)
    .where(eq(consoleMessages.serverName, serverName))
    .orderBy(consoleMessages.id);
  return rows.map((row) => {
    const message = new Message(
      row.type as MessageType,
      row.text,
      row.timestamp,
    );
    message.uuid = row.uuid;
    return message;
  });
}
