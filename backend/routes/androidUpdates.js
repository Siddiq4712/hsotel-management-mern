import { Router } from 'express';
import { fileURLToPath } from 'node:url';

const router = Router();
const releaseDirectory = fileURLToPath(new URL('../android-updates/', import.meta.url));

router.get('/latest.json', (_req, res) => {
  res.sendFile('latest.json', {
    root: releaseDirectory,
    headers: { 'Cache-Control': 'no-store' },
  });
});

router.get('/:fileName', (req, res, next) => {
  const { fileName } = req.params;
  if (!/^hostel-android-\d+\.\d+\.\d+\.apk$/.test(fileName)) return next();

  res.type('application/vnd.android.package-archive');
  return res.download(fileName, fileName, { root: releaseDirectory });
});

export default router;
