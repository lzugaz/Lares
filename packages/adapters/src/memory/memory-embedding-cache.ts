import type { PrismaClient } from "@lares/db";
import type { VectorCache } from "./memory-embeddings.js";

/** Vectors in the database, per Space: shared by every bot there and kept across restarts. */
export function databaseVectorCache(
  prisma: Pick<PrismaClient, "memoryEmbedding">,
  spaceId: string,
): VectorCache {
  return {
    async read(model, hashes) {
      const rows = await prisma.memoryEmbedding.findMany({
        where: { spaceId, model, contentHash: { in: hashes } },
        select: { contentHash: true, vector: true },
      });
      return new Map(
        rows.map(({ contentHash, vector }) => [
          contentHash,
          new Float32Array(
            vector.buffer.slice(vector.byteOffset, vector.byteOffset + vector.byteLength),
          ),
        ]),
      );
    },
    async write(model, vectors) {
      if (!vectors.size) return;
      await prisma.memoryEmbedding.createMany({
        data: [...vectors].map(([contentHash, vector]) => ({
          spaceId,
          model,
          contentHash,
          vector: new Uint8Array(Float32Array.from(vector).buffer),
        })),
        skipDuplicates: true,
      });
    },
  };
}
