import { normalizeRole as resolveUserRole } from '../../shared/roles.js';
import bcrypt from 'bcryptjs';
import { passwordError, secretHash } from '../services/passwordSecurity.js';
import { admitWithBirthPassword, linkVerifiedParent } from '../services/imsAdmission.js';
import { normalizeRoll } from '../services/imsStudentRecords.js';
import jwt from 'jsonwebtoken';
import passport from 'passport';
import { User, Hostel, Role } from '../models/index.js'; // Ensure the .js extension
import { issueSessionToken, matchesCredentialBinding } from '../services/sessionTokens.js';
import { consumeGoogleLoginCode, isGoogleLoginValue, issueGoogleLoginCode, prepareGoogleLogin } from '../services/googleLogin.js';
import { getActiveGuestStay, isMobileOnlyRole } from '../services/mobileAccess.js';
import { authenticateParentByPhone, parseParentSignIn } from '../services/parentPhoneLogin.js';

import { Op, fn, col, where } from 'sequelize'; // Ensure these are imported


const getResolvedRoleForUser = async (user) => {
  const fromRelation = resolveUserRole(user?.role?.roleName);
  if (fromRelation) return fromRelation;

  const fromInline = resolveUserRole(user?.roleName);
  if (fromInline) return fromInline;

  const roleId = user?.roleId || user?.role;
  if (roleId) {
    const roleRow = await Role.findByPk(roleId, { attributes: ['roleName'] });
    const fromRoleTable = resolveUserRole(roleRow?.roleName);
    if (fromRoleTable) return fromRoleTable;
  }

  return null;
};

const activationTokenFor = user => jwt.sign({
  purpose: 'student-password-setup', subjectId: user.userId, credential: secretHash(user.password)
}, process.env.JWT_SECRET, { expiresIn: '10m' });

async function sendLogin(res, user, expiresIn, mobile = false) {
  const role = await getResolvedRoleForUser(user);
  if (!role) return res.status(403).json({ message: 'This account has an invalid role. Contact your administrator.' });
  if (isMobileOnlyRole(role) && !mobile) {
    return res.status(403).json({ message: 'Sign in with your password in the NEC Hostel mobile app.' });
  }
  if (role === 'guest' && !await getActiveGuestStay(user.userId, user.hostel_id)) {
    return res.status(403).json({ message: 'Your guest stay is not active. Contact your warden.' });
  }
  const hostel = user.Hostel ?? (user.hostel_id ? await Hostel.findByPk(user.hostel_id, { attributes: ['id', 'name'] }) : null);
  const token = issueSessionToken(user, role, expiresIn, mobile);
  return res.json({ success: true, token, user: {
    id: user.userId, username: user.userName, role, roleId: user.roleId,
    resident_type: user.resident_type, hostel_id: user.hostel_id, hostel,
    email: user.userMail, profile_picture: user.profile_picture
  } });
}

