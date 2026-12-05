import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";

import * as DesktopPreReadyFileSystem from "./DesktopPreReadyFileSystem.ts";
import * as DesktopUserData from "./DesktopUserData.ts";
import { migrateDesktopRename } from "./DesktopRenameMigration.ts";

it.layer(NodeServices.layer)("DesktopPreReadyFileSystem", (it) => {
  it.effect("runs both rename migrations with the pre-ready filesystem", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-pre-ready-migration-" });
      yield* fs.makeDirectory(`${root}/.t3-learn/userdata`, { recursive: true });
      yield* fs.makeDirectory(`${root}/t3learn`, { recursive: true });
      const migration = yield* migrateDesktopRename({
        homeDirectory: root,
        explicitHome: Option.none(),
      }).pipe(Effect.provideService(FileSystem.FileSystem, DesktopPreReadyFileSystem.make));
      const userData = yield* DesktopUserData.resolveUserDataPath({
        appDataDirectory: root,
        isDevelopment: false,
        platform: "linux",
      }).pipe(Effect.provideService(FileSystem.FileSystem, DesktopPreReadyFileSystem.make));
      assert.equal(migration.homePath, `${root}/.ominax`);
      assert.equal(userData, `${root}/ominax`);
      assert.equal(yield* fs.readLink(`${root}/.t3-learn`), `${root}/.ominax`);
      assert.equal(yield* fs.readLink(`${root}/t3learn`), `${root}/ominax`);
    }),
  );
});
