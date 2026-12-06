import { Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

export const BeanName = Schema.String.pipe(
  Schema.check(
    Schema.isPattern(/^[a-z][a-z0-9-]{0,31}$/, {
      message: "Use 1 to 32 lowercase letters, digits, or hyphens, starting with a letter",
    }),
  ),
);

export class Bean extends Schema.Class<Bean>("Bean")({
  name: Schema.String,
  createdAt: Schema.String,
}) {}

const UsageWindow = Schema.NullOr(
  Schema.Struct({
    utilization: Schema.NullOr(Schema.Number),
    resetsAt: Schema.NullOr(Schema.String),
  }),
);

export class Usage extends Schema.Class<Usage>("Usage")({
  fiveHour: UsageWindow,
  sevenDay: UsageWindow,
}) {}

export class BeanExists extends Schema.TaggedError<BeanExists>()("BeanExists", {
  bean: Schema.String,
}) {}

export class BeanNotFound extends Schema.TaggedError<BeanNotFound>()("BeanNotFound", {
  bean: Schema.String,
}) {}

export class BeanFailed extends Schema.TaggedError<BeanFailed>()("BeanFailed", {
  message: Schema.String,
}) {}

const BeanError = Schema.Union([BeanNotFound, BeanFailed]);

export class BeansRpcs extends RpcGroup.make(
  Rpc.make("CreateBean", { payload: { name: BeanName }, success: Bean, error: BeanExists }),
  Rpc.make("ListBeans", { success: Schema.Array(Bean) }),
  Rpc.make("OpenChat", {
    payload: { bean: Schema.String },
    success: Schema.Struct({ container: Schema.String }),
    error: BeanError,
  }),
  Rpc.make("SendMessage", {
    payload: { bean: Schema.String, text: Schema.String },
    success: Schema.Struct({ reply: Schema.String }),
    error: BeanError,
  }),
  Rpc.make("GetUsage", { payload: { bean: Schema.String }, success: Usage, error: BeanError }),
) {}
