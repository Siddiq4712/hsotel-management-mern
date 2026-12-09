import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { forgotPassword, verifyPasswordOtp, resetPassword } from '../controllers/passwordResetController.js';
import { 
  login,
  parentPhoneLogin,
  getProfile, 
  googleAuth, 
  googleCallback, 
  googlePrepare,
  googleExchange,
  changePassword,
  completeStudentActivation
} from '../controllers/authController.js'; // Added .js extension
import { auth } from '../middleware/auth.js'; // Added .js extension
import { requireNativeRequest } from '../services/mobileAccess.js';
import { normalizeParentPhone } from '../services/parentPhoneLogin.js';

const router = express.Router();
const resetLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false,
  message: { message: 'Too many password reset attempts. Please try again in 15 minutes.' } });
router.post('/forgot-password', resetLimiter, forgotPassword);
router.post('/verify-password-otp', resetLimiter, verifyPasswordOtp);
router.post('/reset-password', resetLimiter, resetPassword);

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 40, standardHeaders: 'draft-8', legacyHeaders: false,
  skipSuccessfulRequests: true, message: { message: 'Too many sign-in attempts. Try again in 15 minutes.' } });
const parentPhoneLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: 'draft-8', legacyHeaders: false,
  skipSuccessfulRequests: true,
  skip: req => !normalizeParentPhone(req.body.parentPhone),
  keyGenerator: req => normalizeParentPhone(req.body.parentPhone),
  message: { message: 'Too many parent sign-in attempts. Try again in 15 minutes.' },
});
const isParentSignIn = req => Object.hasOwn(req.body ?? {}, 'parentPhone');
const limitParentSignIn = (req, res, next) => isParentSignIn(req) ? parentPhoneLimiter(req, res, next) : next();
const signIn = (req, res) => isParentSignIn(req) ? parentPhoneLogin(req, res) : login(req, res);
router.post('/login', loginLimiter, limitParentSignIn, signIn);
router.post('/mobile/login', requireNativeRequest, loginLimiter, limitParentSignIn, signIn);
router.post('/complete-student-activation', resetLimiter, completeStudentActivation);
router.get('/profile', auth, getProfile);
router.post('/google/prepare', loginLimiter, googlePrepare);
router.post('/google/exchange', loginLimiter, googleExchange);
router.get('/google', googleAuth);
router.get('/google/callback', googleCallback);
router.put('/change-password', auth, changePassword);

export default router;
