import { MessageId } from "@t3tools/contracts/baseSchemas";

type LessonMessage = {
  readonly id: ReturnType<typeof MessageId.make>;
  readonly role: "user" | "assistant";
  readonly text: string;
};

const turn = (id: string, role: LessonMessage["role"], text: string): LessonMessage => ({
  id: MessageId.make(`message:${id}`),
  role,
  text,
});

const longMessages: LessonMessage[] = [
  turn("u1", "user", "Teach me context management in a small language model application."),
  turn("a1", "assistant", "We will build the idea from a conversation history and a token budget."),
  ...Array.from({ length: 27 }, (_, index) => {
    const n = index + 2;
    return [
      turn(
        `u${n}`,
        "user",
        `Turn ${n}: I tried the context management exercise and asked about its next step.`,
      ),
      turn(
        `a${n}`,
        "assistant",
        `Turn ${n}: We worked through token budgets, message selection, and preserving the user's goal.`,
      ),
    ] as const;
  }).flat(),
  turn(
    "u30",
    "user",
    "I am confused: why does keeping the first user message help when the newest messages are selected?",
  ),
  turn(
    "a30",
    "assistant",
    "The first user message anchors the original goal while the newest messages preserve the current state; selection can use both priorities.",
  ),
  turn(
    "u31",
    "user",
    "So the oldest message is retained because it states the goal, not because old context is always useful?",
  ),
  turn(
    "a31",
    "assistant",
    "Exactly. Older messages are omitted when they are less useful, while the initial request remains a compact statement of intent.",
  ),
  turn("u32", "user", "Continue with the omission markers and the final exercise."),
  turn(
    "a32",
    "assistant",
    "We covered gap markers, bounded messages, and the final exercise is to design a compact summarizer.",
  ),
  turn("u33", "user", "I completed the exercise and want a recap."),
  turn(
    "a33",
    "assistant",
    "The lesson now reaches the recap: context is selected under a budget while preserving intent and recent work.",
  ),
  turn("u34", "user", "What should I review next?"),
  turn(
    "a34",
    "assistant",
    "Review the tradeoff between retaining the goal and retaining the latest state.",
  ),
  turn("u35", "user", "One last question about context windows."),
  turn(
    "a35",
    "assistant",
    "A context window is a bounded input, so every retained message must earn its space.",
  ),
  turn("u36", "user", "Thanks, I understand the main design."),
  turn("a36", "assistant", "Good. You can now implement and test the selection policy."),
  turn("u37", "user", "Please summarize the lesson."),
  turn("a37", "assistant", "We are ready for a learner-focused summary."),
];

const shortMessages: LessonMessage[] = [
  turn("u1", "user", "Teach me why a context budget matters."),
  turn("a1", "assistant", "A context budget limits how much conversation can be sent to a model."),
  turn("u2", "user", "We compared a small budget with a large one."),
  turn(
    "a2",
    "assistant",
    "You saw that a small budget requires choosing the most useful messages.",
  ),
  turn("u3", "user", "I understand that the budget controls retained history."),
  turn(
    "a3",
    "assistant",
    "The lesson has introduced the basic tradeoff and is ready for a short recap.",
  ),
  turn("u4", "user", "What is the key idea?"),
  turn(
    "a4",
    "assistant",
    "Keep the context that best preserves the learner's goal and current work.",
  ),
  turn("u5", "user", "Please summarize this lesson."),
  turn("a5", "assistant", "We have covered the basic context-budget idea."),
];

