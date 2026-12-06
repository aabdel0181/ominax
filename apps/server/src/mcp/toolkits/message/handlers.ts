import * as Effect from "effect/Effect";

import { cardAnswerGraded, stripLeadingCardGrade } from "@t3tools/shared/quizCard";

import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller } from "../../threadAccess.ts";
import { readShownTutor } from "../quiz/handlers.ts";
import { MessageToolkit } from "./tools.ts";

const handlers = {
  send_to_user: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { caller } = yield* loadCaller();
      if (caller?.tags?.includes("lesson") !== true)
        return {
          sentMessage: input.message,
          message: "Shown to the user. Don't repeat it.",
        };
      const shown = yield* readShownTutor;
      const sentMessage =
        shown?.answeredCard === true &&
        shown.visibleSinceAnswer === false &&
        cardAnswerGraded(shown.answeredCardText ?? "")
          ? stripLeadingCardGrade(input.message)
          : input.message;
      return { sentMessage, message: "Shown to the user. Don't repeat it." };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof MessageToolkit.tools>;

export const layer = McpToolAccess.toLayer(MessageToolkit, handlers);
