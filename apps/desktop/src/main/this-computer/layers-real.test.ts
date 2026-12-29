import { it } from "vitest";
import { runDocker } from "./docker-cli.js";
import { newBytes, type TimedDocker } from "./docker-layers.js";

const docker: TimedDocker = (args, timeoutMs = 120_000) =>
  runDocker("/usr/bin/docker", args, {
    cwd: process.cwd(),
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" },
    timeoutMs,
  });
const image = (name: string) => `ghcr.io/lzugaz/lares/${name}:v0.1.19`;

it("computes what v0.1.19 adds to v0.1.18", async () => {
  for (const images of [[image("app")], [image("computer")], [image("app"), image("computer")]]) {
    const start = Date.now();
    console.log("NEW", images.join(" "), await newBytes(images, docker), Date.now() - start, "ms");
  }
  const config = await docker(["buildx", "imagetools", "inspect", image("app"), "--format", "{{json .Image}}"]);
  console.log("INDEX-IMAGE-KEYS", config.code, Object.keys(JSON.parse(config.stdout)));
});
