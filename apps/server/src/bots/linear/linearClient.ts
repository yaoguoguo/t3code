import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

class LinearApiError extends Schema.TaggedError<LinearApiError>()("LinearApiError", {
  operation: Schema.Literals(["verify the connection", "fetch the issue", "create the comment"]),
  status: Schema.optionalKey(Schema.Number),
}) {
  override get message() {
    return `Linear could not ${this.operation}${this.status === undefined ? "" : ` (HTTP ${this.status})`}.`;
  }
}

const Viewer = Schema.Struct({
  viewer: Schema.Struct({ id: Schema.String, name: Schema.String, email: Schema.String }),
  organization: Schema.Struct({ name: Schema.String }),
});
const Issue = Schema.Struct({
  id: Schema.String,
  identifier: Schema.String,
  title: Schema.String,
  description: Schema.NullOr(Schema.String),
  url: Schema.String,
  state: Schema.NullOr(Schema.Struct({ name: Schema.String })),
  team: Schema.Struct({ key: Schema.String, name: Schema.String }),
  labels: Schema.Struct({
    nodes: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
  }),
  assignee: Schema.NullOr(Schema.Struct({ id: Schema.String, name: Schema.String })),
});
const IssueResponse = Schema.Struct({ issue: Schema.NullOr(Issue) });
const CommentResponse = Schema.Struct({
  commentCreate: Schema.Struct({
    success: Schema.Literal(true),
    comment: Schema.Struct({ id: Schema.String, url: Schema.String }),
  }),
});
type Identity = {
  readonly viewerId: string;
  readonly viewerName: string;
  readonly viewerEmail: string;
  readonly orgName: string;
};

export class LinearBotApiClient extends Context.Service<
  LinearBotApiClient,
  {
    readonly testConnection: (apiKey: string) => Effect.Effect<Identity, LinearApiError>;
    readonly fetchIssue: (
      apiKey: string,
      issueId: string,
    ) => Effect.Effect<typeof Issue.Type | null, LinearApiError>;
    readonly createComment: (
      apiKey: string,
      issueId: string,
      body: string,
    ) => Effect.Effect<{ readonly commentId: string; readonly url: string }, LinearApiError>;
  }
>()("t3/bots/linear/linearClient/LinearBotApiClient") {}

const decodeEnvelope = Schema.decodeUnknownEffect(Schema.Struct({ data: Schema.Unknown }));

const make = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;
  const request = Effect.fn("LinearBotApiClient.request")(function* <
    S extends Schema.Decoder<unknown>,
  >(
    apiKey: string,
    operation: LinearApiError["operation"],
    schema: S,
    query: string,
    variables?: Readonly<Record<string, string>>,
  ): Effect.fn.Return<S["Type"], LinearApiError, S["DecodingServices"]> {
    const outbound = HttpClientRequest.post("https://api.linear.app/graphql").pipe(
      HttpClientRequest.setHeader("authorization", apiKey),
      HttpClientRequest.bodyJsonUnsafe({ query, variables }),
    );
    const { status, json } = yield* Effect.gen(function* () {
      const response = yield* http.execute(outbound);
      const json = response.status === 200 ? yield* response.json : undefined;
      return { status: response.status, json };
    }).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.timeout("8 seconds"),
      Effect.interruptible,
      Effect.mapError(() => new LinearApiError({ operation })),
    );
    if (status !== 200) return yield* new LinearApiError({ operation, status });
    return yield* decodeEnvelope(json).pipe(
      Effect.flatMap(({ data }) => Schema.decodeUnknownEffect(schema)(data)),
      Effect.mapError(() => new LinearApiError({ operation })),
    );
  });

  return LinearBotApiClient.of({
    testConnection: Effect.fn("LinearBotApiClient.testConnection")(function* (apiKey) {
      const { viewer, organization } = yield* request(
        apiKey,
        "verify the connection",
        Viewer,
        "query { viewer { id name email } organization { name } }",
      );
      return {
        viewerId: viewer.id,
        viewerName: viewer.name,
        viewerEmail: viewer.email,
        orgName: organization.name,
      };
    }),
    fetchIssue: Effect.fn("LinearBotApiClient.fetchIssue")(function* (apiKey, issueId) {
      const { issue } = yield* request(
        apiKey,
        "fetch the issue",
        IssueResponse,
        "query ($id: String!) { issue(id: $id) { id identifier title description url state { name } team { key name } labels { nodes { id name } } assignee { id name } } }",
        { id: issueId },
      );
      return issue;
    }),
    createComment: Effect.fn("LinearBotApiClient.createComment")(function* (apiKey, issueId, body) {
      const {
        commentCreate: { comment },
      } = yield* request(
        apiKey,
        "create the comment",
        CommentResponse,
        "mutation ($issueId: String!, $body: String!) { commentCreate(input: { issueId: $issueId, body: $body }) { success comment { id url } } }",
        { issueId, body },
      );
      return { commentId: comment.id, url: comment.url };
    }),
  });
});

export const layer = Layer.effect(LinearBotApiClient, make);
