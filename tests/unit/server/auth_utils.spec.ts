import { describe, expect, it } from "vitest";
import {
  getEffectiveServerRole,
  hasServerRole,
  type AuthUser,
} from "#shared/components/auth";
import { hashPassword, verifyPassword } from "#server/utils/password.ts";
import { FailureRateLimiter } from "#server/utils/rate_limit.ts";
import { hashToken, parseCookieHeader } from "#server/utils/auth.ts";

const user = (overrides: Partial<AuthUser>): AuthUser => ({
  id: "u",
  username: "u",
  role: "user",
  serverRoles: {},
  ...overrides,
});

describe("password hashing", () => {
  it("verifies the right password only and salts hashes", async () => {
    const hash = await hashPassword("correct horse");
    expect(hash).not.toContain("correct horse");
    expect(await verifyPassword("correct horse", hash)).toBe(true);
    expect(await verifyPassword("wrong", hash)).toBe(false);
    expect(await hashPassword("correct horse")).not.toBe(hash);
  });

  it("rejects malformed hashes", async () => {
    expect(await verifyPassword("x", "plain")).toBe(false);
    expect(await verifyPassword("x", "bcrypt$a$b")).toBe(false);
  });
});

describe("failure rate limiter", () => {
  it("blocks after too many failures and recovers after the window", () => {
    let now = 0;
    const limiter = new FailureRateLimiter(2, 1000, () => now);
    limiter.fail("ip");
    expect(limiter.isLimited("ip")).toBe(false);
    limiter.fail("ip");
    expect(limiter.isLimited("ip")).toBe(true);
    expect(limiter.isLimited("other")).toBe(false);
    now = 1001;
    expect(limiter.isLimited("ip")).toBe(false);
    limiter.fail("ip");
    limiter.reset("ip");
    limiter.fail("ip");
    expect(limiter.isLimited("ip")).toBe(false);
  });
});

describe("server roles", () => {
  it("orders roles so higher ones imply lower ones", () => {
    const operator = user({ serverRoles: { a: "operator" } });
    expect(hasServerRole(operator, "a", "viewer")).toBe(true);
    expect(hasServerRole(operator, "a", "operator")).toBe(true);
    expect(hasServerRole(operator, "a", "manager")).toBe(false);
    expect(hasServerRole(operator, "b", "viewer")).toBe(false);
  });

  it("gives admins the highest role everywhere and users nothing by default", () => {
    expect(getEffectiveServerRole(user({ role: "admin" }), "any")).toBe(
      "manager",
    );
    expect(getEffectiveServerRole(user({}), "any")).toBeNull();
    expect(getEffectiveServerRole(user({}), "constructor")).toBeNull();
  });
});

describe("session tokens and cookies", () => {
  it("hashes tokens deterministically", () => {
    expect(hashToken("a")).toBe(hashToken("a"));
    expect(hashToken("a")).not.toBe(hashToken("b"));
  });

  it("parses cookie headers", () => {
    expect(
      parseCookieHeader(
        "a=1; blockcluster_session=tok%20en",
        "blockcluster_session",
      ),
    ).toBe("tok en");
    expect(parseCookieHeader("a=1", "blockcluster_session")).toBeUndefined();
    expect(parseCookieHeader(undefined, "x")).toBeUndefined();
    expect(parseCookieHeader("x=%E0%A4%A", "x")).toBeUndefined();
  });
});
