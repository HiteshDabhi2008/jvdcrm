const Case = require('../models/Case');
const { STATUS_OPTIONS, INITIAL_STATUS_OPTIONS, FINAL_STATUS_OPTIONS } = require('../models/Case');
const { getNextRegNo } = require('../models/Counter');
const { recordAudit } = require('../services/auditService');
const { sanitizeString, cleanInput } = require('../middleware/security');
const { parseContributionAmount, formatCurrencyINR } = require('../services/contributionService');

const ALLOWED_ANIMAL_TYPES = ['Domestic', 'Wild'];
const ALLOWED_SEX = ['Male', 'Female', 'Unknown'];
const ALLOWED_SORT_FIELDS = ['post_time', 'reg_no', 'caller_name', 'species', 'status', 'createdAt', 'last_edited_at'];
const SAFE_SPECIES_REGEX = /^[a-zA-Z0-9 ()\-./]{2,60}$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Converts 12-hour AM/PM dropdown values or an explicit 24-hour time string into HH:MM:SS.
 */
function resolveTime24h(explicitTime, hour12, minute, ampm, fallbackTime) {
    let cleanTime = cleanInput(explicitTime, 8);
    if (hour12 && minute && ampm) {
        let h = parseInt(hour12, 10);
        const m = parseInt(minute, 10);
        if (!isNaN(h) && h >= 1 && h <= 12 && !isNaN(m) && m >= 0 && m <= 59) {
            if (ampm === 'PM' && h !== 12) h += 12;
            if (ampm === 'AM' && h === 12) h = 0;
            cleanTime = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
        }
    }
    if (!cleanTime || !/^\d{2}:\d{2}(:\d{2})?$/.test(cleanTime)) {
        cleanTime = fallbackTime;
    }
    if (cleanTime.length === 5) cleanTime += ':00';
    return cleanTime;
}

// Create New Case
async function createCase(req, res, next) {
    try {
        const cleanCaller = cleanInput(req.body.caller_name, 100);
        const cleanContact = String(req.body.contact_no || '').replace(/[^0-9]/g, '');
        const cleanVillage = cleanInput(req.body.village, 100);
        const cleanCity = cleanInput(req.body.city, 100);
        const cleanDistrict = cleanInput(req.body.district, 100) || 'Banaskantha';
        const cleanState = cleanInput(req.body.state, 60) || 'Gujarat';
        const cleanAnimalType = cleanInput(req.body.animal_type, 20);
        const cleanSpecies = cleanInput(req.body.species, 60);
        const cleanSex = cleanInput(req.body.sex, 20) || 'Unknown';
        const cleanCause = cleanInput(req.body.cause, 250);
        const cleanDiscrimination = cleanInput(req.body.discrimination, 2000, true);
        const cleanTreatment = cleanInput(req.body.treatment, 2000, true);
        const cleanContribution = cleanInput(req.body.contribution, 150);

        if (!cleanCaller || !cleanContact || !cleanVillage || !cleanCity || !cleanAnimalType || !cleanSpecies || !cleanCause || !cleanTreatment) {
            req.flash('error', '⚠️ Please complete all required fields.');
            return res.redirect('/entry');
        }

        if (!ALLOWED_ANIMAL_TYPES.includes(cleanAnimalType)) {
            req.flash('error', '⚠️ Invalid animal classification selected.');
            return res.redirect('/entry');
        }

        if (!SAFE_SPECIES_REGEX.test(cleanSpecies)) {
            req.flash('error', '⚠️ Invalid species name. Use letters, numbers, spaces, or basic punctuation only.');
            return res.redirect('/entry');
        }

        if (cleanContact.length !== 10) {
            req.flash('error', '⚠️ Please provide a valid 10-digit mobile number.');
            return res.redirect('/entry');
        }

        // Construct admission date & time from user input (Card 1)
        const rawCaseDate = cleanInput(req.body.case_date, 10);
        let postTime = '';
        if (rawCaseDate && ISO_DATE_REGEX.test(rawCaseDate)) {
            const cleanTime = resolveTime24h(
                req.body.case_time,
                req.body.case_hour,
                req.body.case_minute,
                req.body.case_ampm,
                new Date().toTimeString().slice(0, 5)
            );
            postTime = `${rawCaseDate} ${cleanTime}`;
        } else {
            postTime = new Date().toISOString().replace('T', ' ').substring(0, 19);
        }

        const newRegNo = await getNextRegNo();
        const staffName = req.user ? (req.user.full_name || req.user.username) : 'Staff';

        const initialStatusCandidate = cleanInput(req.body.status, 30);
        const initialStatus = INITIAL_STATUS_OPTIONS.includes(initialStatusCandidate)
            ? initialStatusCandidate
            : 'Under Treatment';

        const newCase = new Case({
            reg_no: newRegNo,
            caller_name: cleanCaller,
            contact_no: cleanContact,
            village: cleanVillage,
            city: cleanCity,
            district: cleanDistrict,
            state: cleanState,
            animal_type: cleanAnimalType,
            species: cleanSpecies,
            sex: ALLOWED_SEX.includes(cleanSex) ? cleanSex : 'Unknown',
            cause: cleanCause,
            discrimination: cleanDiscrimination,
            treatment: cleanTreatment,
            contribution: cleanContribution,
            initial_status: initialStatus,
            status: initialStatus,
            post_time: postTime,
            created_by: staffName,
            last_edited_by: staffName,
            last_edited_at: postTime
        });

        await newCase.save();

        await recordAudit({
            req,
            action: 'CASE_CREATE',
            targetType: 'CASE',
            targetId: newRegNo,
            details: {
                animal_type: newCase.animal_type,
                species: newCase.species,
                status: newCase.status,
                initial_status: newCase.initial_status,
                caller: newCase.caller_name,
                admission_time: postTime
            }
        });

        req.flash('success', `✅ Case ${newRegNo} registered successfully!`);
        res.redirect(`/success/${encodeURIComponent(newRegNo)}`);
    } catch (err) {
        next(err);
    }
}

