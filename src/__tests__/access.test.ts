import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import worker from "../worker/index";

vi.mock("cloudflare:workers", () => ({ WorkflowEntrypoint: class {} }));

const env = { ACCESS_TEAM_DOMAIN: "example.cloudflareaccess.com", ACCESS_AUD: "app" };
const issuer = "https://" + env.ACCESS_TEAM_DOMAIN;
const pair = await generateKeyPair("RS256");

beforeAll(async () => {
  const key = await exportJWK(pair.publicKey);
  vi.stubGlobal("fetch", async (url: string) => {
    expect(String(url)).toBe(issuer + "/cdn-cgi/access/certs");
    return Response.json({ keys: [{ ...key, kid: "test" }] });
  });
});
afterAll(() => vi.unstubAllGlobals());

function sign(aud = "app", iss = issuer, exp = "5m", key = pair.privateKey) {
  return new SignJWT({})
    .setProtectedHeader({ alg: "RS256", kid: "test" })
    .setIssuer(iss)
    .setAudience(aud)
    .setExpirationTime(exp)
    .sign(key);
}

function request(path: string, token?: string) {
  return new Request("https://rag.example.com" + path, {
    method: path === "/reindex-jobs" ? "POST" : "GET",
    headers: token ? { "Cf-Access-Jwt-Assertion": token } : { Authorization: "Bearer opaque" },
  });
}

test("only health is available without Access configuration", async () => {
  expect((await worker.fetch(request("/health"), {})).status).toBe(200);
  expect((await worker.fetch(request("/mcp"), {})).status).toBe(503);
});

test.each(["/mcp", "/sources", "/sources/id/reindex", "/reindex-jobs", "/reindex-jobs/id"])(
  "rejects direct bearer requests to %s",
  async (path) => {
    expect((await worker.fetch(request(path), env)).status).toBe(401);
  },
);

test("rejects incorrect audience, issuer, expiry and signature", async () => {
  const other = await generateKeyPair("RS256");
  for (const token of [
    await sign("other"),
    await sign("app", "https://other.cloudflareaccess.com"),
    await sign("app", issuer, "1s ago"),
    await sign("app", issuer, "5m", other.privateKey),
  ]) {
    expect((await worker.fetch(request("/reindex-jobs", token), env)).status).toBe(401);
  }
});

test("a valid Access assertion reaches the management handler", async () => {
  const result = await worker.fetch(request("/reindex-jobs", await sign()), env);
  expect(await result.json()).toMatchObject({ reason: "workflow_missing" });
});

test("a valid Access assertion allows MCP tools/list", async () => {
  const result = await worker.fetch(
    new Request("https://rag.example.com/mcp", {
      method: "POST",
      headers: {
        "Cf-Access-Jwt-Assertion": await sign(),
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    }),
    env,
  );
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({
    result: { tools: expect.arrayContaining([expect.objectContaining({ name: "notion_search" })]) },
  });
});
