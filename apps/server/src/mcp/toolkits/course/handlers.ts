import { type Course, OrchestratorMcpFailure, TurnItemId, type ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Tool } from "effect/ai";
import * as CourseService from "../../../course/CourseService.ts";
import * as KnowledgeMap from "../../../knowledgeMap.ts";
import { CourseIngestError, ingestCourse } from "../../../course/ingest.ts";
import { CourseReferenceFetchError, fetchCourseReference } from "../../../course/referenceFetch.ts";
import * as ServerConfig from "../../../config.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import { makePrepBrief } from "./prepBrief.ts";
import { COURSE_PROGRESS_NOTE } from "./tools.ts";
import { loadCaller, readThread } from "../../threadAccess.ts";
import {
  cardAnswerId,
  parseCardAnswer,
  withoutCardAnswerTag,
  openLessonCardItemId,
} from "@t3tools/shared/quizCard";
import { lessonCardFromToolItem } from "@t3tools/shared/toolOutput";
import { CourseReferenceToolkit, CourseToolkit } from "./tools.ts";

const isCourseIngestError = Schema.is(CourseIngestError);
const isCourseReferenceFetchError = Schema.is(CourseReferenceFetchError);
const fail = (e: { readonly message: string }) =>
  new OrchestratorMcpFailure({
    code:
      isCourseIngestError(e) || isCourseReferenceFetchError(e)
        ? "invalid_request"
        : "orchestration_error",
    message: e.message,
  });
const atSeconds = (at: string | number | undefined) => {
  if (at === undefined) return undefined;
  if (typeof at === "number") return Number.isFinite(at) && at >= 0 ? at : undefined;
  const parts = at.split(":");
  if (parts.length > 3 || parts.some((part) => !/^\d+(?:\.\d+)?$/.test(part))) return undefined;
  const seconds = parts.reduce((n, part) => n * 60 + Number(part), 0);
  return Number.isFinite(seconds) ? seconds : undefined;
};
const courseOwnershipFailure = () =>
  new OrchestratorMcpFailure({
    code: "invalid_request",
    message: "That course belongs to another lesson.",
  });
const normalizeSolutionLeads = (raw: ReadonlyArray<string>): ReadonlyArray<string> | undefined => {
  const leads: string[] = [];
  for (const value of raw) {
    if (!URL.canParse(value)) return undefined;
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    leads.push(url.href);
  }
  return leads;
};
// The tutor gets numbers and titles, not the stored record (a 200-unit course is ~40 KB).
const unitLine = (course: Course, index: number) => {
  const unit = course.units[index];
  if (!unit) return `${index + 1}.`;
  const section =
    unit.section !== undefined && unit.section !== course.units[index - 1]?.section
      ? ` [${unit.section}]`
      : "";
  const prepared = unit.prepared.plan || unit.prepared.quiz ? " (prepared)" : "";
  return `${index + 1}. ${unit.title}${section}${prepared}`;
};
const courseOutline = (course: Course) => ({
  courseId: course.id,
  title: course.title,
  ...(course.source ? { source: course.source } : {}),
  ...(course.attribution ? { attribution: course.attribution } : {}),
  ...(course.position ? { position: course.position } : {}),
  units: course.units.map((_, index) => unitLine(course, index)),
  ...(course.problemSets
    ? {
        problemSets: course.problemSets.map((pset, index) => ({
          pset: index + 1,
          title: pset.title,
          ...(pset.section ? { section: pset.section } : {}),
          hasSolution: pset.hasSolution,
          ...(pset.references ? { referencesSaved: pset.references.length } : {}),
        })),
      }
    : {}),
});
// A plan's units carry their numbered unit as `section`: "Unit 1" holds 1.1, 1.2… (med, 2026-12-10).
const planNumbers = (
  units: ReadonlyArray<{ readonly title: string; readonly section?: string | undefined }>,
) => {
  let group = 0;
  let item = 0;
  return units.map((unit, index) => {
    if (unit.section === undefined) return `${index + 1}`;
    if (unit.section !== units[index - 1]?.section) {
      group += 1;
      item = 0;
    }
    item += 1;
    return `${group}.${item}`;
  });
};
// An own course is a topic lesson's plan; the app shows this text as a message (courseOutlineFromToolItem).
const lessonPlan = (course: Course) => {
  const current = course.position?.unit ?? 1;
  const total = course.units.length;
  const numbers = planNumbers(course.units);
  // A caption-less YouTube course is an own course with every lecture as a unit: show 40 near here.
  const start = Math.max(0, Math.min(current - 6, total - 40));
  const end = Math.min(total, start + 40);
  const lines = [
    course.units[current - 1]?.section === undefined
      ? `**Lesson plan: ${course.title}** (unit ${current} of ${total})`
      : `**Lesson plan: ${course.title}** (you are on ${numbers[current - 1]})`,
    ...(course.known?.length
      ? ["", `Already known: ${course.known.map((known) => known.idea).join(", ")}`]
      : []),
    "",
    ...(start > 0 ? [`- …${start} earlier`] : []),
  ];
  for (let index = start; index < end; index += 1) {
    const unit = course.units[index]!;
    if (
      unit.section !== undefined &&
      (index === start || unit.section !== course.units[index - 1]?.section)
    )
      lines.push(
        ...(lines.at(-1) === "" ? [] : [""]),
        `**Unit ${numbers[index]!.split(".")[0]}: ${unit.section}**`,
        "",
      );
    const line = `${numbers[index]}${unit.section === undefined ? "." : ""} ${unit.title}`;
    const done = course.taught?.includes(index + 1) ? " ✓" : "";
    lines.push(index + 1 === current ? `- **${line}** ← you are here` : `- ${line}${done}`);
  }
  if (end < total) lines.push(`- …and ${total - end} more`);
  return lines.join("\n");
};
// Shown again only when the learner's place in the plan changes.
const movedPlan = (before: Course, after: Course) =>
  after.kind === "ours" && (after.position?.unit ?? 1) !== (before.position?.unit ?? 1)
    ? { lessonPlan: lessonPlan(after) }
    : {};
