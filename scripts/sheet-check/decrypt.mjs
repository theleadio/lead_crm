import {readFileSync,writeFileSync} from 'node:fs';
import {createDecipheriv,privateDecrypt,constants} from 'node:crypto';
const b=Buffer.from(readFileSync(process.argv[2]||'/tmp/blob.b64','utf8'),'base64');
const wl=(b[0]<<8)|b[1]; const w=b.subarray(2,2+wl); const iv=b.subarray(2+wl,14+wl); const tag=b.subarray(14+wl,30+wl); const body=b.subarray(30+wl);
const aes=privateDecrypt({key:readFileSync(process.env.PRIV||'/tmp/keys/priv.pem'),padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},w);
const d=createDecipheriv('aes-256-gcm',aes,iv); d.setAuthTag(tag);
writeFileSync(process.argv[3]||'/tmp/charges.json',Buffer.concat([d.update(body),d.final()]));
