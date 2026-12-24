import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";

import {
  AFTER_WHY_SENT,
  cardAnswerGraded,
  stripLeadingCardGrade,
  unpairedDollarProblem,
  withTermMeanings,
} from "@t3tools/shared/quizCard";

import * as McpToolAccess from "../../McpToolAccess.ts";
import { SIDE_CHAT_AFTER_WORDS } from "../../../orchestration-v2/sideChat/sideChatText.ts";
import {
  partialSourceClaim,
  readShownTutor,
  referenceStillLoadingProblem,
} from "../quiz/handlers.ts";
import { MessageToolkit } from "./tools.ts";

const handlers = {
  send_to_user: McpToolAccess.actsAsCaller((input, { caller }) =>
    Effect.gen(function* () {
      const lesson = caller?.tags?.includes("lesson") === true;
      if (lesson || caller?.sideChat !== undefined) {
        const problem =
          unpairedDollarProblem(input.message) ?? (yield* partialSourceClaim(input.message));
        if (problem !== undefined)
          return yield* new OrchestratorMcpFailure({ code: "invalid_request", message: problem });
      }
      if (caller?.sideChat !== undefined) {
        const shown = yield* readShownTutor;
        return {
          sentMessage: input.message,
          message:
            shown?.visibleSinceLastUser === false
              ? SIDE_CHAT_AFTER_WORDS
              : "Shown to the user. Don't repeat it.",
        };
      }
      if (!lesson)
        return {
          sentMessage: input.message,
          message: "Shown to the user. Don't repeat it.",
        };
      const problem = yield* referenceStillLoadingProblem(input.message, caller);
      if (problem !== undefined)
        return yield* new OrchestratorMcpFailure({ code: "invalid_request", message: problem });
      const shown = yield* readShownTutor;
      const firstAfterAnswer = shown?.answeredCard === true && shown.visibleSinceAnswer === false;
      const sentMessage =
        firstAfterAnswer && cardAnswerGraded(shown.answeredCardText ?? "")
          ? stripLeadingCardGrade(input.message)
          : input.message;
      return {
        sentMessage: withTermMeanings({
          reply: sentMessage,
          terms: [],
          around: "",
          answers: [],
          ...(shown === undefined ? {} : { earlier: `${shown.earlierText}\n${shown.text}` }),
        }),
        message: firstAfterAnswer ? AFTER_WHY_SENT : "Shown to the user. Don't repeat it.",
      };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof MessageToolkit.tools>;

export const layer = McpToolAccess.toLayer(MessageToolkit, handlers);
