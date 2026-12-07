import { Context, Schema, Struct } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

export const BeanName = Schema.String.pipe(
  Schema.check(
    Schema.isPattern(/^[a-z][a-z0-9-]{0,31}$/, {
      message: "Use 1 to 32 lowercase letters, digits, or hyphens, starting with a letter",
    }),
  ),
);

export const Shape = Schema.Literals(["bean", "long", "plump", "tilt"]);
export const Color = Schema.Literals([
  "red",
  "orange",
  "yellow",
  "lime",
  "green",
  "cyan",
  "blue",
  "violet",
  "magenta",
  "ink",
]);
export const Provider = Schema.Literals(["claude"]);
export const Effort = Schema.Literals(["low", "medium", "high", "xhigh", "max"]);

const settings = {
  shape: Shape,
  color: Color,
  instructions: Schema.String,
  provider: Provider,
  model: Schema.NullOr(Schema.String),
  effort: Schema.NullOr(Effort),
};

const optionalSettings = Struct.map(settings, Schema.optionalKey);

export const NewBean = Schema.Struct({ name: BeanName, ...optionalSettings });

export const BeanChanges = Schema.Struct({
  bean: Schema.String,
  name: Schema.optionalKey(BeanName),
  ...optionalSettings,
});

export class Bean extends Schema.Class<Bean>("Bean")({
  name: Schema.String,
  ...settings,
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
}) {
  override get message() {
    return `A bean named ${this.bean} already exists`;
  }
}

export class BeanNotFound extends Schema.TaggedError<BeanNotFound>()("BeanNotFound", {
  bean: Schema.String,
}) {
  override get message() {
    return `There's no bean named ${this.bean}`;
  }
}

export class BeanFailed extends Schema.TaggedError<BeanFailed>()("BeanFailed", {
  message: Schema.String,
}) {}

const BeanError = Schema.Union([BeanNotFound, BeanFailed]);

export class Operation extends Context.Service<
  Operation,
  { readonly cli: string; readonly description: string }
>()("@beans/contracts/Operation") {}

export class BeansRpcs extends RpcGroup.make(
  Rpc.make("CreateBean", {
    payload: NewBean,
    success: Bean,
    error: BeanExists,
  }).annotate(Operation, { cli: "bean create", description: "Create a bean" }),
  Rpc.make("UpdateBean", {
    payload: BeanChanges,
    success: Bean,
    error: Schema.Union([BeanNotFound, BeanExists]),
  }).annotate(Operation, {
    cli: "bean update",
    description: "Change a bean's settings. Each chat uses them from its next turn",
  }),
  Rpc.make("ListBeans", { success: Schema.Array(Bean) }).annotate(Operation, {
    cli: "bean list",
    description: "List the beans on this host",
  }),
  Rpc.make("OpenChat", {
    payload: { bean: Schema.String },
    success: Schema.Struct({ container: Schema.String }),
    error: BeanError,
  }).annotate(Operation, {
    cli: "chat open",
    description: "Start the container for a bean's chat and return its name",
  }),
  Rpc.make("SendMessage", {
    payload: { bean: Schema.String, text: Schema.String },
    success: Schema.String,
    error: BeanError,
  }).annotate(Operation, {
    cli: "chat send",
    description: "Send a message to a bean and return its reply",
  }),
  Rpc.make("GetUsage", {
    payload: { bean: Schema.String },
    success: Usage,
    error: BeanError,
  }).annotate(Operation, {
    cli: "usage",
    description: "Show how much of the Claude limits the bean's account has used",
  }),
) {}
