/*
blockcluster - An in-browser manager for your minecraft servers.
Copyright (C) 2021 jojomatik

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published
by the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.
*/

import type { Client, Server as MCPServer } from "minecraft-protocol";
import mc, { createServer } from "minecraft-protocol";

import type { PauseOnIdleType } from "#shared/components/server";
import CommonServer, { ServerStatus } from "#shared/components/server";

import { basePath, io } from "../backend";

import type { ChildProcessWithoutNullStreams } from "child_process";
import { execSync, spawn } from "child_process";
import fs from "fs";
import Message, { MessageType } from "#shared/components/message";
import ServerConfig from "./server_config";
import pidusage from "pidusage";
import commandExists from "../utils/command_exists";
import ResourceUsage from "#shared/components/resource_usage";
import Player from "#shared/components/player";
import { getFaceAsBase64 } from "pixelheads";
import { getJavaRuntimes } from "./java_runtime";
import type { PaperJarInfo, PaperUpdates } from "./paper";
import {
  getPaperUpdates,
  installPaperJar,
  listOldJars,
  restoreOldJar,
} from "./paper";
import { getServerConfig, upsertServerConfig } from "../db/config_store";
import { serverRoom } from "../utils/socket_auth";
import { queueConsoleMessages } from "../db/console_store";

/**
 * The server side implementation of {@link CommonServer} with additional methods that won't run on the client side.
 */
export default class Server extends CommonServer {
  /**
   * The process of the minecraft server.
   * @private
   */
  private proc: ChildProcessWithoutNullStreams | null = null;

  private updateInProgress = false;

  private eulaAcceptance?: Promise<void>;

  /**
   * An array of the latest messages from the server.
   * @private
   */
  private messages: Message[] = [];

  /**
   * The config of this {@link Server}.
   * @private
   */
  private config: ServerConfig = new ServerConfig();

  /**
   * An object to resolve or reject a promise if a safe start is performed.
   * @private
   */
  private safeStartPromise?: {
    resolve: (value: ServerStatus) => void;
    reject: (reason?: string) => void;
  };

  /**
   * A timeout used while starting the server to check the status every second.
   * @private
   */
  private timeout: NodeJS.Timeout | null = null;

  /**
   * A timeout used to stop the server after a certain amount of inactivity.
   * @private
   */
  private idleTimeout?: NodeJS.Timeout;

  /**
   * A mock server used for listening for connecting clients to start the server.
   * @private
   */
  private wakeUpListener?: MCPServer;

  /**
   * Updates {@link #status} as well as the selected jar file.
   */
  async update(): Promise<void> {
    await this.updateStatus();
    this.jar = this.getJarFile();
    this.config = await this.readConfig();
    this.javaPath = this.getJavaPath();
    this.flags = await this.getFlags();
    this.autostart = this.config.autostart;
    this.pauseOnIdle = this.config.pauseOnIdle;
  }

  /**
   * Updates {@link #status} with the current status.
   */
  async updateStatus(): Promise<void> {
    try {
      const serverInfo = await this.getServerInfo();
      if (this.proc !== null) {
        if ("players" in serverInfo) {
          // `serverInfo` is instance of `mc.NewPingResult`
          this.favicon = serverInfo.favicon ?? "";
          this.players = {
            max: serverInfo.players.max,
            online: serverInfo.players.online,
            sample:
              serverInfo.players.sample !== undefined
                ? await Promise.all(
                    serverInfo.players.sample.map(async (player) => {
                      return new Player(
                        player.id,
                        player.name,
                        await getFaceAsBase64(player.id),
                      );
                    }),
                  )
                : [],
          };
        }

        if (this.status !== ServerStatus.Stopping) {
          this.status = ServerStatus.Started;
          if (this.safeStartPromise) {
            this.safeStartPromise.resolve(this.status);
            this.safeStartPromise = undefined;
          }
        }
      }
    } catch {
      if (
        this.status !== ServerStatus.Starting &&
        this.status !== ServerStatus.Queued &&
        this.status !== ServerStatus.Paused &&
        this.proc === null
      )
        this.status = ServerStatus.Stopped;
      if (this.proc && this.proc.exitCode !== null) {
        this.status = ServerStatus.Stopped;
        if (this.safeStartPromise) {
          this.safeStartPromise.reject(
            "Server stopped with exit code " + this.proc.exitCode + ".",
          );
          this.safeStartPromise = undefined;
        }
        this.proc = null;
      }
    }
  }

