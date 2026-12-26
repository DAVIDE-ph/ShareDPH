// I file arrivano sempre sul disco locale; se S3 è attivo vengono poi spostati nel bucket.
import fs from 'node:fs';
import path from 'node:path';
import { S3Client, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { filesDir } from './db.js';
import { setting } from './settings.js';

function s3() {
  const endpoint = setting('s3.endpoint');
  const checksum = setting('s3.useChecksum') ? 'WHEN_SUPPORTED' : 'WHEN_REQUIRED';
  return new S3Client({
    region: setting('s3.region') || 'us-east-1',
    ...(endpoint && { endpoint, forcePathStyle: true }),
    credentials: { accessKeyId: setting('s3.key'), secretAccessKey: setting('s3.secret') },
    requestChecksumCalculation: checksum,
    responseChecksumValidation: checksum,
  });
}
const Bucket = () => setting('s3.bucketName');

// Sposta il file temporaneo nella sua destinazione e restituisce la chiave S3 (o null).
export async function store(tmpFile, shareId, fileId) {
  if (!setting('s3.enabled')) {
    await fs.promises.rename(tmpFile, path.join(filesDir, fileId));
    return null;
  }
  const Key = [setting('s3.bucketPath').replace(/^\/+|\/+$/g, ''), shareId, fileId].filter(Boolean).join('/');
  await new Upload({ client: s3(), params: { Bucket: Bucket(), Key, Body: fs.createReadStream(tmpFile) } }).done();
  await fs.promises.rm(tmpFile, { force: true });
  return Key;
}

export async function open(file) {
  if (file.s3_key) return (await s3().send(new GetObjectCommand({ Bucket: Bucket(), Key: file.s3_key }))).Body;
  const handle = await fs.promises.open(path.join(filesDir, file.id));
  return handle.createReadStream();
}

export async function remove(file) {
  try {
    if (file.s3_key) await s3().send(new DeleteObjectCommand({ Bucket: Bucket(), Key: file.s3_key }));
    else await fs.promises.rm(path.join(filesDir, file.id), { force: true });
  } catch (e) {
    console.error(`File ${file.id} non eliminato:`, e.message);
  }
}