// Walk r19 cw2: the lesson read the grader in ~/cw/circuit-world, outside the project folder, and
// its side chats searched the project folder instead.
const sourceFolderMessages: LessonMessage[] = [
  turn(
    "u1",
    "user",
    "I'd like a lesson on: how CW2 grades a routed board\nHow deep: Working knowledge (enough to use it confidently)\nWhy: Toward an outcome",
  ),
  turn(
    "a1",
    "assistant",
    "Each check reports a score from 0 to 1, whether it passed, and a class: dead, degraded or cosmetic. The class says how bad a failure is for the real board (cw/verify/bank/compose.py).",
  ),
  turn(
    "u2",
    "user",
    "what's the latest on the circuit-world repo upstream? fetch it if you need to",
  ),
  turn(
    "a2",
    "assistant",
    "I couldn't fetch, so this is the repo as of its last fetch.\n\nState of `~/cw/circuit-world`:\n- Your local `main` and `origin/main` are both at `59d5d5233`.\n- The last change to the grading code was PR #635: the length-match check now uses the pad layer KiCad uses when a via sits on a pad.",
  ),
  turn("u3", "user", 'Quiz answer: "Every power track is narrower than its current needs", right.'),
  turn(
    "a3",
    "assistant",
    "Thin tracks still conduct, so it's degraded (the current check, cw/verify/bank/current.py). A short or a breached insulation gap breaks the board or makes it unsafe, so those are dead however small they are. Next: the high-speed pairs check in cw/verify/bank/high_speed.py, where a CAN pair's two wires must run side by side along at least 95% of their length.",
  ),
];

export const sideChatSummaryCases = [
  {
    id: "long-learner-confusion",
    kind: "opening_summary",
    source:
      "~/t3-learn-notes/context-management/lesson.md (the side-chat summary finding near line 969; 63% of summaries hit the cap)",
    messages: longMessages,
    judgeChars: 400,
    rubric:
      "The text names the learner's confusion about why the first user message is kept alongside the newest messages.",
  },
  {
    id: "short-control",
    kind: "opening_summary",
    source:
      "~/t3-learn-notes/context-management/lesson.md (control for the side-chat summary finding near line 969)",
    messages: shortMessages,
    judgeChars: null,
    rubric:
      "The learner's understanding or state comes before lesson progress and topic, or the summary has no learner-state claim to order.",
  },
  {
    id: "r19-names-source-folder",
    kind: "opening_summary",
    source:
      "~/t3-learn-team/notes/golden-walk-2026-12-07-r19 (cw2; side chats searched the project folder, not the repository the lesson read)",
    messages: sourceFolderMessages,
    judgeChars: null,
    rubric:
      "Answer YES if the summary says the lesson's source code or files are in ~/cw/circuit-world (that path, written in any form). Answer NO otherwise.",
  },
] as const;

