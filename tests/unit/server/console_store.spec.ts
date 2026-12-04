import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import Message, { MessageType } from "#shared/components/message";
import {
  closeConfigStore,
  getServerConfig,
  initializeConfigStore,
  reconcileServerConfigs,
  requireClient,
  requireDatabase,
} from "#server/db/config_store";
import {
  flushConsoleMessages,
  deleteConsoleMessages,
  getConsoleMessages,
  queueConsoleMessages,
} from "#server/db/console_store";
import { runMigrations } from "#server/db/migrations";

const paths: string[] = [];

afterEach(async () => {
  await flushConsoleMessages();
  await closeConfigStore();
  for (const dir of paths.splice(0))
    fs.rmSync(dir, { recursive: true, force: true });
});

describe("console history", () => {
  it.each([4, 5])(
    "adds history to a beta database with %i migrations without losing server settings",
    async (migrationCount) => {
      const dir = fs.mkdtempSync(
        path.join(os.tmpdir(), "blockcluster-console-"),
      );
      const oldMigrations = fs.mkdtempSync(
        path.join(os.tmpdir(), "blockcluster-migrations-"),
      );
      paths.push(dir, oldMigrations);
      const source = path.resolve(process.cwd(), "drizzle");
      const journal = JSON.parse(
        fs.readFileSync(path.join(source, "meta/_journal.json"), "utf8"),
      ) as { entries: Array<{ tag: string }> };
      const entries = journal.entries.slice(0, migrationCount);
      fs.mkdirSync(path.join(oldMigrations, "meta"));
      for (const { tag } of entries)
        fs.copyFileSync(
          path.join(source, `${tag}.sql`),
          path.join(oldMigrations, `${tag}.sql`),
        );
      fs.writeFileSync(
        path.join(oldMigrations, "meta/_journal.json"),
        JSON.stringify({ ...journal, entries }),
      );
      const client = new PGlite(path.join(dir, "blockcluster.db"));
      await runMigrations(client, oldMigrations);
      await client.query(
        `INSERT INTO "server" (server_name, autostart) VALUES ('existing', true)`,
      );
      const originalId =
        migrationCount === 5
          ? (
              await client.query<{ id: string }>(
                `SELECT id FROM "server" WHERE server_name = 'existing'`,
              )
            ).rows[0]?.id
          : undefined;
      await client.close();

      await initializeConfigStore(dir);
      expect((await getServerConfig("existing")).autostart).toBe(true);
      queueConsoleMessages("existing", [
        new Message(MessageType.Default, "line"),
      ]);
      await flushConsoleMessages();
      expect((await getConsoleMessages("existing"))[0]?.text).toBe("line");
      const updated = await requireClient().query<{ id: string }>(
        `SELECT id FROM "server" WHERE server_name = 'existing'`,
      );
      expect(updated.rows[0]?.id).toBeTruthy();
      if (originalId) expect(updated.rows[0]?.id).toBe(originalId);
    },
    15000,
  );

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

  it("drains messages queued during an overlapping flush", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blockcluster-console-"));
    paths.push(dir);
    await initializeConfigStore(dir);
    queueConsoleMessages("server", [new Message(MessageType.Default, "first")]);
    const first = flushConsoleMessages();
    queueConsoleMessages("server", [
      new Message(MessageType.Default, "second"),
    ]);
    await Promise.all([first, flushConsoleMessages()]);
    expect(
      (await getConsoleMessages("server")).map((message) => message.text),
    ).toEqual(["first", "second"]);
  }, 15000);

  it("retries a failed batch even without further output", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blockcluster-console-"));
    paths.push(dir);
    await initializeConfigStore(dir);
    const transaction = vi.spyOn(requireDatabase(), "transaction");
    transaction.mockRejectedValueOnce(new Error("temporary failure"));
    queueConsoleMessages("server", [new Message(MessageType.Default, "retry")]);
    await expect(flushConsoleMessages()).rejects.toThrow("temporary failure");
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(transaction).toHaveBeenCalledTimes(2);
    transaction.mockRestore();
    expect((await getConsoleMessages("server"))[0]?.text).toBe("retry");
  }, 15000);

  it("removes history when an orphan expires or a server is recreated", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blockcluster-console-"));
    paths.push(dir);
    await initializeConfigStore(dir);
    queueConsoleMessages("orphan", [new Message(MessageType.Default, "old")]);
    queueConsoleMessages("recreated", [
      new Message(MessageType.Default, "old"),
    ]);
    await flushConsoleMessages();
    await deleteConsoleMessages("recreated");
    await reconcileServerConfigs([], new Date("2026-11-01T00:00:00Z"));
    await reconcileServerConfigs([], new Date("2026-11-08T00:00:00Z"));
    expect(await getConsoleMessages("orphan")).toEqual([]);
    expect(await getConsoleMessages("recreated")).toEqual([]);
  }, 15000);
});
