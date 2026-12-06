import * as NodeOS from "node:os";
import { Config } from "effect";

export const beansHome = Config.String("BEANS_HOME").pipe(
  Config.withDefault(`${NodeOS.homedir()}/.beans`),
);
