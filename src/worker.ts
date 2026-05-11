import { createTokenHolderMonitorApp } from "./index.js";

type WorkerEnv = Record<string, string | undefined>;

let app: ReturnType<typeof createTokenHolderMonitorApp> | undefined;
let appEnvKey: string | undefined;

export default {
  fetch(request: Request, env: WorkerEnv, ctx: never) {
    const envKey = [
      env.ADDRESS,
      env.NETWORK,
      env.DEFAULT_PRICE,
      env.FACILITATOR_URL,
      env.ETHEREUM_RPC_URL || "",
      env.BASE_RPC_URL || "",
      env.POLYGON_RPC_URL || "",
      env.ARBITRUM_RPC_URL || "",
      env.OPTIMISM_RPC_URL || "",
    ].join("|");

    if (!app || appEnvKey !== envKey) {
      app = createTokenHolderMonitorApp(env);
      appEnvKey = envKey;
    }

    return app.fetch(request, env, ctx);
  },
};