// APP-220 (med: "contructed topologically and matched against my knowledge graph"): every need
// is an earlier section, a What you know topic or a known idea; anything else is a plan error.
export const planNeeds = (
  sections: ReadonlyArray<{
    readonly title: string;
    readonly section?: string;
    readonly needs: ReadonlyArray<string>;
  }>,
  known: ReadonlyArray<string>,
) => {
  const key = (idea: string) => idea.split(":")[0]!.trim().replace(/\s+/g, " ").toLowerCase();
  const keys = sections.map((section) => key(section.title));
  const knownKeys = new Set(known.map(key));
  const numbers = planNumbers(sections);
  const problems: string[] = [];
  keys.forEach((idea, index) => {
    if (keys.indexOf(idea) !== index)
      problems.push(`${numbers[index]} repeats "${idea}"; give each idea one section`);
    else if (knownKeys.has(idea))
      problems.push(`${numbers[index]} "${idea}" is already known; drop it and name it in needs`);
  });
  const needs = sections.map((section, index) =>
    section.needs.flatMap((need) => {
      // A need may name a section by its plan number ("1.2") too.
      const numbered = numbers.indexOf(need.trim());
      const at = numbered !== -1 ? numbered : keys.indexOf(key(need));
      if (at !== -1 && at < index) return [at + 1];
      if (at !== -1)
        problems.push(
          `${numbers[index]} needs ${numbers[at]}, which isn't before it; put each section after what it needs`,
        );
      else if (!knownKeys.has(key(need)))
        problems.push(
          `${numbers[index]} needs "${need}", which isn't a section, a What you know topic or a known idea; add a section that teaches it before ${numbers[index]}`,
        );
      return [];
    }),
  );
  return { needs, problems };
};
const plainWords = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const learnerMessages = Effect.gen(function* () {
  const read = yield* readThread(undefined, ["messages"]).pipe(
    Effect.orElseSucceed(() => undefined),
  );
  return (read?.projection.messages ?? []).filter(
    (message) => message.role === "user" && message.creationSource !== "server",
  );
});
// A card counts toward its unit once answered right, or answered at all when it's free text.
const cardGrade = (text: string) => {
  if (cardAnswerId(text) === undefined) return undefined;
  const answer = parseCardAnswer(withoutCardAnswerTag(text));
  if (answer === undefined) return "pass";
  if (answer.kind === "quiz" || answer.kind === "number")
    return answer.grade === "right" ? "pass" : answer.grade === "wrong" ? "wrong" : undefined;
  if (answer.kind === "blanks")
    return answer.answers.every((blank) => blank.grade === "right") ? "pass" : "wrong";
  return undefined;
};
const cardPassed = (text: string) => cardGrade(text) === "pass";
const planTopic = (title: string) => title.split(":")[0]!.trim().slice(0, 120);
const savePractised = Effect.fn("course.savePractised")(function* (
  threadId: ThreadId,
  practised:
    | {
        readonly topic: string;
        readonly explanation: string;
        readonly status: "practised" | "shaky";
      }
    | undefined,
) {
  const map = yield* Effect.serviceOption(KnowledgeMap.KnowledgeMap);
  if (practised === undefined || Option.isNone(map)) return;
  yield* map.value.practise({ ...practised, threadId }).pipe(Effect.ignore);
});
// A lesson plan (sections listing their needs) moves forward only through sections the learner
// passed a card in, so a learner skip or a dropped need can't jump a prerequisite (APP-220).
const isPlan = (course: Course) =>
  course.kind === "ours" && course.units.every((unit) => unit.needs !== undefined);
