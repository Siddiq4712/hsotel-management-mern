import express from 'express';
import { tutorAction, html } from '../services/exitTutorMail.js';

const router = express.Router();
function page(res, title, content, status = 200) {
  return res.status(status).type('html').send(`<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${html(title)} · Hostel checkout</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f3f6fb;color:#182c47;font:16px/1.5 system-ui,sans-serif}
main{margin:5vh auto;width:min(94%,560px);background:white;border:1px solid #dce4ef;border-radius:16px;padding:clamp(16px,5vw,32px)}
h1{font-size:1.45rem;margin:.35em 0}strong{color:#175cd3;font-size:.9rem}
table{width:100%;font-size:.95rem;border-collapse:collapse;table-layout:fixed}th{width:42%}tr{border-bottom:1px solid #edf0f5}
small{display:block;color:#52657b;margin:16px 0}label{font-weight:600}
textarea,button{display:block;width:100%;border:1px solid #b5c4d9;border-radius:8px;padding:12px;font:inherit;margin:8px 0 14px}
button{color:white;background:#175cd3;border:0;font-weight:600;cursor:pointer}.reject{background:#b42318}
:focus-visible{outline:3px solid #3685f5;outline-offset:3px}</style></head>
<body><main><strong>Hostel checkout · Tutor review</strong><h1>${html(title)}</h1>${content}</main></body></html>`);
}
export function emailPage(run = tutorAction) {
  return async (req, res) => {
    res.set({
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    });
    const confirm = req.method === 'POST';
    const { token, action, note } = (confirm ? req.body : req.query) || {};
    try {
      const result = await run({ token, action, note, confirm });
      const reject = action === 'Reject';
      if (confirm)
        return page(
          res,
          reject ? 'Checkout rejected' : 'Approval recorded',
          '<p>Your decision for checkout #' + result.id + ' is saved. You can close this page.</p>',
        );
      return page(
        res,
        action + ' checkout #' + result.id + '?',
        `
        <table>${result.rows}</table><small>No decision has been saved. Confirm before ${result.expires} IST.</small>
        <form action="/api/workflow/checkout" method="post">
        <input type="hidden" name="token" value="${html(token)}"><input type="hidden" name="action" value="${html(action)}">
        <label for="note">${reject ? 'Reason for rejection' : 'Note for the student (optional)'}</label>
        <textarea id="note" name="note" rows="3" maxlength="1000" ${reject ? 'required' : ''}></textarea>
        <button class="${reject ? 'reject' : ''}">Confirm ${reject ? 'rejection' : 'approval'}</button></form>
        <small>To cancel, close this page. To change your choice, use the other link in your email.</small>`,
      );
    } catch (e) {
      const message =
        e.status === 410
          ? 'This link has expired, was replaced or is no longer valid. Check the latest email or contact the warden.'
          : e.status === 400
            ? 'Go back and enter a reason for rejection, up to 1,000 characters.'
            : 'We could not verify this request. Try again later or contact the warden.';
      return page(
        res,
        'Decision unavailable',
        '<p>' + message + '</p>',
        [400, 403, 410].includes(e.status) ? e.status : 503,
      );
    }
  };
}
router.get('/checkout', emailPage());
router.post('/checkout', express.urlencoded({ extended: false, limit: '16kb' }), emailPage());
export default router;
