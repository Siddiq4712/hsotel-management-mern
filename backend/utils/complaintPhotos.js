import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import multer from 'multer';
import { normalizeRole } from '../../shared/roles.js';
import { Complaint, User } from '../models/index.js';

const photoRoot = fileURLToPath(new URL('../private/complaints/', import.meta.url));
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const MAX_PHOTOS = 5;

const uploader = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PHOTO_BYTES, files: MAX_PHOTOS, fields: 10 },
}).array('photos', MAX_PHOTOS);

export function uploadComplaintPhotos(req, res, next) {
  uploader(req, res, error => {
    if (!error) return next();
    const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    const message = error.code === 'LIMIT_UNEXPECTED_FILE' || error.code === 'LIMIT_FILE_COUNT'
      ? `Upload at most ${MAX_PHOTOS} PNG, JPEG, or WebP photos.`
      : 'Each photo must be a PNG, JPEG, or WebP image up to 5 MB.';
    return res.status(status).json({ success: false, message });
  });
}

export function detectComplaintImageKind(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES) return null;
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return ['png', 'image/png'];
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return ['jpg', 'image/jpeg'];
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return ['webp', 'image/webp'];
  return null;
}

export async function storeComplaintPhotos(files) {
  if (!Array.isArray(files) || files.length === 0) return [];
  if (files.length > MAX_PHOTOS) {
    const err = new Error(`Upload at most ${MAX_PHOTOS} photos.`);
    err.status = 400;
    throw err;
  }

  const stored = [];
  try {
    await fs.mkdir(photoRoot, { recursive: true });
    for (const file of files) {
      const kind = detectComplaintImageKind(file.buffer);
      if (!kind) {
        const err = new Error('Photos must be PNG, JPEG, or WebP images up to 5 MB.');
        err.status = 400;
        throw err;
      }
      const key = `${crypto.randomUUID()}.${kind[0]}`;
      await fs.writeFile(path.join(photoRoot, key), file.buffer, { flag: 'wx' });
      stored.push({
        key,
        name: path.basename(file.originalname || `photo.${kind[0]}`).replace(/[\r\n]/g, '').slice(0, 180),
        mime: kind[1],
        size: file.buffer.length,
      });
    }
    return stored;
  } catch (error) {
    await removeComplaintPhotos(stored);
    throw error;
  }
}

export async function removeComplaintPhotos(photos) {
  if (!Array.isArray(photos)) return;
  await Promise.all(
    photos
      .filter(photo => photo?.key && path.basename(photo.key) === photo.key)
      .map(photo => fs.unlink(path.join(photoRoot, photo.key)).catch(() => {}))
  );
}

export async function getComplaintPhoto(req, res) {
  try {
    const complaint = await Complaint.findByPk(req.params.id, {
      include: [{ model: User, as: 'Student', attributes: ['userId', 'hostel_id'], required: false }],
    });
    if (!complaint) return res.status(404).json({ success: false, message: 'Complaint not found.' });

    const role = normalizeRole(req.user.role ?? req.user.roleName);
    const wardenHostelId = req.user.hostelId || req.user.hostel_id;
    const allowed = role === 'admin'
      || (['student', 'guest'].includes(role) && Number(complaint.student_id) === Number(req.user.userId))
      || (role === 'warden' && wardenHostelId != null && Number(complaint.Student?.hostel_id) === Number(wardenHostelId));

    if (!allowed) return res.status(403).json({ success: false, message: 'Access denied.' });

    const photos = Array.isArray(complaint.photos) ? complaint.photos : [];
    const requestedKey = req.params.key;
    const match = photos.find(photo => photo?.key === requestedKey && path.basename(photo.key) === photo.key);
    if (!match) return res.status(404).json({ success: false, message: 'Photo not found.' });

    res.setHeader('Content-Type', match.mime || 'image/jpeg');
    res.setHeader('Content-Disposition', `inline; filename="complaint-${complaint.id}-${path.basename(match.key)}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    return res.send(await fs.readFile(path.join(photoRoot, match.key)));
  } catch (error) {
    const status = error.status || (error.code === 'ENOENT' ? 404 : 500);
    return res.status(status).json({ success: false, message: error.message || 'Unable to load photo.' });
  }
}