// Update Existing Case
async function updateCase(req, res, next) {
    try {
        const rawRegNo = cleanInput(req.body.reg_no, 40);
        if (!rawRegNo) {
            req.flash('error', '⚠️ Missing Registration Number for update.');
            return res.redirect('/entry');
        }

        const safePattern = new RegExp(`^${sanitizeString(rawRegNo)}$`, 'i');
        const existing = await Case.findOne({ reg_no: safePattern });
        if (!existing) {
            req.flash('error', '⚠️ Case record not found in database.');
            return res.redirect('/entry');
        }

        const staffName = req.user ? (req.user.full_name || req.user.username) : 'Staff';

        const cleanCaller = cleanInput(req.body.caller_name, 100);
        const cleanContact = String(req.body.contact_no || '').replace(/[^0-9]/g, '');
        const cleanVillage = cleanInput(req.body.village, 100);
        const cleanCity = cleanInput(req.body.city, 100);
        const cleanDistrict = cleanInput(req.body.district, 100);
        const cleanState = cleanInput(req.body.state, 60);
        const cleanAnimalType = cleanInput(req.body.animal_type, 20);
        const cleanSpecies = cleanInput(req.body.species, 60);
        const cleanSex = cleanInput(req.body.sex, 20);
        const cleanCause = cleanInput(req.body.cause, 250);
        const cleanTreatment = cleanInput(req.body.treatment, 2000, true);

        if (cleanCaller) existing.caller_name = cleanCaller;
        if (cleanContact) {
            if (cleanContact.length !== 10) {
                req.flash('error', '⚠️ Contact number must be 10 digits.');
                return res.redirect(`/entry?reg_no=${encodeURIComponent(existing.reg_no)}`);
            }
            existing.contact_no = cleanContact;
        }
        if (cleanVillage) existing.village = cleanVillage;
        if (cleanCity) existing.city = cleanCity;
        if (cleanDistrict) existing.district = cleanDistrict;
        if (cleanState) existing.state = cleanState;
        if (cleanAnimalType && ALLOWED_ANIMAL_TYPES.includes(cleanAnimalType)) existing.animal_type = cleanAnimalType;
        if (cleanSpecies && SAFE_SPECIES_REGEX.test(cleanSpecies)) existing.species = cleanSpecies;
        if (cleanSex && ALLOWED_SEX.includes(cleanSex)) existing.sex = cleanSex;
        if (cleanCause) existing.cause = cleanCause;
        if (req.body.discrimination !== undefined) existing.discrimination = cleanInput(req.body.discrimination, 2000, true);
        if (cleanTreatment) existing.treatment = cleanTreatment;
        if (req.body.contribution !== undefined) existing.contribution = cleanInput(req.body.contribution, 150);

        // Update case admission date & time if user modified it in Card 1
        const rawCaseDate = cleanInput(req.body.case_date, 10);
        if (rawCaseDate && ISO_DATE_REGEX.test(rawCaseDate)) {
            const cleanCTime = resolveTime24h(
                req.body.case_time,
                req.body.case_hour,
                req.body.case_minute,
                req.body.case_ampm,
                '00:00'
            );
            existing.post_time = `${rawCaseDate} ${cleanCTime}`;
        }

        // User input date and time for this update action (supports 12-hour AM/PM)
        const rawUpdateDate = cleanInput(req.body.update_date, 10);
        let userUpdateTimestamp = '';
        if (rawUpdateDate && ISO_DATE_REGEX.test(rawUpdateDate)) {
            const cleanUTime = resolveTime24h(
                req.body.update_time,
                req.body.update_hour,
                req.body.update_minute,
                req.body.update_ampm,
                new Date().toTimeString().slice(0, 5)
            );
            userUpdateTimestamp = `${rawUpdateDate} ${cleanUTime}`;
        } else {
            userUpdateTimestamp = new Date().toISOString().replace('T', ' ').substring(0, 19);
        }

        const oldStatus = existing.status;
        const cleanStatus = cleanInput(req.body.status, 30);
        if (cleanStatus && STATUS_OPTIONS.includes(cleanStatus)) {
            existing.status = cleanStatus;
            if (FINAL_STATUS_OPTIONS.includes(cleanStatus)) {
                existing.final_status_date = userUpdateTimestamp;
            }
        }

        existing.last_edited_by = staffName;
        existing.last_edited_at = userUpdateTimestamp;

        await existing.save();

        await recordAudit({
            req,
            action: oldStatus !== existing.status ? 'CASE_STATUS_CHANGE' : 'CASE_UPDATE',
            targetType: 'CASE',
            targetId: existing.reg_no,
            details: {
                oldStatus,
                newStatus: existing.status,
                treatment: existing.treatment,
                updated_at: userUpdateTimestamp
            }
        });

        req.flash('success', `✅ Case ${existing.reg_no} updated successfully!`);
        res.redirect(`/success/${encodeURIComponent(existing.reg_no)}`);
    } catch (err) {
        next(err);
    }
}

