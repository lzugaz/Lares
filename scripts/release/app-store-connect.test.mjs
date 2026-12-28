import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { test } from "node:test";
import { checkKey, createToken, nextBuildNumber, prepare } from "./app-store-connect.mjs";

const answer = (status, data = []) => ({ status, ok: status < 300, json: { data } });

test("signs a token Apple can verify, and names empty secrets without their values", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const [head, claims, signature] = createToken({
    ASC_KEY_ID: "KEY",
    ASC_PRIVATE_KEY: pem,
    APPLE_API_ISSUER: "issuer",
  }).split(".");
  const options = { key: publicKey, dsaEncoding: "ieee-p1363" };
  const signed = Buffer.from(`${head}.${claims}`);
  assert.ok(verify("sha256", signed, options, Buffer.from(signature, "base64url")));
  assert.throws(() => createToken({ ASC_KEY_ID: "KEY" }), /ASC_PRIVATE_KEY, APPLE_API_ISSUER/);
});

test("refuses a key without the Admin role", async () => {
  const call = async (path) => answer(path.startsWith("/v1/apps") ? 200 : 403);
  await assert.rejects(checkKey(call), /does not have the Admin role/);
});

test("stops an upload without an app record, and numbers builds after the last one", async () => {
  await assert.rejects(
    prepare(async () => answer(200)),
    /no app record/,
  );
  assert.equal(nextBuildNumber(["3", "12", "4"]), 13);
  assert.equal(nextBuildNumber([]), 1);
});