const planMove = Effect.fn("course.planMove")(function* (course: Course, to: number) {
  const from = course.position?.unit ?? 1;
  // An out-of-range unit is refused by CourseService.update; never build a range for it.
  if (to === from || to < 1 || to > course.units.length || !isPlan(course)) return {};
  const since = DateTime.toEpochMillis(
    DateTime.makeUnsafe(course.position?.since ?? course.createdAt),
  );
  const grades = (yield* learnerMessages).flatMap((message) =>
    DateTime.toEpochMillis(message.createdAt) > since ? [cardGrade(message.text)] : [],
  );
  const passed = grades.includes("pass");
  const taught =
    passed && !course.taught?.includes(from) ? [...(course.taught ?? []), from] : course.taught;
  // Going back never waits; going forward passes only sections with a passed card.
  const untaught = Array.from(
    { length: Math.max(0, to - from) },
    (_, index) => from + index,
  ).filter((unit) => !taught?.includes(unit));
  const numbers = planNumbers(course.units);
  // The section left goes into What you know: practised, or shaky when a miss came after its pass
  // (or on a revisit of a section already taught).
  const left = course.units[from - 1];
  const missed = grades.slice(passed ? grades.lastIndexOf("pass") : 0).includes("wrong");
  const practised =
    left !== undefined && (passed || missed)
      ? {
          topic: planTopic(left.title),
          explanation:
            `${missed ? "Missed" : "Passed"} a card in ${numbers[from - 1]} ${left.title}`.slice(
              0,
              600,
            ),
          status: missed ? ("shaky" as const) : ("practised" as const),
        }
      : undefined;
  if (untaught.length === 0)
    return {
      ...(taught === course.taught ? {} : { taught }),
      ...(practised === undefined ? {} : { practised }),
    };
  const first = `${numbers[untaught[0]! - 1]} ${course.units[untaught[0]! - 1]?.title}`;
  return {
    problem: `The plan moves on only once the learner has passed a card in each section on the way, and ${untaught.map((unit) => numbers[unit - 1]).join(", ")} ${untaught.length === 1 ? "has" : "have"} none yet. Teach ${first} from zero (words, a picture, then a card), or check it with one card if they've already seen it, and move on once they pass.`,
  };
});
// The position's since marks when it reached its unit; card answers after it count toward that unit.
const stamped = Effect.fn("course.stamped")(function* (
  course: Course,
  position: NonNullable<Course["position"]>,
) {
  if (position.unit === course.position?.unit)
    return course.position.since === undefined
      ? position
      : { ...position, since: course.position.since };
  return { ...position, since: DateTime.formatIso(yield* DateTime.now) };
});
const getOwnedCourse = Effect.fn("course.getOwnedCourse")(function* (
  service: CourseService.CourseService["Service"],
  threadId: ThreadId,
  courseId: string | undefined,
) {
  const course = yield* service
    .get(courseId ? { id: courseId } : { lessonThreadId: threadId })
    .pipe(Effect.mapError(fail));
  if (!courseId || CourseService.courseBelongsToThread(course, threadId)) return course;
  // A lesson's side chats share its course.
  const { caller } = yield* loadCaller();
  if (caller?.sideChat?.lessonThreadId === course.lessonThreadId) return course;
  return yield* courseOwnershipFailure();
});
const skippedUnitsProblem = Effect.fn("course.skippedUnitsProblem")(function* (
  course: Course,
  from: number,
  to: number,
) {
  const skipped = to - from === 2 ? `unit ${from + 1}` : `units ${from + 1}–${to - 1}`;
  const ask = `moving to unit ${to} skips ${skipped}, which the learner hasn't said to skip. Ask first: one question_card with purpose opening-check, such as "Skip ${skipped} (what they cover)? Reply skip or keep.", with one line on why; then skip or teach unit ${from + 1} as they answer.`;
  // OCW demo units have no transcript to teach from; own and caption-less YouTube courses have none at all.
  const teachable = (unit: Course["units"][number]) =>
    unit.hasText || course.kind === "ours" || course.kind === "youtube";
  if (to <= from + 1 || !course.units.slice(from, to - 1).some(teachable)) return undefined;
  const read = yield* readThread(undefined, ["messages"]).pipe(
    Effect.orElseSucceed(() => undefined),
  );
  const latest = read?.projection.messages
    .filter((message) => message.role === "user" && message.creationSource !== "server")
    .toSorted((a, b) => DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt))
    .at(-1);
  const cardId = latest === undefined ? undefined : cardAnswerId(latest.text);
  if (read === undefined || latest === undefined || cardId === undefined) return undefined;
  const answer = withoutCardAnswerTag(latest.text);
  const parsed = parseCardAnswer(answer);
  const said = parsed === undefined ? answer : parsed.kind === "quiz" ? (parsed.answer ?? "") : "";
  if (new RegExp(`\\bskip|\\b${to}\\b`, "iu").test(said)) return undefined;
  if (read.caller === undefined) return ask;
  const result = yield* read.threads
    .getTurnItem({ threadId: read.caller.id, itemId: TurnItemId.make(cardId) })
    .pipe(Effect.orElseSucceed(() => ({ item: null })));
  const item = result.item?.type === "dynamic_tool" ? result.item : undefined;
  const card = item === undefined ? undefined : lessonCardFromToolItem(item);
  return card !== undefined && /\bskip/iu.test(card.question) ? undefined : ask;
});