// Case Lookup (AJAX)
async function lookupCase(req, res) {
    try {
        const rawReg = cleanInput(req.query.reg_no, 40);
        if (!rawReg) return res.json({ found: false, message: 'Please enter a registration number' });

        const safePattern = new RegExp(`^${sanitizeString(rawReg)}$`, 'i');
        const c = await Case.findOne({ reg_no: safePattern }).lean();

        if (c) {
            res.json({ found: true, case: c });
        } else {
            res.json({ found: false, message: `No case found matching "${rawReg}"` });
        }
    } catch (err) {
        res.status(500).json({ found: false, error: 'Database search error' });
    }
}

// Full Query & Filter API with Server-Side Pagination
async function getCasesApi(req, res) {
    try {
        const q = cleanInput(req.query.q, 80);
        const contact_no = cleanInput(req.query.contact_no, 15);
        const animal_type = cleanInput(req.query.animal_type, 20);
        const species = cleanInput(req.query.species, 60);
        const status = cleanInput(req.query.status, 30);
        const from_date = cleanInput(req.query.from_date, 10);
        const to_date = cleanInput(req.query.to_date, 10);
        const archived = req.query.archived === 'true';
        const page = req.query.page || 1;
        const limit = req.query.limit || 25;
        const requestedSort = cleanInput(req.query.sort_by, 30);
        const sort_by = ALLOWED_SORT_FIELDS.includes(requestedSort) ? requestedSort : 'post_time';
        const order = req.query.order === 'asc' ? 'asc' : 'desc';

        const filter = {
            is_archived: archived
        };

        if (q) {
            const kw = sanitizeString(q);
            const kwRegex = new RegExp(kw, 'i');
            filter.$or = [
                { reg_no: kwRegex },
                { caller_name: kwRegex },
                { contact_no: kwRegex },
                { species: kwRegex },
                { cause: kwRegex }
            ];
        }

        if (contact_no) {
            const digitsOnly = contact_no.replace(/[^\d]/g, '');
            if (digitsOnly.length >= 1 && digitsOnly.length <= 10) {
                filter.contact_no = new RegExp(digitsOnly, 'i');
            }
        }
        if (animal_type && ALLOWED_ANIMAL_TYPES.includes(animal_type)) {
            filter.animal_type = animal_type;
        }
        if (species && SAFE_SPECIES_REGEX.test(species)) {
            filter.species = new RegExp(`^${sanitizeString(species)}$`, 'i');
        }
        if (status && STATUS_OPTIONS.includes(status)) {
            filter.status = (status === 'Run Away' || status === 'Runaway')
                ? { $in: ['Run Away', 'Runaway'] }
                : status;
        }

        if ((from_date && ISO_DATE_REGEX.test(from_date)) || (to_date && ISO_DATE_REGEX.test(to_date))) {
            filter.post_time = {};
            if (from_date && ISO_DATE_REGEX.test(from_date)) {
                filter.post_time.$gte = from_date;
            }
            if (to_date && ISO_DATE_REGEX.test(to_date)) {
                const nextDay = new Date(new Date(to_date).getTime() + 86400000).toISOString().slice(0, 10);
                filter.post_time.$lt = nextDay;
            }
        }

        const pageNum = Math.max(1, parseInt(page, 10) || 1);
        const limitNum = Math.min(200, Math.max(1, parseInt(limit, 10) || 25));
        const skip = (pageNum - 1) * limitNum;

        const sortOrder = order === 'asc' ? 1 : -1;
        const sortObj = {};
        sortObj[sort_by] = sortOrder;
        if (sort_by !== '_id') sortObj._id = -1;

        const [total, cases] = await Promise.all([
            Case.countDocuments(filter),
            Case.find(filter)
                .sort(sortObj)
                .skip(skip)
                .limit(limitNum)
                .lean()
        ]);

        const isHead = req.user && req.user.role === 'head';
        let totalContribution = 0;
        let contributionCount = 0;

        if (isHead) {
            const matchedDocs = await Case.find(filter).select('contribution').lean();
            matchedDocs.forEach(c => {
                const amt = parseContributionAmount(c.contribution);
                if (amt > 0) {
                    totalContribution += amt;
                    contributionCount++;
                }
            });
        }

        const responsePayload = {
            success: true,
            total,
            page: pageNum,
            limit: limitNum,
            totalPages: Math.ceil(total / limitNum) || 1,
            cases
        };

        if (isHead) {
            responsePayload.total_contribution = totalContribution;
            responsePayload.total_contribution_formatted = formatCurrencyINR(totalContribution);
            responsePayload.contribution_cases_count = contributionCount;
        }

        res.json(responsePayload);
    } catch (err) {
        res.status(500).json({ success: false, error: 'Failed to retrieve cases.' });
    }
}