export const login = async (req, res) => {
  try {
    const mobile = req.path === '/mobile/login';
    const body = req.body ?? {};
    // Accept both field names (React sends userName, some calls may send username)
    const rawIdentifier =
      body.username ||
      body.userName ||
      body.roll_number ||
      body.rollNumber ||
      body.email ||
      body.userMail;
    const identifier = rawIdentifier ? String(rawIdentifier).trim() : '';
    const identifierLower = identifier.toLowerCase();
    const { password } = body;
    if (!identifier) return res.status(400).json({ message: 'Enter your username or roll number.' });
    if (identifier.length > 255) return res.status(400).json({ message: 'Username or roll number is too long.' });
    if (typeof password !== 'string' || !password) return res.status(400).json({ message: 'Enter your password.' });

    // FIND USER: Logic to match 'ramk' with 'RAMK J' or '2312063'
    const include = [
      { model: Hostel, attributes: ['id', 'name'], required: false },
      { model: Role, as: 'role', attributes: ['roleName'], required: false }
    ];
    let user = await User.findOne({ where: { roll_number: identifier }, include });
    if (!user) user = await User.findOne({ where: {
      [Op.and]: [
        where(fn('COALESCE', fn('LOWER', col('role.roleName')), ''), { [Op.ne]: 'guest' }),
        where(col('PhoneLoginAccount.parent_id'), { [Op.is]: null })
      ],
      [Op.or]: [
        where(fn('LOWER', col('User.username')), identifierLower),
        where(fn('LOWER', col('User.email')), identifierLower)
      ]
    }, include: [...include, { association: 'PhoneLoginAccount', attributes: [], required: false }] });

    if (!user) user = await admitWithBirthPassword(identifier, password);

    // 3. Verify Password
    const isMatch = user && await bcrypt.compare(password, user.password);
    if (!isMatch) {
      const message = mobile
        ? 'Incorrect username, roll number, or password.'
        : 'Incorrect username, roll number, or password. If this is your first student sign-in, confirm your tutor has approved your admission.';
      return res.status(400).json({ message });
    }
    if (user.status === false) {
      return res.status(403).json({ message: 'This account is inactive. Contact your administrator.' });
    }

    if (isMobileOnlyRole(await getResolvedRoleForUser(user)) && !mobile) {
      return res.status(403).json({ message: 'Sign in with your password in the NEC Hostel mobile app.' });
    }

    if (user.must_change_password) {
      if (normalizeRoll(user.roll_number) !== normalizeRoll(identifier)) {
        return res.status(400).json({ message: 'Use your roll number to complete password setup.' });
      }
      return res.json({ success: true, activationToken: activationTokenFor(user) });
    }

    return await sendLogin(res, user, undefined, mobile);
  } catch (error) {
    console.error('CRITICAL LOGIN ERROR:', error);
    res.status(500).json({ message: 'Sign-in is temporarily unavailable. Try again later.' });
  }
};

export const parentPhoneLogin = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const { parentPhone, studentDob } = req.body;
    const parent = await authenticateParentByPhone(parentPhone, studentDob);
    if (!parent) {
      const { message } = parseParentSignIn(parentPhone, studentDob);
      return res.status(400).json({ message: message ||
        'Check the registered mobile number and student date of birth. If both are correct, ask your tutor or warden to check guardian approval and active hostel enrollment.' });
    }
    return await sendLogin(res, parent, undefined, req.path === '/mobile/login');
  } catch (error) {
    console.error('Parent mobile sign-in failed:', error.name);
    return res.status(500).json({ message: 'Parent sign-in is temporarily unavailable.' });
  }
};

export const completeStudentActivation = async (req, res) => {
  const { activationToken, newPassword, confirmPassword } = req.body;
  const invalid = () => res.status(401).json({ message: 'Password setup expired. Sign in again.' });
  const validation = passwordError(newPassword, confirmPassword);
  if (validation) return res.status(400).json({ message: validation });
  let claims;
  try { claims = jwt.verify(activationToken, process.env.JWT_SECRET); } catch { return invalid(); }
  if (claims.purpose !== 'student-password-setup' || !Number.isSafeInteger(claims.subjectId)) return invalid();

  try {
    const user = await User.findByPk(claims.subjectId);
    if (!user?.status || !user.must_change_password || claims.credential !== secretHash(user.password)) return invalid();
    if (await bcrypt.compare(newPassword, user.password)) return res.status(400).json({ message: 'Choose a password different from your temporary password.' });
    const password = await bcrypt.hash(newPassword, 10);
    const [updated] = await User.update({
      password, must_change_password: false
    }, { where: { userId: user.userId, status: true, must_change_password: true, password: user.password } });
    if (!updated) return invalid();
    user.password = password;
    return await sendLogin(res, user);
  } catch (error) {
    console.error('Student password setup failed:', error.name);
    return res.status(500).json({ message: 'Unable to set your password. Try again.' });
  }
};

export const getProfile = async (req, res) => {
  try {
    const user = await User.findByPk(req.user.userId, {
      attributes: { exclude: ['password'] },
      include: [
        { model: Hostel, attributes: ['id', 'name'] },
        { model: Role, as: 'role', attributes: ['roleName'] }
      ]
    });

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    const plainUser = user.toJSON();
    plainUser.role = await getResolvedRoleForUser(user);
    if (!plainUser.role) {
      return res.status(403).json({ message: 'Invalid role assigned to this account.' });
    }
    res.json(plainUser);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Server error' });
  }
};

