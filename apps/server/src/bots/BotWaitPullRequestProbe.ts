import { BotError, SourceControlProviderKind } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { ServerConfig } from "../config.ts";
import * as PullRequestProviderRegistry from "../pullRequest/PullRequestProviderRegistry.ts";

export const Snapshot = Schema.Struct({
  state: Schema.Literals(["open", "closed", "merged"]),
  headSha: Schema.NullOr(Schema.String),
  checksState: Schema.Literals(["pending", "passed", "failed", "none"]),
  mergeable: Schema.NullOr(Schema.Boolean),
  commentCount: Schema.Number,
  reviewCount: Schema.Number,
});

export class BotWaitPullRequestProbe extends Context.Service<
  BotWaitPullRequestProbe,
  {
    readonly probe: (input: {
      readonly owner: string;
      readonly repo: string;
      readonly number: number;
    }) => Effect.Effect<typeof Snapshot.Type, BotError>;
  }
>()("t3/bots/BotWaitPullRequestProbe") {}

const make = Effect.gen(function* () {
  const providers = yield* PullRequestProviderRegistry.PullRequestProviderRegistry;
  const { cwd } = yield* ServerConfig;
  const provider = providers.get(SourceControlProviderKind.make("github"));
  const probe: BotWaitPullRequestProbe["Service"]["probe"] = Effect.fn(
    "BotWaitPullRequestProbe.probe",
  )(function* ({ owner, repo, number }) {
    const fingerprintFor = provider?.getChangeRequestWatchFingerprint;
    if (fingerprintFor === undefined || !provider?.withVerifiedCredential) {
      return yield* new BotError({ reason: "pr-unavailable" });
    }
    const input = { cwd, host: "github.com", repository: `${owner}/${repo}`, number };
    const { detail, fingerprint } = yield* provider
      .withVerifiedCredential(input, () =>
        Effect.all(
          {
            detail: provider.getChangeRequest(input),
            fingerprint: fingerprintFor(input),
          },
          { concurrency: 2 },
        ),
      )
      .pipe(Effect.mapError((cause) => new BotError({ reason: "pr-unavailable", cause })));
    if (fingerprint?.commentCount === undefined || fingerprint.reviewCount === undefined) {
      return yield* new BotError({ reason: "pr-unavailable" });
    }
    return Snapshot.make({
      state: detail.state,
      headSha: detail.headSha ?? null,
      checksState:
        detail.checksState === "passing"
          ? "passed"
          : detail.checksState === "failing"
            ? "failed"
            : (detail.checksState ?? "none"),
      mergeable: detail.mergeability === "unknown" ? null : detail.mergeability === "mergeable",
      commentCount: fingerprint.commentCount,
      reviewCount: fingerprint.reviewCount,
    });
  });
  return BotWaitPullRequestProbe.of({ probe });
});

export const layer = Layer.effect(BotWaitPullRequestProbe, make);
