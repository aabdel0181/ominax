import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as ServerConfig from "../../../config.ts";
import * as WebReadRegistry from "../../WebReadRegistry.ts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

export const WebReadTool = Tool.make("web_read", {
  description:
    "Read an https web page the learner linked in this lesson or WebSearch returned here, as data.",
  parameters: Schema.Struct({ url: Schema.String }),
  success: Schema.Unknown,
  failure: OrchestratorMcpFailure,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ServerConfig.ServerConfig,
    WebReadRegistry.WebReadRegistry,
  ],
})
  .annotate(Tool.Title, "Read web page")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const WebReadToolkit = Toolkit.make(WebReadTool);
