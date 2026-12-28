// The App Store Connect calls behind the manual lares-testflight workflow. Node built-ins only, so
// no installed package runs while the key is in the environment.
import { createPrivateKey, sign } from "node:crypto";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const API = "https://api.appstoreconnect.apple.com";
export const BUNDLE_ID = "dev.uselares.app";

/** The App IDs the build signs, each with the capabilities its entitlements use. */
export const APP_IDS = [
  {
    identifier: BUNDLE_ID,
    name: "Lares",
    capabilities: [
      "APPLE_ID_AUTH",
      "PUSH_NOTIFICATIONS",
      "USERNOTIFICATIONS_COMMUNICATION",
      "USERNOTIFICATIONS_TIMESENSITIVE",
    ],
  },
  {
    identifier: `${BUNDLE_ID}.notifications`,
    name: "Lares Notifications",
    capabilities: ["USERNOTIFICATIONS_COMMUNICATION"],
  },
];

export class Refusal extends Error {}

export function createToken(env, now = Math.floor(Date.now() / 1000)) {
  const missing = ["ASC_KEY_ID", "ASC_PRIVATE_KEY", "APPLE_API_ISSUER"].filter(
    (name) => !env[name]?.trim(),
  );
  if (missing.length) {
    throw new Refusal(`These secrets are empty or missing: ${missing.join(", ")}.`);
  }
  let key;
  try {
    key = createPrivateKey(env.ASC_PRIVATE_KEY.replaceAll("\\n", "\n"));
  } catch {
    throw new Refusal("ASC_PRIVATE_KEY is not the text of a .p8 private key.");
  }
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const head = part({ alg: "ES256", kid: env.ASC_KEY_ID.trim(), typ: "JWT" });
  const claims = part({
    iss: env.APPLE_API_ISSUER.trim(),
    iat: now,
    exp: now + 1200,
    aud: "appstoreconnect-v1",
  });
  const signature = sign("sha256", Buffer.from(`${head}.${claims}`), {
    key,
    dsaEncoding: "ieee-p1363",
  });
  return `${head}.${claims}.${signature.toString("base64url")}`;
}

