import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GET } from "../../app/api/login-picture/[name]/route";
import { deleteObject, putObject } from "../../server/storage/s3";

// A round trip through real storage (docker-compose.local.yml). Skipped when S3_ENDPOINT is not set.
const hasStorage = Boolean(process.env.S3_ENDPOINT);

const fetchPicture = (name: string) => GET(new Request("http://app.test"), { params: Promise.resolve({ name }) });

describe.skipIf(!hasStorage)("login picture storage", () => {
  it("stores a picture, serves it through the app, and deletes it", async () => {
    const name = `${randomUUID()}.png`;
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    await putObject(name, bytes, "image/png");
    try {
      const res = await fetchPicture(name);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/png");
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    } finally {
      await deleteObject(name);
    }
    expect((await fetchPicture(name)).status).toBe(404);
  });

  it("asks storage for nothing but the names the app makes", async () => {
    expect((await fetchPicture("../secrets.png")).status).toBe(404);
  });
});