  /**
   * Retrieves the current server info and returns it.
   *
   * @return a promise of the status response.
   */
  async getServerInfo(): Promise<mc.OldPingResult | mc.NewPingResult> {
    return await mc
      .ping({ port: this.port })
      .then((response) => {
        return response;
      })
      .catch((error) => {
        throw error;
      });
  }

  getRecentMessages(): Message[] {
    return this.messages.slice();
  }

  async executeCommand(command: string): Promise<void> {
    if (command === "stop" || command === "restart") {
      this.status = ServerStatus.Stopping;
    }
    this.writeConsoleCommand(command);
    await this.update();
    this.sendServerData();
  }

  async updateConfig(data: Partial<ServerConfig>): Promise<void> {
    if (data.flags !== undefined) this.flags = data.flags;
    if (data.autostart !== undefined) this.autostart = data.autostart;
    if (data.pauseOnIdle !== undefined) this.pauseOnIdle = data.pauseOnIdle;
    if (data.javaPath !== undefined) this.javaPath = data.javaPath;

    await this.writeConfig();
    await this.update();
    this.sendServerData();
  }

  /**
   * Sends one or multiple console message(s) to the frontend and adds it to the list of messages.
   *
   * If the list of messages is `>= 50` the first element is removed.
   *
   * @param message the message(s) to send.
   * @param cache if the message should be cached.
   * @private
   */
  private async sendConsoleMessage(message: Message | Message[], cache = true) {
    if (cache) {
      if (Array.isArray(message)) this.messages = this.messages.concat(message);
      else this.messages.push(message as Message);
      if (this.messages.length > 50)
        this.messages = this.messages.slice(this.messages.length - 50);
      queueConsoleMessages(
        this.name,
        Array.isArray(message) ? message : [message],
      );
    }
    io.to(serverRoom(this.name)).emit(
      "server_" + encodeURIComponent(this.name),
      {
        message: message,
      },
    );
  }

  /**
   * Returns the available PaperMC updates for the current jar.
   */
  async getUpdates(): Promise<PaperUpdates> {
    return getPaperUpdates(this.getJarFile());
  }

  /**
   * Returns the jars in the `oldjars` directory.
   */
  getOldJars(): string[] {
    return listOldJars(this.getPath());
  }

  /**
   * Replaces the current PaperMC jar with a newer build or patch.
   * The previous jar is moved to `oldjars`.
   *
   * @param type `build` for the newest build of the current version, `patch` for the newest patch of the current minor version, or an explicit version and build.
   */
  async installUpdate(
    type: "build" | "patch" | PaperJarInfo | { file: string },
  ): Promise<void> {
    if (this.updateInProgress)
      throw new Error("A jar update is already in progress.");
    if (
      this.status !== ServerStatus.Stopped &&
      this.status !== ServerStatus.Paused
    )
      throw new Error("The server must be stopped or sleeping to update it.");
    this.updateInProgress = true;
    try {
      if (typeof type === "object" && "file" in type) {
        restoreOldJar(this.getPath(), type.file);
      } else {
        const target =
          typeof type === "string" ? (await this.getUpdates())[type] : type;
        if (!target) throw new Error("No update available.");
        await installPaperJar(this.getPath(), target);
      }
      await this.update();
      this.sendServerData();
    } finally {
      this.updateInProgress = false;
    }
  }

  /**
   * Returns the first jar file in the server directory.
   * @private
   */
  private getJarFile(): string | null {
    const files = fs.readdirSync(this.getPath());
    return files.find((file) => file.endsWith(".jar")) ?? null;
  }

