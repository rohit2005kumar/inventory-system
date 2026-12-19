import app from "./app.js";
import { db } from "./config/database.js";
import { workers } from "./jobs/tracking.job.js";
import { settlementWorker } from "./jobs/settlements.job.js";
import { host, lanHost, origins, port } from "./config/settings.js";
if (process.env.NODE_ENV === "test")
  throw new Error("Test mode is reserved for the test runner.");
function listen(address) {
  return new Promise((resolve, reject) => {
    app.listen(port, address, (error) => (error ? reject(error) : resolve()));
  });
}
try {
  await db.$connect();
  await db.callback.findFirst({ select: { done: true } });
  await listen(host);
  console.log("Ayudravya listening on " + host + ":" + port);
  if (lanHost) {
    try {
      await listen(lanHost);
      console.log("Wi-Fi/LAN listening on " + lanHost + ":" + port);
    } catch (error) {
      const url = new URL("http://" + lanHost + ":" + port).origin;
      const index = origins.indexOf(url);
      if (index !== -1) origins.splice(index, 1);
      console.warn(
        "LAN listener unavailable (" +
          error.code +
          "). Check LAN_HOST in .env. Local access remains available.",
      );
    }
  }
  for (const url of origins) console.log("Swagger: " + url + "/api-docs/");
  workers();
  settlementWorker();
} catch (error) {
  console.error(
    error.code === "EADDRINUSE"
      ? "Port " +
          port +
          " is already in use. Check the existing process or change PORT in .env."
      : error.code === "EADDRNOTAVAIL"
        ? "HOST " +
          host +
          " is not assigned to this machine. Check the network adapter and .env."
        : error.code === "P2021"
          ? "Neon tables missing. Run npm run db."
          : "Startup failed. Check Neon and hosting settings. " +
            (error.code || error.name),
  );
  await db.$disconnect();
  process.exitCode = 1;
}