// Single Case Details API
async function getCaseDetailsApi(req, res) {
    try {
        const rawReg = cleanInput(req.params.reg_no, 40);
        if (!rawReg) {
            return res.status(400).json({ success: false, error: 'Invalid registration number' });
        }
        const safePattern = new RegExp(`^${sanitizeString(rawReg)}$`, 'i');
        const c = await Case.findOne({ reg_no: safePattern }).lean();

        if (!c) {
            return res.status(404).json({ success: false, error: 'Case not found' });
        }

        res.json({ success: true, case: c });
    } catch (err) {
        res.status(500).json({ success: false, error: 'Failed to retrieve case details.' });
    }
}

// Archive / Restore Case API (HEAD only)
async function toggleArchiveApi(req, res) {
    try {
        const rawReg = cleanInput(req.params.reg_no, 40);
        if (!rawReg) {
            return res.status(400).json({ success: false, error: 'Invalid registration number' });
        }
        const safePattern = new RegExp(`^${sanitizeString(rawReg)}$`, 'i');
        const c = await Case.findOne({ reg_no: safePattern });

        if (!c) {
            return res.status(404).json({ success: false, error: 'Case not found' });
        }

        c.is_archived = !c.is_archived;
        c.last_edited_by = req.user.full_name || req.user.username;
        c.last_edited_at = new Date().toISOString().replace('T', ' ').substring(0, 19);
        await c.save();

        await recordAudit({
            req,
            action: c.is_archived ? 'CASE_ARCHIVE' : 'CASE_RESTORE',
            targetType: 'CASE',
            targetId: c.reg_no,
            details: { is_archived: c.is_archived }
        });

        res.json({
            success: true,
            is_archived: c.is_archived,
            message: `Case ${c.reg_no} has been ${c.is_archived ? 'archived' : 'restored'}.`
        });
    } catch (err) {
        res.status(500).json({ success: false, error: 'Failed to update archive state.' });
    }
}

module.exports = {
    createCase,
    updateCase,
    lookupCase,
    getCasesApi,
    getCaseDetailsApi,
    toggleArchiveApi
};
