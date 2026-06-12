import type { Server } from "node:http";
import { createApp, type AppDeps } from "../src/app";
import { prisma } from "../src/db";

export const startTestServer = (deps: Partial<AppDeps> = {}) => {
  const app = createApp(deps);
  const server: Server = app.listen(0);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return { url: `http://localhost:${port}`, close: () => server.close() };
};

export const resetDb = async (): Promise<void> => {
  await prisma.conversation.deleteMany();
  await prisma.interview.deleteMany();
  await prisma.user.deleteMany();
};
