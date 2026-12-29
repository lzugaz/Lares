# Away from home: the phone relay

The phone app reaches the desktop app's **This computer** server from anywhere, with no second app,
router change or domain. The computer stays the host of everything: it has to be on, awake, online
and running Lares.

## How it works

- Turn on **Settings → Computers → Phone access → Allow phones to connect** and scan the code once.
- The computer and the phone both connect **out** to a small relay (`relay/`), which passes
  encrypted messages between them. Nothing listens on your router.
- On the home network the phone connects to the computer directly, on a port the desktop app opens
  for this, and falls back to the relay by itself. Both paths carry the same encrypted channel.
- Inside the channel, the app's usual requests, live replies and files travel as separate streams
  with flow control. The desktop app passes each one to its own web server on `127.0.0.1`.

The QR code is a `lares://pair` link holding the server's single-use pairing code (5 minutes, stored
hashed, tied to your account), the relay address, the computer's public key, a one-time pairing
secret (kept only in memory on the computer), and its home network address.

## Encryption

[Noise Protocol Framework](https://noiseprotocol.org/noise.html), revision 34, over X25519,
ChaCha20-Poly1305 and SHA-256 from the `@noble` libraries
(`packages/relay-protocol/src/noise.ts`, checked against the published test vectors).

| When          | Pattern                                | Proves                                              |
| ------------- | -------------------------------------- | --------------------------------------------------- |
| Pairing       | `Noise_IKpsk2_25519_ChaChaPoly_SHA256` | The computer's key, and that the phone saw the code |
| Every session | `Noise_IK_25519_ChaChaPoly_SHA256`     | Both long-term keys                                 |

- The phone pins the computer's key from the code. The computer accepts only keys enrolled at
  pairing, and enrolls one only after the server has given that phone a session.
- The prologue names the protocol version, the purpose and the room, so a handshake cannot be moved
  or downgraded.
- Each session has fresh ephemeral keys (forward secrecy). Message numbers are implicit: a changed,
  replayed, reordered or dropped message fails to decrypt and closes the connection. A stream that
  ends without its end marker is an error, never a short answer. A key is retired after 2³² messages.
- The computer acts on nothing until the phone's first encrypted message, so a replayed first
  handshake message does nothing. It carries no data.
- Keys live in the phone's keychain and, on the computer, in a file sealed with the system keychain.
  Without a keychain, the relay cannot be used; **Same network only** still can. Keys are never logged.

## What the computer forwards

Only the exact method and path pairs in `packages/relay-protocol/src/routes.ts`: the calls the phone
app makes. A phone that is still pairing may only reach the pairing exchange. The target is fixed
(`127.0.0.1`, the web server's port), queries and other paths are refused, and only a short list of
headers is copied. The API is told the caller is at a reserved outside address, never loopback, and
the local owner sign-in is not on the list. The signed-in session is still required by the server.

**Disconnect** on a phone, or turning phone access off, closes its live connections at once and
forgets its key. Turning it off also discards the computer's keys and signs relay phones out.

A session can also end elsewhere: disconnected from a browser, a password reset, an administrator.
The server re-checks the session behind every live stream and ends it within about 20 seconds. The
computer asks its server about each connecting phone, and every 45 seconds while it stays connected;
when the server answers that the session is gone, its connections close and its key is forgotten. A
server that is down or restarting revokes nobody. To ask, the computer keeps the phone's session
token in the same sealed file as its keys.

## The relay

A Cloudflare Worker with one SQLite-backed Durable Object per computer, using WebSocket
hibernation. `relay/src/room.ts` holds the rules; `relay/src/node-relay.ts` runs the same rules
locally.

- A room's id is a hash of the computer's signing key, and the computer proves the key by signing a
  fresh challenge. Nobody else can become the computer of a room, and there is no way to list rooms
  or ask who is in one.
- Limits per room: 8 phones, 4 unproven computer sockets (closed after 10 s), 30 computer and 120
  phone connection attempts a minute, 64 KiB a message, 32 MiB per socket each 10 s (8 times that
  for the computer). Workers report no buffered byte count, so this rate budget and the channel's
  flow control bound what can queue.
- A phone that finds no computer in a room is refused without anything being stored or scheduled.
- A room nobody is in forgets everything after an hour.

### What the relay can see

- The room id, which is stable for one computer.
- The IP address of the computer and of each phone, and when each connects and disconnects. The
  platform that hosts the relay sees the same.
- The number, size and timing of the encrypted messages, and which phone connection each belongs to
  (a random number per connection).
- The computer's room signing public key.
- The first byte of a phone's first message (pairing or session) and the ephemeral public key in the
  clear, as in any Noise IK handshake.

It cannot see requests, replies, files, account names, session tokens, the phone's or computer's
long-term encryption keys, or whether two phones belong to one person. It stores no messages: only
a connection counter.

### Free plan use

The free plan allows 100,000 requests a day, where 20 incoming WebSocket messages count as one, and
13,000 GB-s of Durable Object time a day. Check [Cloudflare's pricing
page](https://developers.cloudflare.com/durable-objects/platform/pricing/) before relying on these.

| While a phone is away from home     | Messages the relay receives | Requests an hour |
| ----------------------------------- | --------------------------- | ---------------- |
| A reply is streaming                | up to about 50 a second     | about 9,000      |
| The app is open and nothing happens | about 1 a second            | about 150        |

For **one person** that is about 11 hours a day of replies streaming without a pause. In ordinary
chatting a reply streams only part of the time: with it streaming a third of the time, an hour costs
about 3,100 requests, so a full day of chatting fits. The other limit is about 28 hours of the app
open, which one phone cannot reach.

**Everyone using one relay shares these limits.** The project's relay has room for roughly 28 hours
a day of phones open away from home, added up over all its users. Past that, connections fail until
00:00 UTC; phones at home still connect directly. A paid plan raises both limits.

A phone at home, or with the app closed, costs nothing. The computer's 55-second `ping` is answered
without waking the room. Streamed replies are grouped into one message every 30 ms at most. Live
updates send a keep-alive every 5 seconds, so a room with the app open does not hibernate.

### Deploy the project's relay

`relay/wrangler.jsonc` names `relay.uselares.dev` as a custom domain, so one deploy creates the
Worker, the Durable Object, the DNS record and the certificate. The `uselares.dev` zone has to be in
the same Cloudflare account, with no existing DNS record for `relay`. It has run there since
2026-12-29, from the Git build below. When it does not answer, turning on **Allow phones to connect**
says it is not available, changes nothing and offers **Same network only**.

By hand, from a checkout with dependencies installed:

```sh
cd relay
npx wrangler@4.177.0 deploy
```

Or with Cloudflare's Git build (**Workers & Pages → Create → Import a repository**):

| Setting                            | Value                                                              |
| ---------------------------------- | ------------------------------------------------------------------ |
| Project (Worker) name              | `lares-relay`                                                      |
| Production branch                  | `main`                                                             |
| Root directory                     | `relay`                                                            |
| Build command                      | `pnpm install --prod --frozen-lockfile --filter "@lares/relay..."` |
| Deploy command                     | `npx wrangler@4.177.0 deploy`                                      |
| Builds for non-production branches | off                                                                |
| Build variable                     | `SKIP_DEPENDENCY_INSTALL` = `1`                                    |
| Build variable                     | `NODE_VERSION` = `24`                                              |

Set **Settings → Build → Build watch paths** to include these, so other changes on `main` do not
redeploy the relay. A redeploy drops every connection; phones and computers reconnect by themselves.

```text
relay/*
packages/relay-protocol/*
package.json
pnpm-lock.yaml
pnpm-workspace.yaml
.pnpmfile.cjs
tsconfig.base.json
```

Add a line for any workspace package the relay starts to import. Cloudflare builds anyway when a push
has 20 or more commits.

`SKIP_DEPENDENCY_INSTALL` stops the build from installing the whole monorepo; the build command
installs only the relay and what it imports. pnpm's version comes from the root `package.json`.

### Run your own

Delete `routes`, `workers_dev` and `preview_urls` from `relay/wrangler.jsonc`, deploy, and set
**Phone access → Advanced → Relay address** to `wss://<your-worker-address>`. A
phone paired with one relay address keeps using it: pair again after changing it. The app's built-in
address is `DEFAULT_PHONE_RELAY_URL` in `packages/contracts/src/clients/phone-pairing.ts`.

### Protect the quota

The limits inside the Worker run only once a request has reached it, so refused requests still use up
the daily quota. Add a Cloudflare rate-limiting rule per client IP address. The free plan allows one
rule, which can match a path but not a hostname: **URI Path** starts with `/v1/rooms/`, 20 requests
in 10 seconds, block for 10 seconds. Nothing on the website uses that path. The `workers.dev` address
is turned off so the rule cannot be walked around. The rule counts connections, not the messages on
an open one, and does not stop somebody using many addresses.

Anyone who once had a room's id (a revoked phone, a copy of a pairing code) can still crowd that
room. Turning phone access off and on again makes a new room.

## Threat model

| Threat                                    | What happens                                                                                                                   |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Relay operator or network reads traffic   | Sees only the list above                                                                                                       |
| Relay alters, replays, drops or reorders  | Decryption fails and the connection closes                                                                                     |
| Relay or a stranger poses as the computer | The phone's pinned key fails the handshake; the room needs the signing key                                                     |
| Stranger who knows a room id              | Cannot pass the handshake. Can use up connection attempts and delay phones                                                     |
| Someone photographs the QR code           | Needs to use it first, within 5 minutes, before the real phone does. A phone you did not pair shows in the list: disconnect it |
| Stolen, unlocked phone                    | Has the access the app has, until you disconnect it                                                                            |
| Revoked phone reconnects                  | Its key is gone: refused at the handshake                                                                                      |
| Malicious page or app on the home network | Reaches the direct port but cannot pass the handshake                                                                          |
| Malware running as you on the computer    | Out of scope: it already has your files and the local server                                                                   |

Not covered: hiding that a computer uses Lares or when it is used, and denial of service against the
relay or the free plan's daily quota.

## Limits

- A computer paired this way has no web address, so Android's ongoing-reply notification poller,
  passkey sign-in, single sign-on and the app's error reports do not work, and Mermaid diagrams show
  as their source. This holds at home too. Push notifications, where the build has them, still arrive.
- The phone needs an app build that includes this feature. Phones paired over **Same network only**
  keep working as they are; turning that off means pairing them again.
- If the session on the phone expires, pair again.
