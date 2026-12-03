import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import Message, { MessageType } from "#shared/components/message";
import {
  closeConfigStore,
  initializeConfigStore,
  requireClient,
} from "#server/db/config_store";
import {
  flushConsoleMessages,
  getConsoleMessages,
  queueConsoleMessages,
} from "#server/db/console_store";

const paths: string[] = [];

afterEach(async () => {
  await flushConsoleMessages();
  await closeConfigStore();
  for (const dir of paths.splice(0))
    fs.rmSync(dir, { recursive: true, force: true });
});

describe("console history", () => {
  it("persists the latest 10,000 lines per server in arrival order across restarts", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blockcluster-console-"));
    paths.push(dir);
    await initializeConfigStore(dir);
    const lines = Array.from(
      { length: 10_005 },
      (_, i) =>
        new Message(
          i === 10_004 ? MessageType.Error : MessageType.Default,
          `line ${i}`,
          10_005 - i,
        ),
    );
    const other = new Message(MessageType.Blockcluster, "other\0server", 1);
    queueConsoleMessages("first", lines);
    queueConsoleMessages("second", [other]);
    await flushConsoleMessages();
    await closeConfigStore();
    await initializeConfigStore(dir);

    const history = await getConsoleMessages("first");
    expect(history).toHaveLength(10_000);
    expect(history[0]?.text).toBe("line 5");
    expect(history.at(-1)).toMatchObject({
      uuid: lines.at(-1)?.uuid,
      timestamp: 1,
      type: MessageType.Error,
      text: "line 10004",
    });
    expect(await getConsoleMessages("second")).toMatchObject([
      { uuid: other.uuid, text: "other\uFFFDserver" },
    ]);
    expect(await getConsoleMessages("missing")).toEqual([]);
  }, 30000);

  it("does not grant the database viewer role access to console history", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blockcluster-console-"));
    paths.push(dir);
    await initializeConfigStore(dir);
    queueConsoleMessages("private", [
      new Message(MessageType.Default, "secret output"),
    ]);
    await flushConsoleMessages();
    await expect(
      requireClient().transaction(async (tx) => {
        await tx.query("SET LOCAL ROLE blockcluster_app");
        await tx.query("SELECT * FROM console_messages");
      }),
    ).rejects.toThrow();
  }, 15000);
});
