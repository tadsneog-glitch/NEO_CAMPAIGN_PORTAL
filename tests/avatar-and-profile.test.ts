import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { AvatarError, processAvatar, sniffImage } from "@/lib/images/avatar";
import { profileSchema } from "@/lib/validation/profile";
import { safeNext } from "@/lib/auth/safeNext";

const img = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: "#134074" } });

describe("avatar processing", () => {
  it("re-encodes JPEG to WebP at 512px and strips EXIF/GPS", async () => {
    const jpeg = await img(800, 600).withExif({ IFD0: { Copyright: "secret-owner" }, IFD3: { GPSLatitudeRef: "N" } }).jpeg().toBuffer();
    expect((await sharp(jpeg).metadata()).exif).toBeDefined();
    const { main, thumb } = await processAvatar(jpeg);
    const m = await sharp(main).metadata();
    expect([m.format, m.width, m.height, m.exif]).toEqual(["webp", 512, 512, undefined]);
    expect((await sharp(thumb).metadata()).width).toBe(128);
    expect(main.includes(Buffer.from("secret-owner"))).toBe(false);
  });

  it("accepts PNG and WebP", async () => {
    await expect(processAvatar(await img(300, 300).png().toBuffer())).resolves.toBeTruthy();
    await expect(processAvatar(await img(300, 300).webp().toBuffer())).resolves.toBeTruthy();
  });

  it("refuses SVG, GIF, HTML and executables regardless of name", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>');
    const gif = await img(10, 10).gif().toBuffer();
    const exe = Buffer.from("MZ\x90\x00 this is not an image");
    for (const b of [svg, gif, exe, Buffer.from("<html><script>x</script>")]) {
      await expect(processAvatar(b)).rejects.toBeInstanceOf(AvatarError);
    }
  });

  it("refuses a JPEG signature with garbage after it, and empty or oversized files", async () => {
    await expect(processAvatar(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]))).rejects.toThrow(/could not be read/);
    await expect(processAvatar(Buffer.alloc(0))).rejects.toThrow(/empty/);
    await expect(processAvatar(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(6 * 1024 * 1024)]))).rejects.toThrow(/5 MB/);
  });

  it("refuses decompression bombs (too many pixels)", async () => {
    const big = await sharp({ create: { width: 6000, height: 6000, channels: 3, background: "#000" } }).png({ compressionLevel: 9 }).toBuffer();
    expect(big.length).toBeLessThan(5 * 1024 * 1024);
    await expect(processAvatar(big)).rejects.toBeInstanceOf(AvatarError);
  });

  it("sniffs by content, not name", () => {
    expect(sniffImage(Buffer.from("GIF89a"))).toBeNull();
    expect(sniffImage(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("png");
  });
});

describe("profile validation", () => {
  const ok = { full_name: "Jane Doe", job_role: "hr", independent: false, organization: "Acme", country: "us", state: "oh",
    interests: ["elections"], title: "", website: "", bio: "", public_opt_in: false };
  it("accepts a complete profile and normalizes codes; optional fields may be blank", () => {
    const r = profileSchema.safeParse(ok);
    expect(r.success && [r.data.country, r.data.state, r.data.website]).toEqual(["US", "OH", null]);
  });
  it("requires organization or independent, state for US, and an interest", () => {
    expect(profileSchema.safeParse({ ...ok, organization: "" }).success).toBe(false);
    expect(profileSchema.safeParse({ ...ok, organization: "", independent: true }).success).toBe(true);
    expect(profileSchema.safeParse({ ...ok, state: "" }).success).toBe(false);
    expect(profileSchema.safeParse({ ...ok, country: "CA", state: "" }).success).toBe(true);
    expect(profileSchema.safeParse({ ...ok, interests: [] }).success).toBe(false);
  });
  it("rejects unsafe websites and unknown roles", () => {
    expect(profileSchema.safeParse({ ...ok, website: "javascript:alert(1)" }).success).toBe(false);
    expect(profileSchema.safeParse({ ...ok, website: "http://insecure.example" }).success).toBe(false);
    expect(profileSchema.safeParse({ ...ok, job_role: "superuser" }).success).toBe(false);
  });
});

describe("redirect safety", () => {
  it("only allows same-site relative paths", () => {
    expect(safeNext("/admin")).toBe("/admin");
    for (const bad of ["//evil.example", "https://evil.example", "/\\evil", "javascript:x", 5]) expect(safeNext(bad)).toBe("/account");
  });
});
