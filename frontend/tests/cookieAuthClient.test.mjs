import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const source = readFileSync(new URL("../src/api/client.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;

function createClient() {
  const removed = [];
  const retried = [];
  const pending = [];
  const posts = [];
  let responseError;
  const api = (config) => {
    retried.push(config);
    return Promise.resolve({ config });
  };
  api.post = async (url, body) => { posts.push({ url, body }); };
  api.interceptors = {
    request: { use() {} },
    response: { use(_success, failure) { responseError = failure; } },
  };
  const refreshClient = {
    post() {
      return new Promise((resolve, reject) => pending.push({ resolve, reject }));
    },
  };
  let count = 0;
  const axios = {
    create: () => count++ === 0 ? api : refreshClient,
    isAxiosError: (error) => !!error?.isAxiosError,
  };
  const exports = {};
  vm.runInNewContext(compiled, {
    exports,
    require: (name) => {
      if (name !== "axios") throw new Error(`Unexpected dependency: ${name}`);
      return { default: axios };
    },
    localStorage: { removeItem: (key) => removed.push(key) },
    document: { cookie: "csrftoken=test" },
    window: { location: { href: "" } },
    FormData,
  });
  return { client: exports, responseError, pending, removed, retried, posts };
}

function unauthorized(token, url = "/results/mine/", version = 1) {
  return {
    config: { url, headers: { Authorization: `Bearer ${token}` }, _sessionVersion: version },
    response: { status: 401 },
  };
}

test("concurrent and delayed 401s share one refresh and retry with the new token", async () => {
  const { client, responseError, pending, removed, retried } = createClient();
  assert.deepEqual(removed, ["access", "refresh"]);
  client.setAccessToken("old");
  const first = responseError(unauthorized("old"));
  const second = responseError(unauthorized("old"));
  assert.equal(pending.length, 1);
  pending[0].resolve({ data: { access: "new" } });
  await Promise.all([first, second]);
  await responseError(unauthorized("old", "/results/gpa/"));
  assert.equal(pending.length, 1);
  assert.equal(retried.length, 3);
  assert.ok(retried.every((config) => config.headers.Authorization === "Bearer new"));
});

test("clearing a session prevents a pending refresh restoring its access token", async () => {
  const { client, pending } = createClient();
  client.setAccessToken("old");
  const refresh = client.refreshAuthToken();
  client.clearAuthTokens();
  pending[0].resolve({ data: { access: "new" } });
  await assert.rejects(refresh, /Session changed during refresh/);
  assert.equal(client.getAccessToken(), null);
});

test("an invalid login does not try to refresh the previous session", async () => {
  const { responseError, pending } = createClient();
  await assert.rejects(responseError(unauthorized("old", "/auth/login/")));
  assert.equal(pending.length, 0);
});

test("a 401 from an earlier login is not retried as another user", async () => {
  const { client, responseError, pending, retried } = createClient();
  client.setAccessToken("first");
  client.clearAuthTokens();
  client.setAccessToken("second");
  await assert.rejects(responseError(unauthorized("first")));
  assert.equal(pending.length, 0);
  assert.equal(retried.length, 0);
});

test("logout waits for a pending rotation before invalidating the cookie", async () => {
  const { client, pending, posts } = createClient();
  client.setAccessToken("old");
  const refresh = client.refreshAuthToken();
  const logout = client.logoutWithCookie();
  assert.equal(posts.length, 0);
  pending[0].resolve({ data: { access: "new" } });
  await Promise.all([refresh, logout]);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, "/auth/logout/");
  assert.equal(client.getAccessToken(), null);
});