  /**
   * Returns the first jar file in the server directory.
   * @private
   */
  private getJavaPath(): string | null {
    return this.config.javaPath;
  }

  /**
   * Returns the flags found in the `flags.txt` file in the server directory.
   * @private
   */
  private async getFlags(): Promise<string[]> {
    try {
      if (this.config.flags.length === 0) {
        this.config.flags = String(
          fs.readFileSync(this.getPath() + "/flags.txt"),
        ).split(" ");
        fs.unlinkSync(this.getPath() + "/flags.txt");
        await this.writeConfig();
      }
      return this.config.flags;
    } catch {
      return [];
    }
  }

  /**
   * Reads the config from the `blockcluster.cfg` file in the server directory.
   * @private
   */
  private async readConfig(): Promise<ServerConfig> {
    const config = await getServerConfig(this.name);
    const persisted = new ServerConfig(
      config.flags,
      config.autostart,
      config.pauseOnIdle,
      config.javaPath ?? undefined,
    );
    persisted.creationPort = config.creationPort ?? undefined;
    return persisted;
  }

  /**
   * Writes the config to the `blockcluster.cfg` file in the server directory.
   * @private
   */
  private async writeConfig(): Promise<void> {
    await upsertServerConfig(this.name, {
      creationPort: this.config.creationPort ?? null,
      flags: this.config.flags,
      autostart: this.config.autostart,
      pauseOnIdle: this.config.pauseOnIdle,
      javaPath: this.config.javaPath,
    });
  }

  /**
   * Sends this {@link Server} to the client.
   *
   * Only fields in the common superclass are transported.
   */
  sendServerData() {
    io.to(serverRoom(this.name)).emit(
      "server_" + encodeURIComponent(this.name),
      {
        serverInfo: this.strip(),
      },
    );
    if (this.status === ServerStatus.Starting && this.timeout === null) {
      this.timeout = setInterval(async () => {
        await this.updateStatus();
        if (this.status !== ServerStatus.Starting) this.sendServerData();
      }, 1000);
    } else if (this.timeout !== null) {
      clearInterval(this.timeout);
      this.timeout = null;
    }
  }

  /**
   * Starts the {@link Server}.
   *
   * @param safe only resolve promise as soon as the server reaches {@link ServerStatus#Started}.
   */
  public async start(safe = false) {
    if (this.updateInProgress)
      throw new Error(
        "The server cannot start while its jar is being updated.",
      );
    if (this.status === ServerStatus.Paused) {
      this.wakeUpListener?.close();
    }

    this.status = ServerStatus.Starting;
    const permissionPrefix = commandExists("umask") ? "umask 0000 && " : "";

    const javaPath = this.javaPath;
    const javaExists =
      javaPath !== null &&
      getJavaRuntimes().some((runtime) => runtime.path === javaPath);

    if (!javaExists) {
      this.status = ServerStatus.Stopped;
      const error = new Error(
        "Java runtime " + this.javaPath + " does not exist.",
      );
      await this.sendConsoleMessage(
        new Message(
          MessageType.Error,
          "Could not start server: " + error.message,
        ),
      );
      throw error;
    }

    const jarFile = this.getJarFile();
    if (!jarFile) {
      this.status = ServerStatus.Stopped;
      throw new Error("No .jar file found in the server directory.");
    }

    this.proc = spawn(
      permissionPrefix + '"' + javaPath + '/bin/java"',
      this.flags.concat([
        "-jar",
        jarFile,
        "nogui",
        "--port",
        String(this.port),
      ]),
      {
        cwd: this.getPath(),
        shell: true,
      },
    );
    if (this.pauseOnIdle.enable) this.startPauseTimeout();
    let stdoutBuffer = "";
    const sendStdoutLine = async (messageText: string) => {
      if (messageText !== "") {
        const message = new Message(MessageType.Default, messageText);
        // Send message to the frontend.
        await this.sendConsoleMessage(message);
        // Handle message in backend.
        await this.handleConsoleMessage(message);
      }
    };
    this.proc.stdout.setEncoding("utf8");
    this.proc.stdout.on("data", (data: string) => {
      const messages = (stdoutBuffer + data).split("\n");
      stdoutBuffer = messages.pop() ?? "";
      messages.forEach(sendStdoutLine);
    });
    this.proc.stdout.on("end", () => {
      void sendStdoutLine(stdoutBuffer);
      stdoutBuffer = "";
    });

    let stderrBuffer = "";
    const sendStderrLine = (text: string) => {
      if (text !== "")
        void this.sendConsoleMessage(new Message(MessageType.Error, text));
    };
    this.proc.stderr.setEncoding("utf8");
    this.proc.stderr.on("data", (data: string) => {
      const messages = (stderrBuffer + data).split("\n");
      stderrBuffer = messages.pop() ?? "";
      messages.forEach(sendStderrLine);
    });
    this.proc.stderr.on("end", () => {
      sendStderrLine(stderrBuffer);
      stderrBuffer = "";
    });

    if (safe)
      return new Promise((resolve, reject) => {
        this.safeStartPromise = { resolve: resolve, reject: reject };
      });
  }

