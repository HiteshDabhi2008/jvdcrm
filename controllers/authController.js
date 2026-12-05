const passport = require('passport');
const LocalStrategy = require('passport-local').Strategy;
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const bcrypt = require('bcrypt');
const mongoose = require('mongoose');
const User = require('../models/User');
const { recordAudit } = require('../services/auditService');

const ALLOWED_DOMAIN = (process.env.ALLOWED_DOMAIN || 'edufunfoundation.in').toLowerCase();
const HEAD_ADMIN_EMAIL = (process.env.HEAD_ADMIN_EMAIL || 'info@edufunfoundation.in').toLowerCase();

// Initialize Passport Strategies
function initPassport() {
    passport.use(new LocalStrategy(async (username, password, done) => {
        try {
            if (mongoose.connection.readyState !== 1) {
                return done(null, false, { message: '⚠️ Database not connected: Please whitelist your IP address in MongoDB Atlas (Network Access → Allow Access from Anywhere).' });
            }
            const cleanUsername = (username || '').trim().toLowerCase();
            const user = await User.findOne({ username: cleanUsername });
            if (!user) {
                return done(null, false, { message: '⛔ Invalid username or password.' });
            }

            if (user.status === 'blocked') {
                return done(null, false, { message: '⛔ This account has been suspended or blocked by an administrator.' });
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

    if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
        passport.use(new GoogleStrategy({
            clientID: process.env.GOOGLE_CLIENT_ID,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET,
            callbackURL: '/auth/google/callback'
        }, async (accessToken, refreshToken, profile, done) => {
            try {
                const email = (profile.emails && profile.emails[0] ? profile.emails[0].value : '').toLowerCase();

                if (!email || !email.endsWith('@' + ALLOWED_DOMAIN)) {
                    return done(null, false, { message: `⛔ Access restricted. Only official @${ALLOWED_DOMAIN} email accounts are permitted.` });
                }

                let user = await User.findOne({ email });
                if (!user && profile.id) {
                    user = await User.findOne({ googleId: profile.id });
                }

                if (user && user.status === 'blocked') {
                    return done(null, false, { message: '⛔ Your Google account has been suspended or blocked by an administrator.' });
                }

                const userCount = await User.countDocuments({});
                const isHeadAdmin = (email === HEAD_ADMIN_EMAIL) || (email === 'info@edufunfoundation.in') || (userCount === 0);
                const assignedRole = isHeadAdmin ? 'head' : (user ? user.role : 'employee');
                const avatarUrl = profile.photos && profile.photos[0] ? profile.photos[0].value : '';

                if (!user) {
                    user = new User({
                        full_name: profile.displayName || email.split('@')[0],
                        username: (email.split('@')[0] + '_' + Math.floor(1000 + Math.random() * 9000)).toLowerCase(),
                        email: email,
                        role: assignedRole,
                        status: 'active',
                        googleId: profile.id,
                        avatar: avatarUrl,
                        last_login: new Date()
                    });
                    await user.save();

                    await recordAudit({
                        req: { user, headers: {}, socket: {} },
                        action: 'USER_REGISTRATION',
                        targetType: 'USER',
                        targetId: user.email,
                        details: { role: assignedRole, method: 'Google OAuth' }
                    });
                } else {
                    user.googleId = profile.id;
                    if (profile.displayName) user.full_name = profile.displayName;
                    if (avatarUrl) user.avatar = avatarUrl;
                    user.last_login = new Date();
                    await user.save();
                }

                return done(null, user);
            } catch (err) {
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
            req.flash('error', '⚠️ Database not connected: Please whitelist your current IP address in MongoDB Atlas (Network Access → Allow Access from Anywhere).');
            return res.redirect('/register');
        }
        const { full_name, username, email, phone, password, confirm_password } = req.body;

        // Validation
        const cleanUsername = (username || '').trim().toLowerCase();
        const cleanEmail = (email || '').trim().toLowerCase();
        const cleanFullName = (full_name || '').trim();
        const cleanPhone = (phone || '').trim();

        if (!cleanFullName || !cleanUsername || !password) {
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

        if (cleanUsername.length < 3) {
            req.flash('error', '⛔ Username must be at least 3 characters long.');
            return res.redirect('/register');
        }

        if (!/^[a-z0-9_]+$/.test(cleanUsername)) {
            req.flash('error', '⛔ Username may only contain lowercase letters, numbers, and underscores.');
            return res.redirect('/register');
        }

        if (password.length < 6) {
            req.flash('error', '⛔ Password must be at least 6 characters long.');
            return res.redirect('/register');
        }

        if (password !== confirm_password) {
            req.flash('error', '⛔ Passwords do not match.');
            return res.redirect('/register');
        }

        // Check for duplicate username
        const existingUser = await User.findOne({ username: cleanUsername });
        if (existingUser) {
            req.flash('error', '⛔ That username is already taken. Please choose a different one.');
            return res.redirect('/register');
        }

        // Check for duplicate email
        const existingEmail = await User.findOne({ email: cleanEmail });
        if (existingEmail) {
            req.flash('error', '⛔ An account with that email already exists.');
            return res.redirect('/register');
        }

        // info@edufunfoundation.in is the permanent Head of all staff
        const userCount = await User.countDocuments({});
        const isHeadAdmin = (cleanEmail === HEAD_ADMIN_EMAIL) || (cleanEmail === 'info@edufunfoundation.in') || (userCount === 0);
        const assignedRole = isHeadAdmin ? 'head' : 'employee';

        // Hash password
        const saltRounds = 12;
        const hashedPassword = await bcrypt.hash(password, saltRounds);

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

// Update Profile (Mutable Properties)
async function updateProfile(req, res, next) {
    try {
        if (!req.isAuthenticated() || !req.user) {
            return res.status(401).json({ error: 'Not authenticated' });
        }

        const { full_name, email, phone, address, department, designation, avatar } = req.body;
        const user = await User.findById(req.user._id);
        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }

        // Update mutable fields
        if (full_name && full_name.trim()) user.full_name = full_name.trim();
        if (email !== undefined) {
            const cleanNewEmail = email.trim().toLowerCase();
            if (cleanNewEmail) {
                if (!cleanNewEmail.endsWith('@' + ALLOWED_DOMAIN)) {
                    return res.status(400).json({ success: false, error: `Only official @${ALLOWED_DOMAIN} email addresses are allowed.` });
                }
                user.email = cleanNewEmail;
                if (cleanNewEmail === 'info@edufunfoundation.in' || cleanNewEmail === HEAD_ADMIN_EMAIL) {
                    user.role = 'head';
                }
            }
        }
        if (phone !== undefined) user.phone = phone.trim();
        if (address !== undefined) user.address = address.trim();
        if (department !== undefined) user.department = department.trim();
        if (designation !== undefined) user.designation = designation.trim();
        if (avatar !== undefined) user.avatar = avatar.trim();

        await user.save();

        await recordAudit({
            req,
            action: 'PROFILE_UPDATE',
            targetType: 'USER',
            targetId: user.username,
            details: { updated_fields: Object.keys(req.body).filter(k => req.body[k] !== undefined) }
        });

        res.json({ success: true, message: 'Profile updated successfully.', user: {
            full_name: user.full_name,
            email: user.email,
            phone: user.phone,
            address: user.address,
            department: user.department,
            designation: user.designation,
            avatar: user.avatar
        }});
    } catch (err) {
        next(err);
    }
}

// Change Password
async function changePassword(req, res, next) {
    try {
        if (!req.isAuthenticated() || !req.user) {
            return res.status(401).json({ error: 'Not authenticated' });
        }

        const { current_password, new_password, confirm_new_password } = req.body;

        if (!new_password || new_password.length < 6) {
            return res.status(400).json({ error: 'New password must be at least 6 characters.' });
        }

        if (new_password !== confirm_new_password) {
            return res.status(400).json({ error: 'New passwords do not match.' });
        }

        const user = await User.findById(req.user._id);
        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }

        // If user has an existing password, verify current password
        if (user.password) {
            if (!current_password) {
                return res.status(400).json({ error: 'Current password is required.' });
            }
            const isMatch = await bcrypt.compare(current_password, user.password);
            if (!isMatch) {
                return res.status(400).json({ error: 'Current password is incorrect.' });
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

    req.logout((err) => {
        req.flash('success', '👋 You have signed out successfully.');
        res.redirect('/dashboard');
    });
}

module.exports = {
    initPassport,
    registerUser,
    updateProfile,
    changePassword,
    getCurrentUserApi,
    logoutUser
};