const courseReferenceFetchHandler = McpToolAccess.readsAsCaller(
  (input: Tool.Parameters<typeof CourseReferenceToolkit.tools.course_reference_fetch>) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(
        scope,
        "course_reference_fetch",
      );
      const service = yield* CourseService.CourseService;
      const course = yield* service.get({ id: input.courseId }).pipe(Effect.mapError(fail));
      if (!course.prepThreadIds.includes(thread.threadId))
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "course_reference_fetch is available only to this course's prep thread",
        });
      const config = yield* ServerConfig.ServerConfig;
      return yield* fetchCourseReference({
        url: input.url,
        ...(input.pages === undefined ? {} : { pages: input.pages }),
        audit: {
          stateDir: config.stateDir,
          threadId: thread.threadId,
          courseId: input.courseId,
        },
      }).pipe(Effect.mapError(fail));
    }),
);

const handlers = {
  course_add: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "course_add");
      const service = yield* CourseService.CourseService;
      if (!input.source) {
        // The app numbers sections, so a number the tutor wrote into a title would show twice.
        const sections = input.plan?.flatMap((unit) =>
          unit.sections.map((section) => ({
            ...section,
            title: section.title.replace(/^\s*\d+\.\d+\.?\s+/u, ""),
            section: unit.unit.replace(/^\s*(?:unit\s+\d+[.:]?|\d+[.:])\s+/iu, ""),
          })),
        );
        if (!input.title || !(sections ?? input.units)?.length)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "title and plan (or units) are required when source is omitted",
          });
        const known = input.known ?? [];
        let units: Array<{ title: string; section?: string; needs?: ReadonlyArray<number> }> =
          input.units?.map((title) => ({ title })) ?? [];
        if (sections !== undefined) {
          // Only opening-check answers count: any later card answer would let a plan call taught ideas known.
          const read = yield* readThread(undefined, ["messages", "turnItems"], {
            turnItemTypes: ["dynamic_tool"],
            turnItemStatuses: ["completed"],
          }).pipe(Effect.orElseSucceed(() => undefined));
          const openingCards = (read?.projection.turnItems ?? []).flatMap((item) =>
            item.type === "dynamic_tool" &&
            (item.input as { readonly purpose?: unknown } | null)?.purpose === "opening-check"
              ? [item.id]
              : [],
          );
          const said = (read?.projection.messages ?? []).flatMap((message) => {
            const card = message.role === "user" ? cardAnswerId(message.text) : undefined;
            return card !== undefined &&
              openingCards.some((id) => id === card || id.endsWith(`:native-item:${card}`))
              ? [plainWords(message.text)]
              : [];
          });
          const unproven = known.filter((idea) => {
            const words = plainWords(idea.evidence);
            return words.split(" ").length < 3 || !said.some((text) => text.includes(words));
          });
          const map = yield* Effect.serviceOption(KnowledgeMap.KnowledgeMap);
          const entries = Option.isNone(map)
            ? []
            : yield* map.value.list.pipe(Effect.orElseSucceed(() => []));
          // Practised and shaky topics still get a section (a check card, or teaching again).
          const topics = entries.flatMap((entry) =>
            entry.status === undefined ? [entry.topic] : [],
          );
          const graph = planNeeds(sections, [...topics, ...known.map((idea) => idea.idea)]);
          // Backfill: ideas the learner already passed a card on go into What you know as practised.
          const practised = (input.practised ?? []).map((idea) => ({
            ...idea,
            passed: (read?.projection.messages ?? []).some((message) => {
              const card = message.role === "user" ? cardAnswerId(message.text) : undefined;
              return (
                card !== undefined &&
                (card === idea.card || card.endsWith(`:native-item:${idea.card}`)) &&
                cardPassed(message.text)
              );
            }),
          }));
          const unpassed = practised.filter((idea) => !idea.passed);
          const problems = [
            ...graph.problems,
            ...(unpassed.length > 0
              ? [
                  `practised needs a card the learner passed in this lesson, by the id in their answer's (card …) tag; not found or not passed for: ${unpassed.map((idea) => idea.idea).join(", ")}`,
                ]
              : []),
            ...(unproven.length > 0
              ? [
                  `known needs the learner's own words from an opening-check answer (3+ words, copied) for: ${unproven.map((idea) => idea.idea).join(", ")}; teach those ideas as sections instead`,
                ]
              : []),
          ];
          if (problems.length > 0)
            return yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message: `Plan not saved. ${problems.join(". ")}.${topics.length > 0 ? ` Explained in What you know: ${topics.slice(0, 30).join("; ")}.` : " Nothing in What you know is explained yet."}`,
            });
          for (const idea of practised)
            yield* savePractised(thread.threadId, {
              topic: planTopic(idea.idea),
              explanation: `Passed a card on it before this lesson had a plan`,
              status: "practised",
            });
          units = sections.map((section, index) => ({
            title: section.title,
            section: section.section,
            needs: graph.needs[index]!,
          }));
        }
        const course = yield* service
          .add({
            lessonThreadId: thread.threadId,
            title: input.title,
            units,
            known: sections === undefined ? [] : known,
          })
          .pipe(Effect.mapError(fail));
        return {
          ...course,
          ...(course.kind === "ours" ? { lessonPlan: lessonPlan(course) } : {}),
          message: COURSE_PROGRESS_NOTE,
        };
      }
      const config = yield* ServerConfig.ServerConfig;
      const path = yield* Path.Path;
      // Only PDFs the learner attached: an agent in approval mode must not read host files through this tool.
      let source = input.source;
      if (!/^https?:/i.test(source)) {
        const real = yield* (yield* FileSystem.FileSystem)
          .realPath(source)
          .pipe(Effect.orElseSucceed(() => ""));
        const attachments = yield* (yield* FileSystem.FileSystem)
          .realPath(config.attachmentsDir)
          .pipe(Effect.orElseSucceed(() => config.attachmentsDir));
        if (!real.startsWith(attachments + path.sep))
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "A PDF must be attached to this chat; ask the learner to drop it in.",
          });
        source = real;
      }
      const settings = yield* (yield* ServerSettings.ServerSettingsService).getSettings.pipe(
        Effect.mapError(fail),
      );
      const ingested = yield* ingestCourse(source, {
        ytDlp: settings.courseYtDlp,
        workDir: path.join(config.stateDir, "courses", ".tmp"),
        // The course id comes from the downloaded course, so ingest lines name the lesson only.
        audit: { stateDir: config.stateDir, threadId: thread.threadId, courseId: null },
      }).pipe(Effect.mapError(fail));
      return {
        ...(yield* service
          .add({ lessonThreadId: thread.threadId, ingested })
          .pipe(Effect.mapError(fail))),
        message: COURSE_PROGRESS_NOTE,
      };
    }),
  ),
  course_read: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "course_read");
      const service = yield* CourseService.CourseService;
      const course = yield* getOwnedCourse(service, thread.threadId, input.courseId);
      const cachedConcepts = yield* service.cachedConcepts.pipe(Effect.mapError(fail));
      if (input.unit === undefined) return { ...courseOutline(course), cachedConcepts };
      const at = atSeconds(input.at);
      if (input.at !== undefined && at === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "at must be seconds or a timestamp such as 23:10",
        });
      const unit = yield* service
        .readUnit({ courseId: course.id, unit: input.unit, ...(at === undefined ? {} : { at }) })
        .pipe(Effect.mapError(fail));
      const { course: readCourse, index, unit: details, ...read } = unit;
      const from = readCourse.position?.unit ?? 0;
      const lesson = thread.threadId === readCourse.lessonThreadId;
      const pset = readCourse.position?.pset;
      // While a set is open, a read past the next unit looks up a problem's method (walk r26 phys).
      const lookAhead = lesson && pset !== undefined && input.unit > from + 1;
      const ahead = lesson && input.unit > from && !lookAhead;
      const move = ahead ? yield* planMove(readCourse, input.unit) : {};
      const skipAsk =
        ahead && !isPlan(readCourse)
          ? yield* skippedUnitsProblem(readCourse, from, input.unit)
          : undefined;
      // D141: the learner decides skips, so a refused jump is read-only until they answer.
      const current =
        ahead && skipAsk === undefined && move.problem === undefined
          ? yield* service
              .update({
                courseId: readCourse.id,
                position: yield* stamped(readCourse, {
                  unit: input.unit,
                  ...(at === undefined ? {} : { at }),
                }),
                ...(move.taught === undefined ? {} : { taught: move.taught }),
              })
              .pipe(
                Effect.mapError(fail),
                Effect.tap(() => savePractised(readCourse.lessonThreadId, move.practised)),
              )
          : readCourse;
      // The clip decision happens on this read ("L4 23:10"), so it needs the cache too.
      return {
        courseId: current.id,
        ...(current.position ? { position: current.position } : {}),
        unit: unitLine(current, index),
        ...(current.kind === "ours" ? { number: planNumbers(current.units)[index] } : {}),
        ...movedPlan(readCourse, current),
        ...(details.youtubeId
          ? {
              youtubeId: details.youtubeId,
              video: `https://www.youtube.com/watch?v=${details.youtubeId}`,
            }
          : {}),
        ...read,
        ...(skipAsk !== undefined || move.problem !== undefined
          ? {
              message: `Read only; the position didn't move. Fine for a look-ahead (such as a method a problem needs), but ${skipAsk ?? move.problem}`,
            }
          : lookAhead
            ? {
                message: `Read only; the position stays on problem set ${pset}. If the learner has finished it or moved on, save the new unit with course_update.`,
              }
            : {}),
        cachedConcepts,
      };
    }),
  ),
  course_update: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "course_update");
      if (
        input.unit === undefined &&
        (input.plan !== undefined || input.quiz !== undefined || input.transcript !== undefined)
      )
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "unit is required with plan, quiz or transcript",
        });
      // A bare unit is the tutor moving on, so it saves the position.
      const position =
        input.position ??
        (input.unit !== undefined &&
        input.plan === undefined &&
        input.quiz === undefined &&
        input.transcript === undefined
          ? { unit: input.unit }
          : undefined);
      const service = yield* CourseService.CourseService;
      const course = yield* getOwnedCourse(service, thread.threadId, input.courseId);
      // A side chat's own card answers mustn't move the lesson's plan.
      if (position !== undefined && isPlan(course) && thread.threadId !== course.lessonThreadId)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "Only the lesson moves its plan; answer here, and the lesson moves on once its own card is passed.",
        });
      const move = position === undefined ? {} : yield* planMove(course, position.unit);
      if (move.problem !== undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: move.problem,
        });
      const skipAsk =
        position === undefined || isPlan(course)
          ? undefined
          : yield* skippedUnitsProblem(course, course.position?.unit ?? 0, position.unit);
      if (skipAsk !== undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: skipAsk[0]!.toUpperCase() + skipAsk.slice(1),
        });
      const updated = yield* service
        .update({
          courseId: course.id,
          ...(position ? { position: yield* stamped(course, position) } : {}),
          ...(move.taught === undefined ? {} : { taught: move.taught }),
          ...(input.unit === undefined ? {} : { unit: input.unit }),
          ...(input.plan === undefined ? {} : { plan: input.plan }),
          ...(input.quiz === undefined ? {} : { quiz: input.quiz }),
          ...(input.transcript === undefined ? {} : { transcript: input.transcript }),
          ...(input.pset === undefined ? {} : { pset: input.pset }),
          ...(input.references === undefined ? {} : { references: input.references }),
        })
        .pipe(
          Effect.mapError(fail),
          Effect.tap(() => savePractised(course.lessonThreadId, move.practised)),
        );
      return {
        courseId: updated.id,
        ...(updated.position ? { position: updated.position } : {}),
        ...(input.unit === undefined ? {} : { unit: unitLine(updated, input.unit - 1) }),
        ...movedPlan(course, updated),
        ...(input.pset === undefined
          ? {}
          : { pset: input.pset, referencesSaved: input.references?.length ?? 0 }),
        message: COURSE_PROGRESS_NOTE,
      };
    }),
  ),
  course_prepare: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "course_prepare");
      const service = yield* CourseService.CourseService;
      const course = yield* getOwnedCourse(service, thread.threadId, input.courseId);
      const solutionLeads = normalizeSolutionLeads([...new Set(input.solutionLeads ?? [])]);
      if (solutionLeads === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "solutionLeads must contain at most 10 http(s) URLs",
        });
      if (solutionLeads.length > 10)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "solutionLeads must contain at most 10 http(s) URLs",
        });
      const units = [...new Set(input.units)].sort((a, b) => a - b);
      if (units.length === 0 || units.some((unit) => unit < 1 || unit > course.units.length))
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "units must name one or more course units",
        });
      if (input.solutionLeads !== undefined && solutionLeads.length === 0 && course.problemSets) {
        for (const [index, pset] of course.problemSets.entries()) {
          if (!pset.hasSolution && pset.references === undefined)
            yield* service
              .update({ courseId: course.id, pset: index + 1, references: [] })
              .pipe(Effect.mapError(fail));
        }
      }
      // The prep thread reads the leads from course_problems, so they are saved before it starts.
      if (solutionLeads.length > 0)
        yield* service.update({ courseId: course.id, solutionLeads }).pipe(Effect.mapError(fail));
      const title = `Prep: ${course.title}`;
      const pendingSolutionPsets =
        input.solutionLeads !== undefined
          ? (course.problemSets ?? [])
              .map((pset, index) => ({ pset, number: index + 1 }))
              .filter(({ pset }) => !pset.hasSolution && pset.references === undefined)
          : [];
      // The learner's current pset first, so its reference is in before the first grading.
      const orderedPendingSolutionPsets = pendingSolutionPsets.toSorted(
        (a, b) =>
          Number(b.number === course.position?.pset) - Number(a.number === course.position?.pset),
      );
      const prompt = makePrepBrief({
        courseId: course.id,
        units,
        pendingSolutionPsets: orderedPendingSolutionPsets.map(({ number, pset }) => ({
          number,
          title: pset.title,
        })),
        solutionSearch: solutionLeads.length > 0,
      });
      const clientRequestId = `course-prep:${course.id}:${DateTime.toEpochMillis(yield* DateTime.now)}`;
      // Unattended, so an approval prompt would stall it; it reads third-party scans, so never full access.
      const { limits } = yield* loadCaller();
      const orchestrator = yield* OrchestratorMcpService.OrchestratorMcpService;
      const createPrep = (runtimeMode?: "auto" | "approval-required") =>
        orchestrator.createThreads(scope, {
          clientRequestId,
          threads: [{ title, prompt, ...(runtimeMode ? { runtimeMode } : {}) }],
        });
      const createPrepWithRuntimeMode =
        limits.runtimeMode === "full-access"
          ? createPrep("auto").pipe(
              // Providers without Auto (Pi, Kiro, Muse, Antigravity) get the narrowest mode instead.
              Effect.catchIf(
                (error) => /runtime mode/i.test(error.message),
                () => createPrep("approval-required"),
              ),
            )
          : createPrep();
      const existingPrepThreadId = course.prepThreadIds.at(-1);
      const sentToExisting =
        existingPrepThreadId === undefined
          ? false
          : yield* orchestrator
              .sendToThread(scope, {
                threadId: existingPrepThreadId,
                message: prompt,
                mode: "queue",
                freshContext: true,
                clientRequestId,
              })
              .pipe(
                Effect.as(true),
                // Only a deleted or archived prep thread gets replaced; other failures may have sent.
                Effect.catchIf(
                  (error) =>
                    error.code === "thread_not_found" || error.code === "thread_not_sendable",
                  () => Effect.succeed(false),
                ),
              );
      if (!sentToExisting) {
        const prepThreadId = OrchestratorMcpService.stableThreadId({
          scope,
          requestKey: clientRequestId,
          index: 0,
        });
        // Recorded before the prep turn starts, so its first course_read is already allowed.
        yield* service.recordPrepThread(course.id, prepThreadId).pipe(Effect.mapError(fail));
        yield* createPrepWithRuntimeMode.pipe(Effect.mapError(fail));
      }
      // Stamped once the prep thread exists, so a failed start never shows "Reference still loading."
      if (input.solutionLeads !== undefined)
        yield* service
          .update({
            courseId: course.id,
            solutionSearchedAt: DateTime.formatIso(yield* DateTime.now),
          })
          .pipe(Effect.mapError(fail));
      return {
        started: true,
        units,
        message:
          input.solutionLeads !== undefined
            ? "Solution search started. Now assign the problem set's next problem in this same turn, as course_problems said; don't read or teach another unit first."
            : COURSE_PROGRESS_NOTE,
      };
    }),
  ),
  course_problems: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "course_problems");
      if (input.reveal && input.pset === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "pset is required with reveal",
        });
      if (input.skip && input.pset === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "pset is required with skip",
        });
      const service = yield* CourseService.CourseService;
      const course = yield* getOwnedCourse(service, thread.threadId, input.courseId);
      if (input.unit !== undefined && (input.unit < 1 || input.unit > course.units.length))
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "unit must name a course unit",
        });
      const result = yield* service
        .problems({
          courseId: course.id,
          ...(input.unit === undefined ? {} : { unit: input.unit }),
          ...(input.pset === undefined ? {} : { pset: input.pset }),
          ...(input.reveal === undefined ? {} : { reveal: input.reveal }),
          ...(input.skip === undefined ? {} : { skip: input.skip }),
        })
        .pipe(Effect.mapError(fail));
      if (input.pset !== undefined && thread.threadId === course.lessonThreadId) {
        const position = {
          unit: course.position?.unit ?? 1,
          ...(course.position?.since === undefined ? {} : { since: course.position.since }),
          pset: input.pset,
          ...(input.problem !== undefined
            ? { problem: input.problem }
            : course.position?.pset === input.pset && course.position.problem !== undefined
              ? { problem: course.position.problem }
              : {}),
        };
        yield* service.update({ courseId: course.id, position }).pipe(Effect.mapError(fail));
      }
      // Unvetted solution leads are for the prep thread only.
      const { solutionLeads: _solutionLeads, ...withoutLeads } = result;
      const shown = course.prepThreadIds.includes(thread.threadId) ? result : withoutLeads;
      if (input.skip && thread.threadId === course.lessonThreadId) {
        const projection = yield* readThread(undefined, ["messages"]).pipe(Effect.mapError(fail));
        const closedCardItemId = openLessonCardItemId(projection.projection.messages);
        return closedCardItemId === undefined ? shown : { ...shown, closedCardItemId };
      }
      return shown;
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof CourseToolkit.tools>;
export const layer = McpToolAccess.toLayer(CourseToolkit, handlers);
export const referenceLayer = McpToolAccess.toLayer(CourseReferenceToolkit, {
  course_reference_fetch: courseReferenceFetchHandler,
});
