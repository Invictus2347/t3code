import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { CLIENT_GUARDED_RPC_SCOPES } from "./clientRpcPermissions.ts";
import { FactoryKanbananaBoard, FactoryReadHandoffDraftInput } from "./factory.ts";
import { WS_METHODS, WsRpcGroup } from "./rpc.ts";

const decodeDraftInput = Schema.decodeUnknownExit(FactoryReadHandoffDraftInput);
const decodeBoard = Schema.decodeSync(FactoryKanbananaBoard);

describe("factory contracts", () => {
  it("accepts a session id that is one safe path segment", () => {
    for (const sessionId of ["S-20261207-t3-factory", "session.v2", "a_b"]) {
      expect(decodeDraftInput({ sessionId })._tag).toBe("Success");
    }
  });

  it("rejects session ids that could escape the sessions root", () => {
    for (const sessionId of ["..", ".", "../etc", "a/b", "a\\b", "", " s", "%2e%2e"]) {
      expect(decodeDraftInput({ sessionId })._tag, sessionId).toBe("Failure");
    }
  });

  it("encodes the fail-closed board without an issue list or team", () => {
    const offline = {
      reachable: false,
      teamName: null,
      counts: { backlog: 0, blocked: 0, active: 0, review: 0, done: 0 },
      issues: [],
      error: "Kanbanana is not reachable.",
    };
    expect(decodeBoard(offline)).toEqual(offline);
  });

  // Query atoms carry no client permission guard, so the server alone authorizes these reads.
  it("registers every factory method on the socket without a client guard", () => {
    for (const method of [
      WS_METHODS.factoryKanbananaHealth,
      WS_METHODS.factoryKanbananaBoard,
      WS_METHODS.factoryReadHandoffDraft,
    ]) {
      expect(WsRpcGroup.requests.has(method)).toBe(true);
      expect(Object.hasOwn(CLIENT_GUARDED_RPC_SCOPES, method)).toBe(false);
    }
  });
});
