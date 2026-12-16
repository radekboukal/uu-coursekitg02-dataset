import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import https from "node:https";
import test from "node:test";
import tls from "node:tls";
import { LoginError, httpJson } from "./plus4u-login.mjs";

test("login retains Node roots missing from the system store and deduplicates extra roots", async (t) => {
  const { systemCa } = await import("./plus4u-login.mjs?isolated-ca-cache");
  const roots = {
    default: ["public", "shared", "extra"],
    system: ["corporate", "shared"],
    extra: ["extra", "custom"],
  };
  t.mock.method(tls, "getCACertificates", (source) => roots[source]);
  const ca = systemCa();
  assert.deepEqual([...ca].sort(), ["corporate", "custom", "extra", "public", "shared"]);
  assert.equal(systemCa(), ca);
});

test("issuer failures identify TLS verification and preserve the original error", async (t) => {
  t.mock.method(https, "request", (_url, options) => {
    assert.ok(options.ca.includes("explicit"));
    assert.notEqual(options.rejectUnauthorized, false);
    const req = new EventEmitter();
    req.end = () => req.emit("error", Object.assign(new Error("unable to get local issuer certificate"), {
      code: "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
    }));
    return req;
  });
  await assert.rejects(httpJson("https://login.example.invalid/", null, { ca: ["explicit"] }), (err) =>
    err instanceof LoginError && /TLS certificate verification failed.*unable to get local issuer certificate/.test(err.message));
});
