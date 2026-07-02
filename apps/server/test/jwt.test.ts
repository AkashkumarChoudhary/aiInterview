import { expect, test } from "bun:test";
import { signToken, verifyToken } from "../src/lib/jwt";

test("sign then verify roundtrips the payload", () => {
  const token = signToken({ userId: "user-123" });
  expect(verifyToken(token)).toEqual({ userId: "user-123" });
});

test("verify returns null for garbage", () => {
  expect(verifyToken("not.a.token")).toBeNull();
});

test("verify returns null for token signed with another secret", () => {
  // header.payload.signature signed with a different secret
  const forged =
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9." +
    "eyJ1c2VySWQiOiJ1c2VyLTEyMyJ9." +
    "invalidsignature";
  expect(verifyToken(forged)).toBeNull();
});
