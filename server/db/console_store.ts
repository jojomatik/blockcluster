import { eq, sql } from "drizzle-orm";
import Message, { type MessageType } from "#shared/components/message";
import { requireDatabase } from "./config_store";
import { consoleMessages } from "./schema";

const historyLimit = 10_000;
const batchSize = 1_000;
type PendingMessage = { serverName: string; message: Message };
const pending: PendingMessage[] = [];
let scheduled: ReturnType<typeof setImmediate> | undefined;
let flushing: Promise<void> | undefined;

export function queueConsoleMessages(
  serverName: string,
  messages: Message[],
): void {
  pending.push(...messages.map((message) => ({ serverName, message })));
  if (!scheduled) {
    scheduled = setImmediate(() => {
      scheduled = undefined;
      void flushConsoleMessages().catch((error) =>
        console.error("Could not persist console messages:", error),
      );
    });
  }
}

export function flushConsoleMessages(): Promise<void> {
  if (scheduled) {
    clearImmediate(scheduled);
    scheduled = undefined;
  }
  if (flushing) return flushing;
  flushing = (async () => {
    while (pending.length) {
      const batch = pending.splice(0, batchSize);
      try {
        await requireDatabase().transaction(async (tx) => {
          await tx.insert(consoleMessages).values(
            batch.map(({ serverName, message }) => ({
              serverName,
              uuid: message.uuid,
              timestamp: message.timestamp,
              type: message.type,
              text: message.text.replaceAll("\0", "\uFFFD"),
            })),
          );
          for (const serverName of new Set(
            batch.map((entry) => entry.serverName),
          )) {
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
      } catch (error) {
        pending.unshift(...batch);
        throw error;
      }
    }
  })().finally(() => {
    flushing = undefined;
  });
  return flushing;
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
