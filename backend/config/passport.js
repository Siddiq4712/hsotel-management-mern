import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Op } from 'sequelize';
import passport from 'passport';
import { Strategy as GoogleStrategy } from 'passport-google-oauth20';
import { Role, User } from '../models/index.js';
import { findImsStaffByEmail, findImsStudentByEmail, normalizeRoll } from '../services/imsStudentRecords.js';
import { provisionImsStudent } from '../services/imsAdmission.js';
import { normalizeEmail, validEmail } from '../services/passwordSecurity.js';

const institution = (process.env.IMS_GOOGLE_DOMAIN || 'nec.edu.in').trim().toLowerCase();

passport.use(
  new GoogleStrategy(
    {
      clientID: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      callbackURL: process.env.GOOGLE_CALLBACK_URL,
      state: true,
    },
    async (accessToken, refreshToken, profile, done) => {
      try {
        if (!profile.id) return done(null, false);
        const email = normalizeEmail(profile.emails?.[0]?.value);
        const hostedDomain = normalizeEmail(profile._json?.hd);
        const verified = profile._json?.email_verified === true || profile._json?.verified_email === true;
        const authenticatedEmail = validEmail(email) && verified && (hostedDomain || email.endsWith('@gmail.com'));
        let user = await User.findOne({ where: { google_id: profile.id } });
        if (user) {
          if (user.status && authenticatedEmail && normalizeEmail(user.userMail) === email && user.verified_email !== email) {
            await user.update({ verified_email: email });
          }
          return done(null, user);
        }
        if (!authenticatedEmail) {
          return done(null, false);
        }
        user = await User.findOne({ where: { userMail: email, status: true } });
        if (user?.google_id && user.google_id !== profile.id) return done(null, false);
        if ((!user || user.roll_number) && hostedDomain === institution && email.endsWith(`@${institution}`)) {
          const imsStudent = await findImsStudentByEmail(email);
          if (imsStudent && (!user || normalizeRoll(user.roll_number) !== normalizeRoll(imsStudent.roll_number))) {
            if (user) return done(null, false);
            user = await provisionImsStudent(imsStudent, { googleId: profile.id, verifiedEmail: email });
          } else if (!user) {
            const imsStaff = await findImsStaffByEmail(email).catch(() => null);
            if (imsStaff) {
              const tutorRole = await Role.findOne({ where: { roleName: { [Op.in]: ['Tutor', 'tutor'] } } });
              if (tutorRole) {
                user = await User.create({
                  userName: imsStaff.name || email.split('@')[0],
                  userMail: email,
                  password: await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10),
                  roleId: tutorRole.roleId,
                  resident_type: 'staff',
                  google_id: profile.id,
                  verified_email: email,
                  status: true,
                });
              }
            }
          }
        }
        if (!user) {
          return done(null, false);
        }
        if (!user.google_id) {
          const [linked] = await User.update({ google_id: profile.id, verified_email: email }, {
            where: { userId: user.userId, userMail: email, status: true, google_id: null }
          });
          if (linked) {
            user.verified_email = email;
          } else {
            user = await User.findOne({ where: { userId: user.userId, google_id: profile.id } });
            if (!user) return done(null, false);
          }
        }
        return done(null, user);
      } catch (error) {
        console.error('Google OAuth Error:', error.name);
        return done(error, null);
      }
    }
  )
);

passport.serializeUser((user, done) => {
  done(null, user.userId);
});

passport.deserializeUser(async (id, done) => {
  try {
    const user = await User.findByPk(id);
    done(null, user);
  } catch (error) {
    done(error, null);
  }
});

export default passport;
