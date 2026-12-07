import { Context, Cron, Result, Schema, Struct } from "effect";
import { Rpc, RpcGroup, RpcMiddleware } from "effect/rpc";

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
export const Provider = Schema.Literals(["claude", "codex"]);
export const Effort = Schema.Literals(["default", "low", "medium", "high", "xhigh", "max"]);

const settings = {
  shape: Shape,
  color: Color,
  instructions: Schema.String,
  provider: Provider,
  model: Schema.NonEmptyString,
  effort: Effort,
  cap: Schema.Number.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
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
  share: Schema.Number,
  cap: Schema.Number,
}) {}

export class BeanAsleep extends Schema.TaggedError<BeanAsleep>()("BeanAsleep", {
  bean: Schema.String,
  until: Schema.String,
}) {
  override get message() {
    return `${this.bean} used its share of the weekly limit and is asleep until ${this.until}`;
  }
}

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

export class Unauthorized extends Schema.TaggedError<Unauthorized>()("Unauthorized", {}) {
  override get message() {
    return "This device isn't paired with the host";
  }
}

export class Authentication extends RpcMiddleware.Service<Authentication>()(
  "@beans/contracts/Authentication",
  { error: Unauthorized, requiredForClient: true },
) {}

export const pairingCodeAlphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

export class PairingCode extends Schema.Class<PairingCode>("PairingCode")({
  code: Schema.String,
  expiresAt: Schema.String,
}) {}

export const PairRequest = Schema.Struct({ code: Schema.String, label: Schema.String });

export const PairResponse = Schema.Struct({ token: Schema.String });

export class Device extends Schema.Class<Device>("Device")({
  id: Schema.String,
  label: Schema.String,
  createdAt: Schema.String,
}) {}

export class DeviceNotFound extends Schema.TaggedError<DeviceNotFound>()("DeviceNotFound", {
  id: Schema.String,
}) {
  override get message() {
    return `There's no device with the ID ${this.id}`;
  }
}

export const CronSchedule = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter(
      (schedule: string) =>
        Result.isSuccess(Cron.parse(schedule)) ||
        "Use a cron schedule in the host's time zone, such as `0 8 * * *` for 8:00 every day",
    ),
  ),
);

export class Routine extends Schema.Class<Routine>("Routine")({
  id: Schema.String,
  bean: Schema.String,
  schedule: Schema.String,
  prompt: Schema.String,
  createdAt: Schema.String,
}) {}

export class RoutineNotFound extends Schema.TaggedError<RoutineNotFound>()("RoutineNotFound", {
  id: Schema.String,
}) {
  override get message() {
    return `There's no routine with the ID ${this.id}`;
  }
}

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
    success: Schema.Struct({ container: Schema.String, provider: Provider }),
    error: BeanError,
  }).annotate(Operation, {
    cli: "chat open",
    description: "Start the container for a bean's chat and return its name",
  }),
  Rpc.make("SendMessage", {
    payload: {
      bean: Schema.String,
      text: Schema.String,
      queue: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.String,
    error: Schema.Union([BeanNotFound, BeanFailed, BeanAsleep]),
  }).annotate(Operation, {
    cli: "chat send",
    description:
      "Send a message to a bean and return its reply. A message sent during a turn steers that turn, unless queue holds it for the next turn",
  }),
  Rpc.make("GetUsage", {
    payload: { bean: Schema.String },
    success: Usage,
    error: BeanError,
  }).annotate(Operation, {
    cli: "usage",
    description: "Show how much of the Claude limits the bean's account has used",
  }),
  Rpc.make("CreatePairingCode", { success: PairingCode }).annotate(Operation, {
    cli: "device code",
    description: "Make a code that pairs one device with this host. It works once, for 10 minutes",
  }),
  Rpc.make("ListDevices", { success: Schema.Array(Device) }).annotate(Operation, {
    cli: "device list",
    description: "List the devices paired with this host",
  }),
  Rpc.make("RemoveDevice", { payload: { id: Schema.String }, error: DeviceNotFound }).annotate(
    Operation,
    { cli: "device remove", description: "Unpair a device, which signs it out at once" },
  ),
  Rpc.make("CreateRoutine", {
    payload: { bean: Schema.String, schedule: CronSchedule, prompt: Schema.String },
    success: Routine,
    error: BeanNotFound,
  }).annotate(Operation, {
    cli: "routine create",
    description: "Schedule a prompt that the bean runs in your chat, on a cron schedule",
  }),
  Rpc.make("ListRoutines", {
    payload: { bean: Schema.String },
    success: Schema.Array(Routine),
    error: BeanNotFound,
  }).annotate(Operation, { cli: "routine list", description: "List a bean's routines" }),
  Rpc.make("DeleteRoutine", { payload: { id: Schema.String }, error: RoutineNotFound }).annotate(
    Operation,
    { cli: "routine delete", description: "Delete a routine" },
  ),
  Rpc.make("DeleteBean", {
    payload: { bean: Schema.String },
    success: Schema.Struct({ archive: Schema.String }),
    error: BeanError,
  }).annotate(Operation, {
    cli: "bean delete",
    description:
      "Delete a bean. Its messages, memory, and files stay in a read-only archive folder. Its containers, volumes, and logins are removed",
  }),
  Rpc.make("CreateBackup", {
    success: Schema.Struct({ path: Schema.String }),
    error: BeanFailed,
  }).annotate(Operation, {
    cli: "backup",
    description:
      "Back up the database and every bean's files now, without logins. The host also does this every night at 3:00 and keeps 14 days",
  }),
).middleware(Authentication) {}
