import { assert, it } from "@effect/vitest";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../config.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as KnownWorkspaces from "./KnownWorkspaces.ts";
import * as WorkspaceEntries from "./WorkspaceEntries.ts";
import * as WorkspaceFileSystem from "./WorkspaceFileSystem.ts";
import * as WorkspacePaths from "./WorkspacePaths.ts";

const layer = WorkspaceFileSystem.layer.pipe(
  Layer.provideMerge(KnownWorkspaces.layer),
  Layer.provideMerge(WorkspaceEntries.layer),
  Layer.provide(WorkspacePaths.layer),
  Layer.provide(
    Layer.mergeAll(
      ServerSettings.layerTest(),
      Layer.mock(ProjectStore.ProjectStoreV2)({ listShells: () => Effect.succeed([]) }),
      Layer.mock(GitVcsDriver.GitVcsDriver)({}),
    ),
  ),
  Layer.provideMerge(
    Layer.mergeAll(
      ServerConfig.layerTest(process.cwd(), { prefix: "bot-workspace-test-" }),
      Sqlite.layerMemory,
    ),
  ),
  Layer.provideMerge(NodeServices.layer),
);

it.layer(layer)("KnownWorkspaces", (it) => {
  it.effect("grants workspace operations only inside a registered Bot Home", () =>
    Effect.gen(function* () {
      const workspaces = yield* KnownWorkspaces.KnownWorkspaces;
      const entries = yield* WorkspaceEntries.WorkspaceEntries;
      const files = yield* WorkspaceFileSystem.WorkspaceFileSystem;
      const { botsDir } = yield* ServerConfig;
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO bots (id, name, slug, created_at, updated_at)
        VALUES ('guide', 'Guide', 'guide', '', ''), ('missing', 'Missing', 'missing', '', '')
      `;
      const home = path.join(botsDir, "guide");
      const revisions = path.join(botsDir, "guide", "memory-revisions");
      const snapshots = path.join(home, ".memory-revisions");
      const memory = path.join(home, "memory");
      const unregistered = path.join(botsDir, "unregistered");
      for (const directory of [memory, revisions, snapshots, unregistered]) {
        yield* fs.makeDirectory(directory, { recursive: true });
      }
      const soul = path.join(home, "SOUL.md");
      yield* fs.writeFileString(soul, "");
      yield* fs.writeFileString(path.join(home, "MEMORY.md"), "");
      yield* fs.writeFileString(path.join(snapshots, "private.md"), "matching text");
      yield* fs.writeFileString(path.join(revisions, "legacy-private.md"), "matching text");
      yield* fs.writeFileString(path.join(home, "private-draft.md"), "matching text");
      const root = yield* fs.realPath(botsDir);
      assert.isTrue(yield* workspaces.contains(yield* fs.realPath(home)));
      assert.isTrue(yield* workspaces.contains(yield* fs.realPath(soul)));
      for (const candidate of [
        root,
        path.join(root, "guide", "absent"),
        yield* fs.realPath(revisions),
        yield* fs.realPath(snapshots),
        yield* fs.realPath(path.join(snapshots, "private.md")),
        yield* fs.realPath(unregistered),
        path.join(root, "missing"),
      ]) {
        assert.isFalse(yield* workspaces.contains(candidate), candidate);
      }
      assert.sameDeepMembers(
        [...(yield* entries.list({ cwd: home, directoryPath: "" })).entries],
        [
          { path: "SOUL.md", kind: "file" },
          { path: "MEMORY.md", kind: "file" },
          { path: "memory", kind: "directory" },
          { path: "private-draft.md", kind: "file" },
        ],
      );
      const search = yield* entries.search({
        cwd: home,
        query: "private",
        limit: 20,
        kind: "file",
      });
      assert.deepEqual(
        search.entries.map(({ path }) => path),
        ["private-draft.md"],
      );
      const contents = yield* entries.searchContents({
        cwd: home,
        query: "matching text",
        limit: 20,
        caseSensitive: true,
        useRegex: false,
        wholeWord: false,
      });
      assert.deepEqual(
        contents.matches.map(({ path }) => path),
        ["private-draft.md"],
      );
      yield* Effect.flip(entries.list({ cwd: home, directoryPath: ".memory-revisions" }));
      yield* Effect.flip(
        files.readFile({ cwd: home, relativePath: ".memory-revisions/private.md" }),
      );
      yield* Effect.flip(
        files.writeFile({
          cwd: home,
          relativePath: "memory-revisions/new.md",
          contents: "Blocked",
        }),
      );
      const topic = path.join(memory, "topic.md");
      yield* fs.writeFileString(topic, "");
      assert.isTrue(yield* workspaces.contains(yield* fs.realPath(topic)));
      if (symlinksSupported) {
        const outside = yield* fs.makeTempDirectoryScoped();
        yield* fs.symlink(outside, path.join(home, "escape"));
        yield* fs.symlink(home, path.join(botsDir, "missing"));
        yield* Effect.flip(workspaces.assertContains(path.join(home, "escape")));
        yield* Effect.flip(workspaces.assertContains(path.join(botsDir, "missing")));
      }
      const note = { cwd: home, relativePath: "notes/draft.md" };
      yield* files.writeFile({ ...note, contents: "Draft" });
      yield* files.writeFile({ ...note, contents: "Updated draft" });
      assert.equal((yield* files.readFile(note)).contents, "Updated draft");
      assert.isTrue(yield* workspaces.contains(yield* fs.realPath(path.join(home, "notes"))));
    }),
  );
});
