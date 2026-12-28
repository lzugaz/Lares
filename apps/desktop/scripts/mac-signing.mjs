import { readFileSync, writeFileSync } from "node:fs";

// The checked-in configuration builds an ad-hoc signed Mac app, which needs no Apple account. With
// `--check` this reads which credentials a release was given and prints `signed` or `adhoc`; with a
// configuration file it makes that build use the developer certificates and Apple's notary service.
const REQUIRED = [
  "CSC_LINK",
  "CSC_KEY_PASSWORD",
  "CSC_INSTALLER_LINK",
  "APPLE_API_KEY_ID",
  "APPLE_API_ISSUER",
  "APPLE_API_KEY_P8",
];

const argument = process.argv[2];
if (argument === "--check") {
  const missing = REQUIRED.filter((name) => !process.env[name]?.trim());
  // Half a setup is a mistake: an unsigned release would go out while its owner expects a signed one.
  if (missing.length > 0 && missing.length < REQUIRED.length) {
    throw new Error(`Mac signing is only partly set up. Missing: ${missing.join(", ")}.`);
  }
  console.log(missing.length === 0 ? "signed" : "adhoc");
} else {
  if (!argument) throw new Error("A desktop configuration file is required.");
  const config = JSON.parse(readFileSync(argument, "utf8"));
  if (!config.build?.mac || !config.build.pkg) {
    throw new Error("Expected a desktop build configuration.");
  }
  // Without a name, electron-builder finds the Developer ID certificates in the given keychain.
  const { identity: _app, ...mac } = config.build.mac;
  const { identity: _installer, ...pkg } = config.build.pkg;
  config.build = { ...config.build, forceCodeSigning: true, mac: { ...mac, notarize: true }, pkg };
  writeFileSync(argument, `${JSON.stringify(config, null, 2)}\n`);
}
