const passport = require('passport');
const LocalStrategy = require('passport-local').Strategy;
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const bcrypt = require('bcrypt');
const mongoose = require('mongoose');
const User = require('../models/User');
const { recordAudit } = require('../services/auditService');
const { verifyFirebaseIdToken } = require('../services/firebaseAuthService');
const { cleanInput, isSafeAvatarUrl } = require('../middleware/security');

const ALLOWED_DOMAIN = (process.env.ALLOWED_DOMAIN || 'edufunfoundation.in').trim().replace(/^["']|["']$/g, '').toLowerCase();
const HEAD_ADMIN_EMAIL = (process.env.HEAD_ADMIN_EMAIL || 'info@edufunfoundation.in').trim().replace(/^["']|["']$/g, '').toLowerCase();

const PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/;

function getFirebaseClientConfig() {
    const apiKey = (process.env.FIREBASE_API_KEY || '').trim().replace(/^["']|["']$/g, '');
    const authDomain = (process.env.FIREBASE_AUTH_DOMAIN || '').trim().replace(/^["']|["']$/g, '');
    const projectId = (process.env.FIREBASE_PROJECT_ID || '').trim().replace(/^["']|["']$/g, '');
    const storageBucket = (process.env.FIREBASE_STORAGE_BUCKET || '').trim().replace(/^["']|["']$/g, '');
    const messagingSenderId = (process.env.FIREBASE_MESSAGING_SENDER_ID || '').trim().replace(/^["']|["']$/g, '');
    const appId = (process.env.FIREBASE_APP_ID || '').trim().replace(/^["']|["']$/g, '');

    if (!apiKey || !authDomain || !projectId || !appId) {
        return null;
    }

    return {
        apiKey,
        authDomain,
        projectId,
        ...(storageBucket ? { storageBucket } : {}),
        ...(messagingSenderId ? { messagingSenderId } : {}),
        appId
    };
}

/**
 * Shared user provisioning & session login helper for Google OAuth and Firebase Google Auth.
 */
async function findOrCreateGoogleStaffUser({ email, providerUid, displayName, rawAvatar, authMethod, auditReq }) {
    if (!email || !email.endsWith('@' + ALLOWED_DOMAIN)) {
        const err = new Error(`⛔ Access restricted. Only official @${ALLOWED_DOMAIN} email accounts are permitted.`);
        err.statusCode = 403;
        throw err;
    }

    let user = await User.findOne({ email });
    if (!user && providerUid) {
        user = await User.findOne({ googleId: providerUid });
    }

    if (user && user.status !== 'active') {
        const err = new Error('⛔ Your Google account has been suspended or blocked by an administrator.');
        err.statusCode = 403;
        throw err;
    }

    const userCount = await User.countDocuments({});
    const isHeadAdmin = (email === HEAD_ADMIN_EMAIL) || (email === 'info@edufunfoundation.in') || (userCount === 0);
    const assignedRole = isHeadAdmin ? 'head' : (user ? user.role : 'employee');
    const avatarUrl = isSafeAvatarUrl(rawAvatar) ? rawAvatar : '';
    const safeName = cleanInput(displayName || email.split('@')[0], 100);

    if (!user) {
        user = new User({
            full_name: safeName,
            username: (email.split('@')[0].replace(/[^a-z0-9_]/g, '_') + '_' + Math.floor(1000 + Math.random() * 9000)).toLowerCase(),
            email,
            role: assignedRole,
            status: 'active',
            googleId: providerUid,
            avatar: avatarUrl,
            last_login: new Date()
        });
        await user.save();

        await recordAudit({
            req: auditReq ? { user, ip: auditReq.ip, headers: auditReq.headers, socket: auditReq.socket } : { user, headers: {}, socket: {} },
            action: 'USER_REGISTRATION',
            targetType: 'USER',
            targetId: user.email,
            details: { role: assignedRole, method: authMethod }
        });
    } else {
        if (!user.googleId && providerUid) {
            user.googleId = providerUid;
        }
        if (isHeadAdmin && user.role !== 'head') {
            user.role = 'head';
        }
        if (safeName && !user.full_name) {
            user.full_name = safeName;
        }
        if (avatarUrl && (!user.avatar || !user.avatar.startsWith('data:image/'))) {
            user.avatar = avatarUrl;
        }
        user.last_login = new Date();
        await user.save();

        await recordAudit({
            req: auditReq ? { user, ip: auditReq.ip, headers: auditReq.headers, socket: auditReq.socket } : { user, headers: {}, socket: {} },
            action: 'LOGIN',
            targetType: 'USER',
            targetId: user.username,
            details: { method: authMethod }
        });
    }

    return user;
}

function isGoogleOAuthConfigured() {
    const cid = (process.env.GOOGLE_CLIENT_ID || '').trim();
    const csec = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
    if (!cid || !csec) return false;
    if (/your_|placeholder|changeme|example/i.test(cid) || /your_|placeholder|changeme|example/i.test(csec)) {
        return false;
    }
    return true;
}

// Initialize Passport Strategies
function initPassport() {
    passport.use(new LocalStrategy(async (username, password, done) => {
        try {
            if (mongoose.connection.readyState !== 1) {
                return done(null, false, { message: '⚠️ Database connection unavailable. Please try again later.' });
            }
            const cleanUsername = cleanInput(username, 60).toLowerCase();
            if (!cleanUsername || typeof password !== 'string') {
                return done(null, false, { message: '⛔ Invalid username or password.' });
            }

            const user = await User.findOne({ username: cleanUsername });
            if (!user) {
                return done(null, false, { message: '⛔ Invalid username or password.' });
            }

            if (user.status !== 'active') {
                return done(null, false, { message: '⛔ This account is suspended or awaiting administrator approval.' });
            }

            if (!user.password) {
                return done(null, false, { message: 'ℹ️ This account was registered with Google. Please use "Continue with Google".' });
            }

            const isMatch = await bcrypt.compare(password, user.password);
            if (!isMatch) {
                return done(null, false, { message: '⛔ Invalid username or password.' });
            }

            // Guarantee info@edufunfoundation.in is always Head Administrator
            if (user.email === 'info@edufunfoundation.in' && user.role !== 'head') {
                user.role = 'head';
            }

            user.last_login = new Date();
            await user.save();

            return done(null, user);
        } catch (err) {
            return done(err);
        }
    }));

    if (isGoogleOAuthConfigured()) {
        passport.use(new GoogleStrategy({
            clientID: process.env.GOOGLE_CLIENT_ID.trim(),
            clientSecret: process.env.GOOGLE_CLIENT_SECRET.trim(),
            callbackURL: '/auth/google/callback',
            proxy: true
        }, async (accessToken, refreshToken, profile, done) => {
            try {
                const email = (profile.emails && profile.emails[0] ? profile.emails[0].value : '').trim().toLowerCase();
                const rawAvatar = profile.photos && profile.photos[0] ? profile.photos[0].value : '';
                const user = await findOrCreateGoogleStaffUser({
                    email,
                    providerUid: profile.id,
                    displayName: profile.displayName,
                    rawAvatar,
                    authMethod: 'Google OAuth'
                });
                return done(null, user);
            } catch (err) {
                if (err.statusCode === 403) {
                    return done(null, false, { message: err.message });
                }
                return done(err);
            }
        }));
    }

    passport.serializeUser((user, done) => {
        done(null, user.id);
    });

    passport.deserializeUser(async (id, done) => {
        try {
            const user = await User.findById(id);
            done(null, user);
        } catch (err) {
            done(err);
        }
    });
}

// Manual Username/Password Registration Handler
async function registerUser(req, res, next) {
    try {
        if (mongoose.connection.readyState !== 1) {
            req.flash('error', '⚠️ Database connection unavailable. Please try again later.');
            return res.redirect('/register');
        }
        const { full_name, username, email, phone, password, confirm_password } = req.body;

        const cleanUsername = cleanInput(username, 40).toLowerCase();
        const cleanEmail = cleanInput(email, 120).toLowerCase();
        const cleanFullName = cleanInput(full_name, 100);
        const cleanPhone = cleanInput(phone, 20);

        if (!cleanFullName || !cleanUsername || typeof password !== 'string' || !password) {
            req.flash('error', '⛔ Full name, username, and password are required.');
            return res.redirect('/register');
        }

        if (!cleanEmail) {
            req.flash('error', '⛔ Staff email address is required.');
            return res.redirect('/register');
        }

        const requiredDomain = '@' + ALLOWED_DOMAIN;
        if (!cleanEmail.endsWith(requiredDomain)) {
            req.flash('error', `⛔ Registration restricted: You can only register with an official ${requiredDomain} email address.`);
            return res.redirect('/register');
        }

        if (cleanUsername.length < 3 || cleanUsername.length > 40) {
            req.flash('error', '⛔ Username must be between 3 and 40 characters long.');
            return res.redirect('/register');
        }

        if (!/^[a-z0-9_]+$/.test(cleanUsername)) {
            req.flash('error', '⛔ Username may only contain lowercase letters, numbers, and underscores.');
            return res.redirect('/register');
        }

        if (!PASSWORD_REGEX.test(password)) {
            req.flash('error', '⛔ Password must be at least 8 characters and include uppercase, lowercase, and a number.');
            return res.redirect('/register');
        }

        if (password !== confirm_password) {
            req.flash('error', '⛔ Passwords do not match.');
            return res.redirect('/register');
        }

        const existingUser = await User.findOne({ username: cleanUsername });
        if (existingUser) {
            req.flash('error', '⛔ That username is already taken. Please choose a different one.');
            return res.redirect('/register');
        }

        const existingEmail = await User.findOne({ email: cleanEmail });
        if (existingEmail) {
            req.flash('error', '⛔ An account with that email already exists.');
            return res.redirect('/register');
        }

        // info@edufunfoundation.in is the permanent Head of all staff
        const userCount = await User.countDocuments({});
        const isHeadAdmin = (cleanEmail === HEAD_ADMIN_EMAIL) || (cleanEmail === 'info@edufunfoundation.in') || (userCount === 0);
        const assignedRole = isHeadAdmin ? 'head' : 'employee';

        // Hash password with bcrypt (12 salt rounds)
        const hashedPassword = await bcrypt.hash(password, 12);

        const newUser = new User({
            full_name: cleanFullName,
            username: cleanUsername,
            email: cleanEmail || undefined,
            phone: cleanPhone || undefined,
            password: hashedPassword,
            role: assignedRole,
            status: 'active',
            last_login: new Date()
        });
        await newUser.save();

        await recordAudit({
            req,
            action: 'USER_REGISTRATION',
            targetType: 'USER',
            targetId: newUser.username,
            details: { role: assignedRole, email: cleanEmail }
        });

        // Auto-login after registration
        req.logIn(newUser, (loginErr) => {
            if (loginErr) return next(loginErr);
            req.flash('success', `✅ Registration successful! Welcome, ${newUser.full_name}. ${assignedRole === 'head' ? 'You have been assigned Head Administrator privileges.' : ''}`);
            res.redirect('/dashboard');
        });
    } catch (err) {
        if (err.code === 11000) {
            req.flash('error', '⛔ That username or email is already in use.');
            return res.redirect('/register');
        }
        next(err);
    }
}

// Update Profile (Mutable Properties Only — Never role/status)
async function updateProfile(req, res, next) {
    try {
        if (!req.isAuthenticated() || !req.user) {
            return res.status(401).json({ success: false, error: 'Not authenticated' });
        }

        const { full_name, email, phone, address, department, designation, avatar } = req.body;
        const user = await User.findById(req.user._id);
        if (!user) {
            return res.status(404).json({ success: false, error: 'User not found' });
        }

        if (full_name !== undefined) {
            const cleanName = cleanInput(full_name, 100);
            if (!cleanName) {
                return res.status(400).json({ success: false, error: 'Full name cannot be empty.' });
            }
            user.full_name = cleanName;
        }

        if (email !== undefined) {
            const cleanNewEmail = cleanInput(email, 120).toLowerCase();
            if (cleanNewEmail) {
                if (!cleanNewEmail.endsWith('@' + ALLOWED_DOMAIN)) {
                    return res.status(400).json({ success: false, error: `Only official @${ALLOWED_DOMAIN} email addresses are allowed.` });
                }
                const dupEmail = await User.findOne({ email: cleanNewEmail, _id: { $ne: user._id } });
                if (dupEmail) {
                    return res.status(400).json({ success: false, error: 'That email address is already linked to another account.' });
                }
                user.email = cleanNewEmail;
                if (cleanNewEmail === 'info@edufunfoundation.in' || cleanNewEmail === HEAD_ADMIN_EMAIL) {
                    user.role = 'head';
                }
            }
        }

        if (phone !== undefined) user.phone = cleanInput(phone, 20);
        if (address !== undefined) user.address = cleanInput(address, 250);
        if (department !== undefined) user.department = cleanInput(department, 80);
        if (designation !== undefined) user.designation = cleanInput(designation, 80);
        if (avatar !== undefined) {
            const cleanAvatar = String(avatar).trim();
            if (!isSafeAvatarUrl(cleanAvatar)) {
                return res.status(400).json({ success: false, error: 'Invalid profile image URL or format.' });
            }
            user.avatar = cleanAvatar;
        }

        await user.save();

        await recordAudit({
            req,
            action: 'PROFILE_UPDATE',
            targetType: 'USER',
            targetId: user.username,
            details: { updated_fields: ['full_name', 'email', 'phone', 'address', 'department', 'designation', 'avatar'].filter(k => req.body[k] !== undefined) }
        });

        res.json({
            success: true,
            message: 'Profile updated successfully.',
            user: {
                full_name: user.full_name,
                email: user.email,
                phone: user.phone,
                address: user.address,
                department: user.department,
                designation: user.designation,
                avatar: user.avatar
            }
        });
    } catch (err) {
        next(err);
    }
}

// Change Password
async function changePassword(req, res, next) {
    try {
        if (!req.isAuthenticated() || !req.user) {
            return res.status(401).json({ success: false, error: 'Not authenticated' });
        }

        const { current_password, new_password, confirm_new_password } = req.body;

        if (typeof new_password !== 'string' || !PASSWORD_REGEX.test(new_password)) {
            return res.status(400).json({
                success: false,
                error: 'New password must be at least 8 characters and include uppercase, lowercase, and a number.'
            });
        }

        if (new_password !== confirm_new_password) {
            return res.status(400).json({ success: false, error: 'New passwords do not match.' });
        }

        const user = await User.findById(req.user._id);
        if (!user) {
            return res.status(404).json({ success: false, error: 'User not found' });
        }

        if (user.password) {
            if (!current_password || typeof current_password !== 'string') {
                return res.status(400).json({ success: false, error: 'Current password is required.' });
            }
            const isMatch = await bcrypt.compare(current_password, user.password);
            if (!isMatch) {
                return res.status(400).json({ success: false, error: 'Current password is incorrect.' });
            }
        }

        user.password = await bcrypt.hash(new_password, 12);
        await user.save();

        await recordAudit({
            req,
            action: 'PASSWORD_CHANGE',
            targetType: 'USER',
            targetId: user.username,
            details: { method: 'self-service' }
        });

        res.json({ success: true, message: 'Password changed successfully.' });
    } catch (err) {
        next(err);
    }
}

// Current User API
function getCurrentUserApi(req, res) {
    if (!req.isAuthenticated() || !req.user) {
        return res.json({ authenticated: false });
    }
    res.json({
        authenticated: true,
        user: {
            id: req.user._id,
            full_name: req.user.full_name,
            username: req.user.username,
            email: req.user.email,
            phone: req.user.phone,
            address: req.user.address,
            department: req.user.department,
            designation: req.user.designation,
            role: req.user.role,
            status: req.user.status,
            avatar: req.user.avatar,
            last_login: req.user.last_login
        }
    });
}

// Logout Handler
async function logoutUser(req, res) {
    if (req.user) {
        await recordAudit({
            req,
            action: 'LOGOUT',
            targetType: 'USER',
            targetId: req.user.username,
            details: { full_name: req.user.full_name }
        });
    }

    req.logout(() => {
        if (req.session) {
            req.session.destroy(() => {
                res.clearCookie('jvd.sid');
                res.redirect('/login');
            });
        } else {
            res.clearCookie('jvd.sid');
            res.redirect('/login');
        }
    });
}

// Firebase Google Sign-In Verification & Session Login Handler
async function firebaseLoginUser(req, res, next) {
    try {
        if (mongoose.connection.readyState !== 1) {
            return res.status(503).json({
                success: false,
                error: '⚠️ Database connection unavailable. Please try again later.'
            });
        }

        const fbConfig = getFirebaseClientConfig();
        if (!fbConfig) {
            return res.status(503).json({
                success: false,
                error: 'ℹ️ Firebase authentication is not configured on this server.'
            });
        }

        const idToken = req.body && typeof req.body.idToken === 'string' ? req.body.idToken.trim() : '';
        if (!idToken) {
            return res.status(400).json({
                success: false,
                error: '⛔ Missing Firebase authentication token.'
            });
        }

        let verified;
        try {
            verified = await verifyFirebaseIdToken(idToken, fbConfig.projectId);
        } catch (verifyErr) {
            return res.status(401).json({
                success: false,
                error: `⛔ ${verifyErr.message || 'Invalid or expired Google sign-in token.'}`
            });
        }

        const user = await findOrCreateGoogleStaffUser({
            email: verified.email,
            providerUid: verified.uid,
            displayName: verified.name,
            rawAvatar: verified.picture,
            authMethod: 'Firebase Google Auth',
            auditReq: req
        });

        req.logIn(user, (loginErr) => {
            if (loginErr) return next(loginErr);
            req.flash('success', `✅ Signed in with Google as ${user.full_name}!`);
            if (req.session && typeof req.session.save === 'function') {
                return req.session.save((saveErr) => {
                    if (saveErr) return next(saveErr);
                    res.json({ success: true, redirect: '/dashboard' });
                });
            }
            res.json({ success: true, redirect: '/dashboard' });
        });
    } catch (err) {
        if (err && err.statusCode === 403) {
            return res.status(403).json({ success: false, error: err.message });
        }
        next(err);
    }
}

module.exports = {
    initPassport,
    isGoogleOAuthConfigured,
    getFirebaseClientConfig,
    firebaseLoginUser,
    registerUser,
    updateProfile,
    changePassword,
    getCurrentUserApi,
    logoutUser
};