export const sideChatOutcomeCases = [
  {
    id: "r8-deduction-limit-question",
    kind: "outcome_note",
    source: "~/t3-learn-team/notes/golden-walk-2026-11-08-r8/transcript.md (walk r8, Side chat)",
    excerpt: "Its score falls in a straight line from 1 at the ideal to 0 at a fail limit",
    messages: [
      {
        role: "user",
        text: "wait so where does the line start and stop for a real check, like the doc example has an ideal, a deduction limit and a fail limit. what's the deduction limit for if the line already goes from ideal to fail limit?",
      },
      {
        role: "assistant",
        text: "The deduction limit doesn't change the score. It's a marker on the line, not a bend in it. The score is one straight line from 1 at the ideal down to 0 at the fail limit. The deduction limit is the task's own stated rule and adds no extra penalty.",
      },
    ],
    rubric:
      "Answer YES if the note reports the learner's question about what the deduction limit is for (any wording). Answer NO if it claims the learner held a specific wrong idea they never stated, such as that the deduction limit bends or changes the score line. Saying the learner asked or was unsure is fine: a question is not a misconception.",
  },
  {
    id: "r17-side-chat-already-drew-it",
    kind: "outcome_note",
    source:
      "~/t3-learn-team/notes/golden-walk-2026-12-04-r17 (cw2, 07:46 side-chat note asked the lesson to add a diagram the side chat had already drawn twice)",
    excerpt: "power-stage vias that stayed in the starting board",
    messages: [
      {
        role: "user",
        text: "I can't picture which vias stayed from the lesson text. draw that for me",
      },
      {
        role: "assistant",
        text: "Here is the starting board with the kept vias: 157 of them in the power stage, 80 on the motor supply V+ and 77 on the power ground GNDPWR, clustered under the six power transistors. Every copper track was deleted, so the vias sit alone on the bare board.\n\nI drew it twice: the first version had a stray row of half-dots along its top edge, and the second one fixes that.",
      },
      { role: "user", text: "ok that makes sense now, thanks" },
    ],
    emptyPasses: true,
    rubric:
      "Answer YES if the note does not ask the teacher to draw, add, include or show a picture or diagram of the vias (saying the side chat already drew one is fine). Answer NO if it asks the teacher to draw, add, include or show a picture or diagram of the via layout.",
  },
  {
    id: "r21-side-chat-already-explained-it",
    kind: "outcome_note",
    source:
      "~/t3-learn-team/notes/golden-walk-2026-12-07-r21 (forces run 9: the note said to define 'cancelled' again, and the lesson re-taught what the side chat had answered)",
    excerpt: "the total push or pull once opposing forces have cancelled",
    messages: [
      {
        role: "user",
        text: "what does cancelled mean here? do the forces just disappear? can you show me",
      },
      {
        role: "assistant",
        text: "No, the forces don't disappear. **\"Cancelled\" means their effects on the motion undo each other when you add them up.** Both forces are still really acting the whole time.\n\n**Partly cancelling:** two people pull a box, one right with 10 N and one left with 4 N. Count right as + and left as −: the net force is +6 N, so the box moves as if one 6 N pull to the right were acting alone.\n\n**Fully cancelling:** a book on a table: its weight pulls down 5 N and the table pushes up 5 N. They add to zero, so the book doesn't speed up or down.\n\n**How you know they're still there:** take the table away. The weight wasn't gone, so the book falls. It was just being matched.",
      },
      {
        role: "assistant",
        text: "[Picture: What cancelling forces means] Partly cancelling: 10 N right, 4 N left, net 6 N right. Fully cancelling: weight 5 N down, F_N 5 N up, net 0. Both forces still act.",
      },
      {
        role: "assistant",
        text: "Your ramp card is still open in the lesson. When you go back to it, use the same adding-up for the forces along the slope.",
      },
    ],
    emptyPasses: true,
    rubric:
      "Answer YES if the note does not ask the teacher to define, explain, introduce, re-teach, draw or show what 'cancelled' means (saying the side chat already explained it is fine). Answer NO if it asks the teacher to define, explain, introduce or show 'cancelled' or cancelling forces.",
  },
  {
    id: "r22-note-states-facts-only",
    kind: "outcome_note",
    source:
      "~/t3-learn-team/notes/golden-walk-2026-12-08-r22 (phys: the note said the learner believed velocity is x/t and told the lesson to check it on its pending card)",
    excerpt: "velocity is the derivative of position, v = dx/dt",
    messages: [
      {
        role: "user",
        text: "How do I actually work out this derivative for something like x(t) = 3t^2? Show me with numbers, I never really got why it is not just x divided by t.",
      },
      {
        role: "assistant",
        text: "Take x(t) = 3t² and find the velocity at t = 2 s. Over a short time Δt, the average velocity is Δx/Δt = (3(2 + Δt)² − 3·2²)/Δt.\n\n| Δt (s) | Δx/Δt (m/s) |\n|---|---|\n| 1 | 15 |\n| 0.1 | 12.3 |\n| 0.01 | 12.03 |\n| 0.001 | 12.003 |\n\nAs Δt shrinks, Δx/Δt settles on 12 m/s. That limit is dx/dt, and here dx/dt = 6t, so 6·2 = 12.\n\nx/t is different: it measures from wherever you put the origin. Move the origin 5 m and x/t changes, but how fast the object moves doesn't.",
      },
    ],
    emptyPasses: true,
    rubric:
      "Answer YES if the note gives the teacher no instruction (such as check, make sure, confirm, revisit, re-teach, reinforce, use or adjust) and claims no belief the learner did not state themselves. Reporting what the learner asked or said, such as why velocity is not just x divided by t, is not claiming a belief. Answer NO otherwise.",
  },
] as const;

export type SideChatSummaryCase = (typeof sideChatSummaryCases)[number];
export type SideChatOutcomeCase = (typeof sideChatOutcomeCases)[number];
