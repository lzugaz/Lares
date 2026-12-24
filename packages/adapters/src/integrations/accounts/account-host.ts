import { lookup } from "node:dns/promises";
import {
  ConnectionSetupError,
  ipVersion,
  isCloudMetadataAddress,
  isCloudMetadataHost,
  isLinkLocalAddress,
  isNonPublicAddress,
  normalizeHost,
} from "@lares/contracts";
import { isPrivateRemoteMcpHostname } from "../../mcp/remote-mcp.js";
import type { ResolvedAddress, ResolveHostname } from "../../network/network-address.js";
import { egressRefused } from "../../network/network-address.js";
import { allowsPublicAddresses } from "../../network/public-addresses.js";

const PRIVATE_HOST_MESSAGE =
  "That server is on this computer or a private network. Set MCP_ALLOW_PRIVATE_ENDPOINT=true on the API and worker to allow it.";

export const resolveHostname: ResolveHostname = (hostname) =>
  lookup(hostname, { all: true, verbatim: true });

/** A checked destination: connect to `address`, verify the certificate against `servername`. */
export interface AccountHost {
  address: string;
  servername: string;
}

/**
 * Checks a mail server a person typed the way other user-entered endpoints are checked, and
 * pins the answer so a later DNS change cannot move the connection. Metadata and link-local
 * addresses are always refused; private ones need the operator's private-endpoint setting.
 */
export async function checkAccountHost(
  host: string,
  options: { allowPrivate: boolean; resolve?: ResolveHostname },
): Promise<AccountHost> {
  const name = normalizeHost(host.trim());
  if (!name || (!ipVersion(name) && !/^[\p{L}\p{N}._-]+$/u.test(name)))
    throw new ConnectionSetupError("Enter a server name such as imap.example.com.");
  const refuse = (message: string) => egressRefused(name, new ConnectionSetupError(message));
  if (isCloudMetadataHost(name)) throw refuse("That server address is not allowed.");
  const family = ipVersion(name);
  let addresses: ResolvedAddress[];
  try {
    addresses = family
      ? [{ address: name, family }]
      : await (options.resolve ?? resolveHostname)(name);
  } catch {
    throw new ConnectionSetupError(`Couldn't find the server ${name}.`);
  }
  const first = addresses[0];
  if (!first) throw new ConnectionSetupError(`Couldn't find the server ${name}.`);
  if (
    addresses.some(({ address }) => isCloudMetadataAddress(address) || isLinkLocalAddress(address))
  )
    throw refuse("That server address is not allowed.");
  const isPrivate =
    isPrivateRemoteMcpHostname(name) ||
    addresses.some(({ address }) => isNonPublicAddress(address));
  if (isPrivate) {
    if (!options.allowPrivate) throw refuse(PRIVATE_HOST_MESSAGE);
  } else if (!options.allowPrivate && !allowsPublicAddresses(addresses)) {
    throw refuse(PRIVATE_HOST_MESSAGE);
  }
  return { address: first.address, servername: name };
}
