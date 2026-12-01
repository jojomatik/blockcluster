import { io, port, startBackend, stopBackend, version } from "../backend";

export default defineNitroPlugin(async (nitroApp) => {
  let attached = false;
  nitroApp.hooks.hook("request", (event) => {
    const server = event.node.req.socket.server;
    if (attached || !server) return;
    io.attach(server);
    attached = true;
  });

  await startBackend();
  console.log(`Backend (revision ${version}) running on port ${port}.`);

  nitroApp.hooks.hook("close", async () => {
    await stopBackend();
  });
});
