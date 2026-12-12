import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach } from "vitest";

/** Each suite owns a temporary replica set. Never use an existing MongoDB for tests. */
export function useMongoReplica() {
  let dir: string;
  let server: ChildProcess;
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "relay-mongo-"));
    const socket = createServer().listen(0, "127.0.0.1");
    await once(socket, "listening");
    const { port } = socket.address() as { port: number };
    await new Promise<void>((resolve, reject) => socket.close((err) => err ? reject(err) : resolve()));
    const host = `127.0.0.1:${port}`;
    server = spawn("mongod", [
      "--dbpath", dir, "--port", String(port), "--bind_ip", "127.0.0.1",
      "--replSet", "relaytest", "--logpath", join(dir, "mongo.log"),
    ], { stdio: "ignore" });
    await once(server, "spawn");
    const client = await mongoose.mongo.MongoClient.connect(`mongodb://${host}/?directConnection=true`, {
      serverSelectionTimeoutMS: 8_000,
    });
    try {
      const admin = client.db("admin");
      const status = await admin.command({ serverStatus: 1 });
      if (status.pid !== server.pid) throw new Error("refusing to use an unrelated MongoDB process");
      await admin.command({ replSetInitiate: { _id: "relaytest", members: [{ _id: 0, host }] } });
    } finally {
      await client.close();
    }
    await mongoose.connect(`mongodb://${host}/relay_test?replicaSet=relaytest`, { serverSelectionTimeoutMS: 20_000 });
    await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  }, 30_000);

  beforeEach(async () => {
    for (const collection of Object.values(mongoose.connection.collections)) await collection.deleteMany({});
  });

  afterAll(async () => {
    await mongoose.disconnect();
    if (server?.pid && server.exitCode === null && server.signalCode === null) {
      const done = once(server, "exit");
      server.kill("SIGTERM");
      await done;
    }
    if (dir) rmSync(dir, { recursive: true, force: true });
  }, 30_000);
}