function client(env, request = fetch) {
  return async (path, body) => {
    const response = await request(`${API}${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        authorization: `Bearer ${createToken(env)}`,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const json = await response.json().catch(() => ({}));
    const detail = json.errors?.map((error) => error.detail ?? error.title).join(" ");
    return { status: response.status, ok: response.ok, json, detail };
  };
}

async function read(call, path) {
  const result = await call(path);
  if (!result.ok) throw new Refusal(`Apple answered ${result.status}: ${result.detail}`);
  return result.json.data;
}

/**
 * Apple has no endpoint that names a key's role. Managing users is what an Admin key may do and a
 * Developer key may not, so it stands in for the role here; cloud signing is the final proof.
 */
export async function checkKey(call) {
  const apps = await call("/v1/apps?limit=1");
  if (apps.status === 401) {
    throw new Refusal(
      "Apple rejected the key: ASC_KEY_ID, ASC_PRIVATE_KEY and APPLE_API_ISSUER do not belong together.",
    );
  }
  if (!apps.ok) throw new Refusal(`Apple answered ${apps.status}: ${apps.detail}`);
  for (const path of ["/v1/users?limit=1", "/v1/userInvitations?limit=1"]) {
    const result = await call(path);
    if (result.status === 403) {
      throw new Refusal(
        "The key in ASC_KEY_ID works but does not have the Admin role, which signing needs.",
      );
    }
    if (!result.ok) throw new Refusal(`Apple answered ${result.status}: ${result.detail}`);
  }
}

export async function findApp(call) {
  const apps = await read(call, `/v1/apps?filter[bundleId]=${BUNDLE_ID}&limit=50`);
  return apps.find((app) => app.attributes.bundleId === BUNDLE_ID);
}

async function findAppId(call, identifier) {
  const found = await read(call, `/v1/bundleIds?filter[identifier]=${identifier}&limit=200`);
  // The filter also matches longer identifiers that start the same way.
  return found.find((item) => item.attributes.identifier === identifier);
}

async function ensureAppId(call, wanted, log) {
  let appId = await findAppId(call, wanted.identifier);
  if (appId) {
    log(`${wanted.identifier}: already there.`);
  } else {
    const created = await call("/v1/bundleIds", {
      data: {
        type: "bundleIds",
        attributes: { identifier: wanted.identifier, name: wanted.name, platform: "IOS" },
      },
    });
    if (!created.ok) {
      throw new Refusal(`Could not create ${wanted.identifier}: ${created.detail}`);
    }
    appId = created.json.data;
    log(`${wanted.identifier}: created.`);
  }
  const enabled = await read(call, `/v1/bundleIds/${appId.id}/bundleIdCapabilities`);
  const have = new Set(enabled.map((item) => item.attributes.capabilityType));
  for (const capabilityType of wanted.capabilities.filter((type) => !have.has(type))) {
    const settings =
      capabilityType === "APPLE_ID_AUTH"
        ? [{ key: "APPLE_ID_AUTH_APP_CONSENT", options: [{ key: "PRIMARY_APP_CONSENT" }] }]
        : undefined;
    const result = await call("/v1/bundleIdCapabilities", {
      data: {
        type: "bundleIdCapabilities",
        attributes: { capabilityType, ...(settings ? { settings } : {}) },
        relationships: { bundleId: { data: { type: "bundleIds", id: appId.id } } },
      },
    });
    log(
      result.ok
        ? `${wanted.identifier}: added ${capabilityType}.`
        : `${wanted.identifier}: Apple did not add ${capabilityType} (${result.detail}). Signing adds it at upload, or tick it on the developer site.`,
    );
  }
  return appId;
}

export async function register(call, log) {
  await checkKey(call);
  log("The key is accepted and has the Admin role.");
  const appIds = [];
  for (const wanted of APP_IDS) appIds.push(await ensureAppId(call, wanted, log));
  log(`Team ID: ${appIds[0].attributes.seedId}`);
  const devices = await read(call, "/v1/devices?limit=1");
  log(`Registered devices: ${devices.length ? "at least one" : "none"}.`);
  const app = await findApp(call);
  log(
    app
      ? `App record: exists ("${app.attributes.name}", SKU ${app.attributes.sku}).`
      : `App record: none yet for ${BUNDLE_ID}. Create it in App Store Connect.`,
  );
}

/** One more than the highest build number Apple already holds. */
export function nextBuildNumber(versions) {
  return Math.max(0, ...versions.map(Number).filter(Number.isFinite)) + 1;
}

/** The Team ID and build number for an upload, refusing before the long build if it cannot land. */
export async function prepare(call) {
  await checkKey(call);
  const app = await findApp(call);
  if (!app) {
    throw new Refusal(
      `There is no app record for ${BUNDLE_ID} yet. Create it in App Store Connect (Apps, +, New App), then run this again.`,
    );
  }
  const appId = await findAppId(call, BUNDLE_ID);
  if (!appId) throw new Refusal(`${BUNDLE_ID} is not registered. Run the register mode first.`);
  const builds = await read(call, `/v1/builds?filter[app]=${app.id}&sort=-uploadedDate&limit=200`);
  return {
    teamId: appId.attributes.seedId,
    buildNumber: nextBuildNumber(builds.map((build) => build.attributes.version)),
  };
}

async function main(mode, env) {
  const call = client(env);
  if (mode === "register") return register(call, console.log);
  if (mode !== "prepare") throw new Refusal("Use: app-store-connect.mjs register|prepare");
  const { teamId, buildNumber } = await prepare(call);
  console.log(`Team ID: ${teamId}. Build number: ${buildNumber}.`);
  appendFileSync(env.GITHUB_OUTPUT, `team_id=${teamId}\nbuild_number=${buildNumber}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv[2], process.env).catch((error) => {
    console.error(error instanceof Refusal ? `::error::${error.message}` : error);
    process.exitCode = 1;
  });
}
