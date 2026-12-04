import {
  BotError,
  type BotFileEntry,
  type BotFileScope,
  type BotId,
  type BotListFilesInput,
  type BotReadFileInput,
  type BotWriteFileInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";

const MAX_TOPIC_FILES = 50;
const invalid = () => new BotError({ reason: "invalid-file" });
const fromStorage = Effect.mapError((cause: unknown) => new BotError({ reason: "storage", cause }));
export const isSafeBotDirectoryId = (id: string) =>
  /^[a-z0-9_-]{1,100}$/u.test(id) && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/u.test(id);

export const BOT_MEMORY_REVISIONS_DIRECTORY = ".memory-revisions";
const LEGACY_REVISIONS_DIRECTORY = "memory-revisions";
const isBotRevisionDirectoryName = (name: string | undefined) =>
  name?.toLowerCase() === BOT_MEMORY_REVISIONS_DIRECTORY ||
  name?.toLowerCase() === LEGACY_REVISIONS_DIRECTORY;

export const isBotRevisionPath = (path: Path.Path, botsRoot: string, target: string) => {
  const relative = path.relative(botsRoot, target);
  const [id, directory] = relative.split(path.sep);
  return (
    !path.isAbsolute(relative) &&
    id !== undefined &&
    isSafeBotDirectoryId(id) &&
    isBotRevisionDirectoryName(directory)
  );
};

const workspaceSegment = (segment: string) =>
  validSegment(segment) && !segment.toLowerCase().endsWith(".tmp");

const validSegment = (segment: string) =>
  segment.length > 0 &&
  Buffer.byteLength(segment) <= 255 &&
  segment.trim() === segment &&
  !segment.startsWith(".") &&
  !segment.endsWith(".") &&
  !/[<>:"\\|?*\p{Cc}]/u.test(segment) &&
  !/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/iu.test(segment);

export const readBotText = Effect.fn("BotFiles.readText")(function* (
  fs: FileSystem.FileSystem,
  full: string,
  info: FileSystem.File.Info,
  limit: number,
  tooLarge: BotError,
) {
  if (info.size > BigInt(limit)) return yield* tooLarge;
  const bytes = yield* Effect.scoped(
    Effect.gen(function* () {
      const file = yield* fs.open(full, { flag: "r", noFollow: true }).pipe(fromStorage);
      const opened = yield* file.stat.pipe(fromStorage);
      if (
        opened.type !== "File" ||
        opened.dev !== info.dev ||
        Option.getOrNull(opened.ino) !== Option.getOrNull(info.ino)
      ) {
        return yield* invalid();
      }
      const buffer = new Uint8Array(limit + 1);
      let offset = 0;
      while (offset < buffer.length) {
        const read = yield* file.read(buffer.subarray(offset)).pipe(fromStorage);
        if (read === 0) break;
        offset += read;
      }
      if (offset > limit) return yield* tooLarge;
      return buffer.subarray(0, offset);
    }),
  );
  const content = yield* Effect.try({
    try: () => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
    catch: invalid,
  });
  if (content.includes("\0")) return yield* invalid();
  return content;
});

export function makeBotFiles(
  fs: FileSystem.FileSystem,
  path: Path.Path,
  botsDir: string,
  atomicWrite: (file: string, content: string) => Effect.Effect<void, BotError>,
) {
  const inspect = (file: string) =>
    fs.lstat(file).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed(null),
      ),
      fromStorage,
    );
  const inside = (root: string, file: string) => {
    const relative = path.relative(root, file);
    return relative !== "" && !path.isAbsolute(relative) && relative.split(path.sep)[0] !== "..";
  };
  const directory = Effect.fn("BotFiles.directory")(function* (
    parent: string,
    name: string,
    create: boolean,
  ) {
    const full = path.join(parent, name);
    const info = yield* inspect(full);
    if (info === null && !create) return null;
    if (info === null) yield* fs.makeDirectory(full, { mode: 0o700 }).pipe(fromStorage);
    if ((yield* inspect(full))?.type !== "Directory") return yield* invalid();
    const real = yield* fs.realPath(full).pipe(fromStorage);
    if (!inside(parent, real)) return yield* invalid();
    return real;
  });
  const botRoot = Effect.fn("BotFiles.botRoot")(function* (botId: BotId, create: boolean) {
    if (create)
      yield* fs.makeDirectory(botsDir, { recursive: true, mode: 0o700 }).pipe(fromStorage);
    const info = yield* inspect(botsDir);
    if (info === null) return null;
    if (info.type !== "Directory") return yield* invalid();
    const root = yield* fs.realPath(botsDir).pipe(fromStorage);
    return yield* directory(root, botId, create);
  });
  const revisionDirectory = Effect.fn("BotFiles.revisionDirectory")(function* (
    root: string,
    create: boolean,
  ) {
    const existing = yield* directory(root, BOT_MEMORY_REVISIONS_DIRECTORY, false);
    if (existing !== null) return existing;
    const legacy = yield* directory(root, LEGACY_REVISIONS_DIRECTORY, false);
    if (legacy !== null) {
      yield* fs.rename(legacy, path.join(root, BOT_MEMORY_REVISIONS_DIRECTORY)).pipe(fromStorage);
    }
    return yield* directory(root, BOT_MEMORY_REVISIONS_DIRECTORY, create);
  });
  const ensure = Effect.fn("BotFiles.ensure")(function* (botId: BotId) {
    const root = (yield* botRoot(botId, true))!;
    yield* directory(root, "memory", true);
    yield* revisionDirectory(root, false);
    return root;
  });
  const resolve = Effect.fn("BotFiles.resolve")(function* (
    botId: BotId,
    scope: BotFileScope,
    segments: ReadonlyArray<string>,
    create: boolean,
  ) {
    const root = yield* botRoot(botId, create);
    if (root === null) return null;
    let current = scope === "files" ? root : yield* directory(root, "memory", create);
    for (const segment of segments) {
      if (current === null) break;
      current = yield* directory(current, segment, create);
    }
    return current;
  });
  const segmentsOf = (relativePath: string, scope: BotFileScope) => {
    const segments = relativePath.split("/");
    return relativePath.length <= 1024 &&
      (scope === "files"
        ? !isBotRevisionDirectoryName(segments[0]) && segments.every(workspaceSegment)
        : segments.every(validSegment))
      ? Effect.succeed(segments)
      : Effect.fail(invalid());
  };
  const entry = (
    scope: BotFileScope,
    relativePath: string,
    name: string,
    info: FileSystem.File.Info,
  ): BotFileEntry => ({
    scope,
    relativePath,
    name,
    isDirectory: info.type === "Directory",
    bytes: info.type === "Directory" ? 0 : Number(info.size),
    updatedAt: Option.getOrElse(
      Option.map(info.mtime, (value) => value.toISOString()),
      () => "1970-01-01T00:00:00.000Z",
    ),
  });

  const list = Effect.fn("BotFiles.list")(function* ({
    botId,
    scope = "files",
    subpath,
  }: BotListFilesInput) {
    const segments = !subpath ? [] : yield* segmentsOf(subpath, scope);
    if (scope === "memory" && segments.length > 0) return yield* invalid();
    const root = yield* resolve(botId, scope, segments, false);
    if (root === null) {
      if (segments.length > 0) return yield* new BotError({ reason: "file-not-found" });
      return [];
    }
    const names = (yield* fs.readDirectory(root).pipe(fromStorage)).filter((name) =>
      scope === "memory"
        ? validSegment(name) && name.endsWith(".md")
        : workspaceSegment(name) && (segments.length > 0 || !isBotRevisionDirectoryName(name)),
    );
    const entries = yield* Effect.forEach(
      names,
      (name) =>
        inspect(path.join(root, name)).pipe(
          Effect.map((info) =>
            info !== null &&
            (info.type === "File" || (scope === "files" && info.type === "Directory"))
              ? [entry(scope, [...segments, name].join("/"), name, info)]
              : [],
          ),
        ),
      { concurrency: 8 },
    );
    return entries
      .flat()
      .sort(
        (a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name),
      );
  });

  const target = Effect.fn("BotFiles.target")(function* (
    { botId, scope, relativePath }: BotReadFileInput,
    create: boolean,
  ) {
    const segments = yield* segmentsOf(relativePath, scope);
    const name = segments.at(-1)!;
    if (scope === "memory" && (segments.length !== 1 || !name.endsWith(".md")))
      return yield* invalid();
    const parent = yield* resolve(botId, scope, segments.slice(0, -1), create);
    if (parent === null) return yield* new BotError({ reason: "file-not-found" });
    const full = path.join(parent, name);
    const info = yield* inspect(full);
    if (
      info !== null &&
      (info.type !== "File" || !inside(parent, yield* fs.realPath(full).pipe(fromStorage)))
    ) {
      return yield* invalid();
    }
    return { full, info, name };
  });
  const isMarkdownDocument = ({ scope, relativePath }: BotReadFileInput) =>
    scope === "memory" || /^(?:SOUL|MEMORY)\.md$/iu.test(relativePath);
  const sizeLimit = (input: BotReadFileInput) => (isMarkdownDocument(input) ? 32 : 256) * 1024;
  const sizeError = (input: BotReadFileInput) =>
    new BotError({ reason: isMarkdownDocument(input) ? "too-large" : "file-too-large" });

  const read = Effect.fn("BotFiles.read")(function* (input: BotReadFileInput) {
    const { full, info, name } = yield* target(input, false);
    if (info === null) return yield* new BotError({ reason: "file-not-found" });
    const content = yield* readBotText(fs, full, info, sizeLimit(input), sizeError(input));
    return { entry: entry(input.scope, input.relativePath, name, info), content };
  });
  const write = Effect.fn("BotFiles.write")(function* (
    input: BotWriteFileInput,
    options?: {
      readonly createOnly?: boolean;
      readonly persist?: (content: string) => Effect.Effect<void, BotError>;
    },
  ) {
    if (Buffer.byteLength(input.content) > sizeLimit(input)) return yield* sizeError(input);
    if (input.content.includes("\0")) return yield* invalid();
    const { full, info, name } = yield* target(input, true);
    if (options?.createOnly && info !== null) return yield* invalid();
    if (input.scope === "memory" && info === null) {
      const files = yield* list({ botId: input.botId, scope: "memory" });
      if (files.length >= MAX_TOPIC_FILES)
        return yield* new BotError({ reason: "memory-file-limit" });
    }
    yield* options?.persist?.(input.content) ?? atomicWrite(full, input.content);
    const updated = yield* fs.lstat(full).pipe(fromStorage);
    return { entry: entry(input.scope, input.relativePath, name, updated) };
  });
  const remove = Effect.fn("BotFiles.remove")(function* (input: BotReadFileInput) {
    if (
      input.scope === "files" &&
      (isMarkdownDocument(input) || /^memory$/iu.test(input.relativePath))
    )
      return yield* invalid();
    const { full, info } = yield* target(input, false);
    if (info === null) return yield* new BotError({ reason: "file-not-found" });
    yield* fs.remove(full).pipe(fromStorage);
    return { relativePath: input.relativePath };
  });
  const revisions = Effect.fn("BotFiles.revisions")(function* (botId: BotId, create: boolean) {
    const root = yield* botRoot(botId, create);
    return root === null ? null : yield* revisionDirectory(root, create);
  });
  return { botRoot, ensure, list, read, write, remove, revisions };
}