  /**
   * Records acceptance of the Minecraft EULA and starts the server.
   */
  public acceptEula(): Promise<void> {
    if (!this.eulaAcceptance) {
      this.eulaAcceptance = this.acceptEulaAndStart().finally(() => {
        this.eulaAcceptance = undefined;
      });
    }
    return this.eulaAcceptance;
  }

  private async acceptEulaAndStart(): Promise<void> {
    if (this.status === ServerStatus.Started) {
      throw new Error("The server is already started.");
    }

    fs.writeFileSync(
      this.getPath() + "/eula.txt",
      "#By changing the setting below to TRUE you are indicating your agreement to our EULA (https://aka.ms/MinecraftEULA).\neula=true\n",
      { mode: 0o666 },
    );

    const previousProcess = this.proc;
    if (previousProcess) {
      if (
        previousProcess.exitCode === null &&
        previousProcess.signalCode === null
      ) {
        await new Promise<void>((resolve) => {
          previousProcess.once("exit", () => resolve());
        });
      }
      if (this.proc === previousProcess) this.proc = null;
    }

    this.status = ServerStatus.Stopped;
    await this.start();
    this.sendServerData();
  }

  /**
   * Stops the {@link Server}.
   */
  public async stop(): Promise<void> {
    this.stopPauseTimeout();
    if (this.status === ServerStatus.Paused) {
      this.wakeUpListener?.close();
      this.status = ServerStatus.Stopped;
      await this.update();
      this.sendServerData();
      await this.sendConsoleMessage(
        new Message(
          MessageType.Blockcluster,
          "Server has stopped listening for connections.",
        ),
      );
      return;
    }
    this.status = ServerStatus.Stopping;
    await this.update();
    this.sendServerData();
    if (!this.proc) {
      this.status = ServerStatus.Stopped;
      return;
    }
    const proc = this.proc;
    return new Promise<void>((resolve) => {
      proc.addListener("close", async () => {
        this.proc = null;
        await this.update();
        this.sendServerData();
        resolve();
      });
      this.writeConsoleCommand("stop");
    });
  }

  /**
   * Restarts the {@link Server}.
   */
  public async restart() {
    await this.stop();
    try {
      await this.start();
    } catch (e) {
      console.log("Could not restart server:", e);
    }
  }

  /**
   * Pauses this {@link Server} and waits for a connection by a client.
   */
  public async pause() {
    await this.stop();

    await this.waitForConnection();
  }

