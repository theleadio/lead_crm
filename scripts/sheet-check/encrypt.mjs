// node encrypt.mjs <public key PEM file> <plain file>  -> prints the blob (base64)
// Same format as scripts/crm-signups-dump.ts (RSA-OAEP sha256 wraps an AES-256-GCM key).
import { readFileSync } from "node:fs";
import { constants, createCipheriv, publicEncrypt, randomBytes } from "node:crypto";
const pub = readFileSync(process.argv[2], "utf8");
const text = readFileSync(process.argv[3], "utf8");
const aes = randomBytes(32), iv = randomBytes(12);
const c = createCipheriv("aes-256-gcm", aes, iv);
const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
const w = publicEncrypt({ key: pub, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, aes);
process.stdout.write(Buffer.concat([Buffer.from([w.length >> 8, w.length & 255]), w, iv, c.getAuthTag(), body]).toString("base64"));
