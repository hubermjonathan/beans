import * as NodeOS from "node:os";
import { Config } from "effect";

export const beansHome = Config.String("BEANS_HOME").pipe(
  Config.withDefault(`${NodeOS.homedir()}/.beans`),
);

export const cliTokenFile = beansHome.pipe(Config.map((home) => `${home}/cli-token`));

export const hostPort = Config.Port("BEANS_PORT").pipe(Config.withDefault(7171));

export const colimaProfile = Config.String("BEANS_COLIMA_PROFILE").pipe(
  Config.withDefault("beans"),
);

export const dockerEnv = colimaProfile.pipe(
  Config.map((profile) => ({ DOCKER_CONTEXT: `colima-${profile}` })),
);