  /**
   * Waits for a connection by a client and starts the server, if a client connects.
   */
  public async waitForConnection() {
    this.status = ServerStatus.Paused;
    this.sendServerData();
    this.wakeUpListener = createServer({
      port: this.port,
      "online-mode": this.properties.onlineMode,
      motd:
        "§7[§3blockcluster§7] ⏸ PAUSED ⏸ §7[§3Join to start§7]\n§r" +
        this.properties.motd.replaceAll("\\u00A7", "§"),
      maxPlayers: this.properties.maxPlayers,
      favicon: this.favicon,
      version: false,
    });

    this.wakeUpListener.on("listening", async () => {
      await this.sendConsoleMessage(
        new Message(
          MessageType.Blockcluster,
          "Server is paused and waiting to be woken up.",
        ),
      );
    });

    this.wakeUpListener.on("error", (error: Error) => {
      console.warn("Wake-up listener ignored invalid packet:", error.message);
    });

    this.wakeUpListener.on("login", async (client: Client) => {
      await this.sendConsoleMessage(
        new Message(
          MessageType.Blockcluster,
          "Player " + client.username + " tried to login. Server is waking up.",
        ),
      );
      client.end(
        "§7[§3blockcluster§7]§r\nThe server is now waking up.\nPlease try again in a few seconds.",
      );
      this.wakeUpListener?.close();
      try {
        await this.start();
      } catch (e) {
        console.log("Could not start server:", e);
      }
    });
  }

  /**
   * Handles a console {@link Message}, by calling all relevant methods based on the contents of the {@link Message}.
   * @param message the {@link Message} that should be handled.
   * @private
   */
  private async handleConsoleMessage(message: Message): Promise<void> {
    // Retrieve player count and sample for join- and leave-messages.
    const isJoinMessage =
      /: [^ ]+\[\/\d{1,3}.\d{1,3}.\d{1,3}.\d{1,3}:.\d{1,5}] logged in with entity id \d+ at \((?:\[.+])?-?\d+.\d+, -?\d+.\d+, -?\d+.\d+\)/.test(
        message.text,
      );
    const isLeaveMessage = /: [^ ]+ lost connection: .+/.test(message.text);
    if (isJoinMessage || isLeaveMessage) {
      // Wait 500ms before updating, as the player count is not refreshed immediately.
      setTimeout(() => {
        this.updateStatus().then(() => {
          this.sendServerData();

          if (
            this.pauseOnIdle.enable &&
            isLeaveMessage &&
            this.players.online === 0
          ) {
            this.startPauseTimeout();
          }

          if (isJoinMessage && this.idleTimeout) {
            this.stopPauseTimeout();
            this.broadcastMessage(
              "The scheduled server stop has been cancelled, as there are players online again.",
            );
          }
        });
        // Wait another 4.5s before updating, as the player sample is not refreshed immediately.
        setTimeout(() => {
          this.updateStatus().then(() => this.sendServerData());
        }, 4500);
      }, 500);
    }
  }

  /**
   * Starts {@link #idleTimeout} and stops the server after the defined time if it is not interrupted.
   */
  startPauseTimeout() {
    const timeoutLength = this.pauseOnIdle.timeout;
    this.idleTimeout = setTimeout(async () => {
      if (this.pauseOnIdle.enable) {
        this.broadcastMessage(
          "This server will stop now, as no players are currently online.",
        );
        await this.pause();
      } else {
        this.broadcastMessage(
          "The scheduled server stop has been cancelled, as sleep-on-idle has been disabled.",
        );
        this.stopPauseTimeout();
      }
    }, timeoutLength * 1000);
    this.broadcastMessage(
      "This server will stop in " +
        timeoutLength +
        "s, as no players are currently online.",
    );
  }

  /**
   * Stops the pause timeout.
   */
  stopPauseTimeout() {
    clearInterval(this.idleTimeout);
    this.idleTimeout = undefined;
  }

  /**
   * Writes a command to `stdin` of the current process.
   * @param command the command to send.
   * @private
   */
  private writeConsoleCommand(command: string) {
    const proc = this.proc;
    if (!proc) {
      console.log(
        "Could not send command to server " +
          this.name +
          "! Process is " +
          proc +
          ".",
      );
      return;
    }

    try {
      proc.stdin.write(command + "\n");
    } catch (e) {
      console.log("Could not send command to server " + this.name + "!", e);
    }
  }

