import * as NodeServices from "@effect/platform-node/NodeServices";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as KnowledgeMap from "./knowledgeMap.ts";

const threadId = ThreadId.make("thread-1");

const withMap = <A, E>(
  body: (
    map: KnowledgeMap.KnowledgeMap["Service"],
    file: string,
  ) => Effect.Effect<A, E, FileSystem.FileSystem>,
  existing?: string,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped();
    const file = (yield* Path.Path).join(dir, "knowledge.json");
    if (existing !== undefined) yield* fs.writeFileString(file, existing);
    return yield* body(yield* KnowledgeMap.make(dir), file);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

describe("KnowledgeMap", () => {
  it.effect("marking a topic again replaces it, whatever its case and spacing", () =>
    withMap((map) =>
      Effect.gen(function* () {
        yield* map.markDone({ topic: "Set  theory", explanation: "first", threadId });
        yield* map.markDone({ topic: "set theory", explanation: "second", threadId });
        const entries = yield* map.list;
        assert.deepStrictEqual(
          entries.map((entry) => entry.explanation),
          ["second"],
        );
      }),
    ),
  );

  it.effect(
    "a passed plan card saves practised; an explain-back outranks it, a later miss doesn't",
    () =>
      withMap((map) =>
        Effect.gen(function* () {
          const practise = (topic: string, status: "practised" | "shaky") =>
            map.practise({ topic, explanation: "passed a card", threadId, status });
          yield* practise("Vectors", "practised");
          yield* map.markDone({ topic: "Frames", explanation: "own words", threadId });
          yield* practise("frames", "practised");
          assert.deepStrictEqual(
            (yield* map.list).map(({ topic, status }) => [topic, status]),
            [
              ["Frames", undefined],
              ["Vectors", "practised"],
            ],
          );
          yield* practise("Frames", "shaky");
          yield* map.markDone({ topic: "vectors", explanation: "own words", threadId });
          const entries = yield* map.list;
          assert.deepStrictEqual(
            entries.map(({ topic, status, explanation }) => [topic, status, explanation]),
            [
              ["vectors", undefined, "own words"],
              ["Frames", "shaky", "own words"],
            ],
          );
        }),
      ),
  );

  it.effect("remove deletes a topic and ignores one that isn't there", () =>
    withMap((map) =>
      Effect.gen(function* () {
        yield* map.markDone({ topic: "Combinatorics", explanation: "words", threadId });
        assert.lengthOf(yield* map.remove("combinatorics"), 0);
        assert.lengthOf(yield* map.remove("missing"), 0);
      }),
    ),
  );

  it.effect("a corrupt file fails the save and keeps its bytes", () =>
    withMap(
      (map, file) =>
        Effect.gen(function* () {
          const failure = yield* map
            .markDone({ topic: "Combinatorics", explanation: "words", threadId })
            .pipe(Effect.flip);
          assert.strictEqual(failure._tag, "KnowledgeMapError");
          assert.strictEqual(
            yield* (yield* FileSystem.FileSystem).readFileString(file),
            "not json",
          );
        }),
      "not json",
    ),
  );
});