export const googlePrepare = (_req, res) => res.set('Cache-Control', 'no-store').json(prepareGoogleLogin());

export const googleAuth = (req, res, next) => {
  const { challenge, client } = req.query;
  if (!isGoogleLoginValue(challenge)) return res.status(400).json({ message: 'Restart Google sign-in from the app.' });
  req.session.googleLogin = { challenge, mobile: client === 'mobile' };
  passport.authenticate('google', {
    scope: ['profile', 'email']
  })(req, res, next);
};

export const googleCallback = (req, res, next) => {
  const flow = req.session.googleLogin;
  const frontend = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
  const callback = flow?.mobile ? 'hostelapp://auth/callback' : `${frontend}/auth/callback`;
  const failure = flow?.mobile ? callback : `${frontend}/login`;
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  if (!flow) return res.redirect(`${failure}?error=access_denied`);
  passport.authenticate('google', {
    session: false
  }, async (err, user, _info, status) => {
    delete req.session.googleLogin;
    if (req.query?.error === 'access_denied' || status === 403) {
      return res.redirect(`${failure}?error=access_denied`);
    }
    if (err) return res.redirect(`${failure}?error=server_error`);
    if (!user) return res.redirect(`${failure}?error=not_registered`);
    if (!user.status) return res.redirect(`${failure}?error=account_inactive`);
    try {
      const code = await issueGoogleLoginCode(user, flow.challenge);
      return res.redirect(`${callback}${flow.mobile ? '?' : '#'}code=${code}`);
    } catch (error) {
      console.error('Google sign-in handoff failed:', error.name);
      return res.redirect(`${failure}?error=server_error`);
    }
  })(req, res, next);
};

export const googleExchange = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const invalid = () => res.status(401).json({ message: 'Google sign-in expired. Start sign-in again.' });
  try {
    const grant = await consumeGoogleLoginCode(req.body?.code, req.body?.verifier);
    if (!grant) return invalid();
    const user = await User.findByPk(grant.user_id);
    if (!user?.status || !matchesCredentialBinding(user, grant.credential)) return invalid();
    const role = await getResolvedRoleForUser(user);
    if (isMobileOnlyRole(role)) return res.status(403).json({ message: 'Sign in with your password in the NEC Hostel mobile app.' });
    if (user.must_change_password) return res.json({ success: true, activationToken: activationTokenFor(user) });
    if (role === 'parent' && user.verified_email) {
      await linkVerifiedParent(user.userId, user.verified_email)
        .catch(error => console.warn('IMS parent link unavailable:', error.name));
    }
    return await sendLogin(res, user, process.env.JWT_EXPIRES_IN || '30d');
  } catch (error) {
    console.error('Google sign-in exchange failed:', error.name);
    return res.status(500).json({ message: 'Unable to finish Google sign-in.' });
  }
};

export const changePassword = async (req, res) => {
  try {
    const { oldPassword, newPassword, confirmPassword } = req.body;
    const validationError = passwordError(newPassword, confirmPassword);
    if (validationError || typeof oldPassword !== 'string' || !oldPassword) {
      return res.status(400).json({ message: validationError || 'Current password is required.' });
    }
    if (oldPassword === newPassword) return res.status(400).json({ message: 'Choose a password different from your current password.' });
    const userId = req.user.userId;

    // Get the user with their current password
    const user = await User.findByPk(userId);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    // Verify the old password
    const isMatch = await bcrypt.compare(oldPassword, user.password);
    if (!isMatch) {
      return res.status(400).json({ message: 'Current password is incorrect' });
    }

    // Hash the new password
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);

    // Update the user's password
    const [updated] = await User.update({ password: hashedPassword, must_change_password: false }, {
      where: { userId, status: true, password: user.password }
    });
    if (!updated) return res.status(409).json({ message: 'Password changed during this request. Please try again.' });

    user.password = hashedPassword;
    res.json({ message: 'Password updated successfully', token: issueSessionToken(user, req.user.role, undefined, req.mobileSession) });
  } catch (error) {
    console.error('Change password error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};