  /**
   * Broadcasts a message on the server and sends a copy to the frontend.
   * @param message the message to broadcast.
   * @private
   */
  private broadcastMessage(message: string) {
    this.sendConsoleMessage(
      new Message(MessageType.Blockcluster, message),
    ).then(() => {
      this.writeConsoleCommand(
        'tellraw @a "§7[§3blockcluster§7]§r ' + message + '"',
      );
    });
  }

  /**
   * Deletes the world defined in {@code server.properties} and stops and starts the server again if it was started.
   * @param gracefully whether the current {@link ServerStatus} should be checked and the server stopped in case it is currently running.
   * @param previousStatus the {@link ServerStatus} the server should return to after deleting the world.
   */
  public async deleteWorld(gracefully = true, previousStatus = this.status) {
    if (this.status === ServerStatus.Stopped || gracefully === false) {
      execSync("rm -r " + this.getPath() + "/" + this.world);
      execSync("rm -r " + this.getPath() + "/" + this.world + "_nether");
      execSync("rm -r " + this.getPath() + "/" + this.world + "_the_end");
      if (previousStatus === ServerStatus.Started)
        try {
          await this.start();
        } catch (e) {
          console.log("Could not restart server:", e);
        }
    } else {
      const currentStatus = this.status;
      if (currentStatus === ServerStatus.Started) await this.stop();
      await this.deleteWorld(false, currentStatus);
    }
  }

  /**
   * Returns the path of this {@link Server}.
   *
   * @private
   */
  private getPath(): string {
    return basePath + "/" + this.name;
  }

  /**
   * Returns the flags from the config.
   */
  override get flags(): string[] {
    return this.config.flags;
  }

  /**
   * Sets a new value for {@link #flags}.
   * @param value the new value.
   */
  override set flags(value: string[]) {
    super.flags = value;
    this.config.flags = value;
  }

  /**
   * Returns {@link #autostart}.
   */
  override get autostart(): boolean {
    return this.config.autostart;
  }

  /**
   * Sets a new value for {@link #autostart}.
   * @param value the new value.
   */
  override set autostart(value: boolean) {
    super.autostart = value;
    this.config.autostart = value;
  }

  /**
   * Returns {@link #_pauseOnIdle}.
   */
  override get pauseOnIdle(): PauseOnIdleType {
    return this.config.pauseOnIdle;
  }

  /**
   * Sets a new value for {@link #_pauseOnIdle}.
   * @param value the new value.
   */
  override set pauseOnIdle(value: PauseOnIdleType) {
    super.pauseOnIdle = value;
    this.config.pauseOnIdle = value;
  }

  /**
   * Returns {@link #_javaPath}.
   */
  override get javaPath(): string | null {
    return this.config.javaPath;
  }

  /**
   * Sets a new value for {@link #_javaPath}.
   * @param value the new value.
   */
  override set javaPath(value: string | null) {
    super.javaPath = value;
    this.config.javaPath = value;
  }

  /**
   * Measures the current resource usage and adds it to the list.
   * @param measuringTime if set this time is used as the time parameter of the data points.
   */
  async measureUsage(measuringTime?: number) {
    const proc = this.proc;
    if (proc?.pid != null) {
      try {
        const usage = await pidusage(proc.pid);
        this.resourceUsage.push(
          new ResourceUsage(measuringTime, usage.cpu, usage.memory),
        );
      } catch (e) {
        this.resourceUsage.push(new ResourceUsage(measuringTime, 0, 0));
        console.error(
          "Couldn't retrieve resource usage for pid " +
            proc.pid +
            " on server " +
            this.name +
            ".",
          e,
        );
      }
    } else {
      this.resourceUsage.push(new ResourceUsage(measuringTime, 0, 0));
    }
    if (this.resourceUsage.length > 60) this.resourceUsage.shift();
  }
}
