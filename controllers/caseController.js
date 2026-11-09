const Case = require('../models/Case');
const { STATUS_OPTIONS, INITIAL_STATUS_OPTIONS, FINAL_STATUS_OPTIONS } = require('../models/Case');
const { getNextRegNo } = require('../models/Counter');
const { recordAudit } = require('../services/auditService');
const { sanitizeString } = require('../middleware/security');
const { parseContributionAmount, formatCurrencyINR } = require('../services/contributionService');

// Create New Case
async function createCase(req, res, next) {
    try {
        const {
            caller_name,
            contact_no,
            village,
            city,
            district,
            state,
            animal_type,
            species,
            sex,
            cause,
            discrimination,
            treatment,
            contribution,
            status,
            case_date,
            case_time,
            case_hour,
            case_minute,
            case_ampm
        } = req.body;

        // Validation
        if (!caller_name || !contact_no || !village || !city || !animal_type || !species || !cause || !treatment) {
            req.flash('error', '⚠️ Please complete all required fields.');
            return res.redirect('/entry');
        }

        const cleanContact = String(contact_no).replace(/[^0-9]/g, '');
        if (cleanContact.length !== 10) {
            req.flash('error', '⚠️ Please provide a valid 10-digit mobile number.');
            return res.redirect('/entry');
        }

        // Construct admission date & time from user input (Card 1)
        let postTime = '';
        if (case_date && case_date.trim()) {
            const cleanDate = case_date.trim();
            let cleanTime = (case_time || '').trim();
            // Fallback: parse from 12-hour AM/PM if case_time was not set
            if (!cleanTime && case_hour && case_minute && case_ampm) {
                let h = parseInt(case_hour, 10);
                if (case_ampm === 'PM' && h !== 12) h += 12;
                if (case_ampm === 'AM' && h === 12) h = 0;
                cleanTime = `${String(h).padStart(2, '0')}:${case_minute}`;
            }
            if (!cleanTime) cleanTime = new Date().toTimeString().slice(0, 5);
            if (cleanTime.length === 5) cleanTime += ':00';
            postTime = `${cleanDate} ${cleanTime}`;
        } else {
            postTime = new Date().toISOString().replace('T', ' ').substring(0, 19);
        }

        // Generate race-condition-free Reg No
        const newRegNo = await getNextRegNo();
        const staffName = req.user ? (req.user.full_name || req.user.username) : 'Staff';

        // At registration, assign declared initial status (Card 6: Under Treatment, Site Treatment, JVD Treatment)
        const initialStatusCandidate = (status || '').trim();
        const initialStatus = INITIAL_STATUS_OPTIONS.includes(initialStatusCandidate) 
            ? initialStatusCandidate 
            : 'Under Treatment';

        const newCase = new Case({
            reg_no: newRegNo,
            caller_name: caller_name.trim(),
            contact_no: cleanContact,
            village: village.trim(),
            city: city.trim(),
            district: (district || 'Banaskantha').trim(),
            state: (state || 'Gujarat').trim(),
            animal_type: animal_type.trim(),
            species: species.trim(),
            sex: sex || 'Unknown',
            cause: cause.trim(),
            discrimination: discrimination ? discrimination.trim() : '',
            treatment: treatment.trim(),
            contribution: contribution ? contribution.trim() : '',
            initial_status: initialStatus,
            status: initialStatus,
            post_time: postTime,
            created_by: staffName,
            last_edited_by: staffName,
            last_edited_at: postTime
        });

        await newCase.save();

        // Audit Log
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
        res.redirect(`/success/${newRegNo}`);
    } catch (err) {
        next(err);
    }
}

// Update Existing Case
async function updateCase(req, res, next) {
    try {
        const rawRegNo = (req.body.reg_no || '').trim();
        if (!rawRegNo) {
            req.flash('error', '⚠️ Missing Registration Number for update.');
            return res.redirect('/entry');
        }

        const safePattern = new RegExp(`^${rawRegNo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
        const existing = await Case.findOne({ reg_no: safePattern });
        if (!existing) {
            req.flash('error', `⚠️ Case "${rawRegNo}" not found in database.`);
            return res.redirect('/entry');
        }

        const staffName = req.user ? (req.user.full_name || req.user.username) : 'Staff';

        const {
            caller_name,
            contact_no,
            village,
            city,
            district,
            state,
            animal_type,
            species,
            sex,
            cause,
            discrimination,
            treatment,
            contribution,
            status,
            case_date,
            case_time,
            case_hour,
            case_minute,
            case_ampm,
            update_date,
            update_time
        } = req.body;

        if (caller_name) existing.caller_name = caller_name.trim();
        if (contact_no) existing.contact_no = String(contact_no).replace(/[^0-9]/g, '');
        if (village) existing.village = village.trim();
        if (city) existing.city = city.trim();
        if (district) existing.district = district.trim();
        if (state) existing.state = state.trim();
        if (animal_type) existing.animal_type = animal_type.trim();
        if (species) existing.species = species.trim();
        if (sex) existing.sex = sex.trim();
        if (cause) existing.cause = cause.trim();
        if (discrimination !== undefined) existing.discrimination = discrimination.trim();
        if (treatment) existing.treatment = treatment.trim();
        if (contribution !== undefined) existing.contribution = contribution.trim();
        
        // Update case admission date & time if user modified it in Card 1
        if (case_date && case_date.trim()) {
            const cleanCDate = case_date.trim();
            let cleanCTime = (case_time || '').trim();
            if (!cleanCTime && case_hour && case_minute && case_ampm) {
                let h = parseInt(case_hour, 10);
                if (case_ampm === 'PM' && h !== 12) h += 12;
                if (case_ampm === 'AM' && h === 12) h = 0;
                cleanCTime = `${String(h).padStart(2, '0')}:${case_minute}`;
            }
            if (!cleanCTime) cleanCTime = '00:00';
            if (cleanCTime.length === 5) cleanCTime += ':00';
            existing.post_time = `${cleanCDate} ${cleanCTime}`;
        }

        // User input date and time for this update action
        let userUpdateTimestamp = '';
        if (update_date && update_date.trim()) {
            const cleanUDate = update_date.trim();
            let cleanUTime = (update_time || '').trim();
            if (!cleanUTime) cleanUTime = new Date().toTimeString().slice(0, 5);
            if (cleanUTime.length === 5) cleanUTime += ':00';
            userUpdateTimestamp = `${cleanUDate} ${cleanUTime}`;
        } else {
            userUpdateTimestamp = new Date().toISOString().replace('T', ' ').substring(0, 19);
        }

        const oldStatus = existing.status;
        if (status && status.trim()) {
            const newStatus = status.trim();
            existing.status = newStatus;
            // Record final outcome date if status is one of the final / closed statuses
            if (FINAL_STATUS_OPTIONS.includes(newStatus)) {
                existing.final_status_date = userUpdateTimestamp;
            }
        }

        existing.last_edited_by = staffName;
        existing.last_edited_at = userUpdateTimestamp;

        await existing.save();

        // Audit Log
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
        res.redirect(`/success/${existing.reg_no}`);
    } catch (err) {
        next(err);
    }
}

// Case Lookup (AJAX)
async function lookupCase(req, res) {
    try {
        const rawReg = (req.query.reg_no || '').trim();
        if (!rawReg) return res.json({ found: false, message: 'Please enter a registration number' });

        const safePattern = new RegExp(`^${rawReg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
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
        const {
            q,
            contact_no,
            animal_type,
            species,
            status,
            from_date,
            to_date,
            page = 1,
            limit = 25,
            archived = 'false',
            sort_by = 'post_time',
            order = 'desc'
        } = req.query;

        const filter = {
            is_archived: archived === 'true'
        };

        // Universal keyword search (reg_no, caller_name, contact_no, species, cause)
        if (q && q.trim()) {
            const kw = sanitizeString(q.trim());
            const kwRegex = new RegExp(kw, 'i');
            filter.$or = [
                { reg_no: kwRegex },
                { caller_name: kwRegex },
                { contact_no: kwRegex },
                { species: kwRegex },
                { cause: kwRegex }
            ];
        }

        if (contact_no && contact_no.trim()) {
            filter.contact_no = new RegExp(sanitizeString(contact_no.trim()), 'i');
        }
        if (animal_type && animal_type.trim()) {
            filter.animal_type = animal_type.trim();
        }
        if (species && species.trim()) {
            filter.species = new RegExp(`^${sanitizeString(species.trim())}$`, 'i');
        }
        if (status && status.trim()) {
            filter.status = status.trim();
        }

        // Date range filtering
        if (from_date || to_date) {
            filter.post_time = {};
            if (from_date) {
                filter.post_time.$gte = from_date.trim();
            }
            if (to_date) {
                // Include entire to_date day
                const nextDay = new Date(new Date(to_date.trim()).getTime() + 86400000).toISOString().slice(0, 10);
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
        res.status(500).json({ success: false, error: 'Failed to retrieve cases: ' + err.message });
    }
}

// Single Case Details API
async function getCaseDetailsApi(req, res) {
    try {
        const rawReg = (req.params.reg_no || '').trim();
        const safePattern = new RegExp(`^${rawReg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
        const c = await Case.findOne({ reg_no: safePattern }).lean();

        if (!c) {
            return res.status(404).json({ success: false, error: 'Case not found' });
        }

        res.json({ success: true, case: c });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
}

// Quick Status Update API (with user input date & time)
async function updateStatusApi(req, res) {
    try {
        const rawReg = (req.params.reg_no || '').trim();
        const { status, update_date, update_time, update_datetime, notes } = req.body;

        const validStatuses = STATUS_OPTIONS;

        if (!status || !validStatuses.includes(status.trim())) {
            return res.status(400).json({ success: false, error: 'Invalid status provided' });
        }

        const safePattern = new RegExp(`^${rawReg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
        const staffName = req.user ? (req.user.full_name || req.user.username) : 'Staff';
        
        let updateTimestamp = '';
        if (update_datetime && update_datetime.trim()) {
            updateTimestamp = update_datetime.trim().replace('T', ' ');
            if (updateTimestamp.length === 16) updateTimestamp += ':00';
        } else if (update_date && update_date.trim()) {
            let t = (update_time || '').trim();
            if (!t) t = new Date().toTimeString().slice(0, 5);
            if (t.length === 5) t += ':00';
            updateTimestamp = `${update_date.trim()} ${t}`;
        } else {
            updateTimestamp = new Date().toISOString().replace('T', ' ').substring(0, 19);
        }

        const existingCase = await Case.findOne({ reg_no: safePattern });
        if (!existingCase) {
            return res.status(404).json({ success: false, error: 'Case not found' });
        }

        const cleanStatus = status.trim();
        const oldStatus = existingCase.status;
        existingCase.status = cleanStatus;
        existingCase.last_edited_by = staffName;
        existingCase.last_edited_at = updateTimestamp;

        if (FINAL_STATUS_OPTIONS.includes(cleanStatus)) {
            existingCase.final_status_date = updateTimestamp;
        }

        if (notes && notes.trim()) {
            const entry = `[${updateTimestamp} Status Update: ${cleanStatus}] ${notes.trim()}`;
            existingCase.discrimination = existingCase.discrimination 
                ? `${existingCase.discrimination}\n${entry}` 
                : entry;
        }

        await existingCase.save();

        // Record Audit
        await recordAudit({
            req,
            action: 'CASE_STATUS_CHANGE',
            targetType: 'CASE',
            targetId: existingCase.reg_no,
            details: { 
                oldStatus,
                newStatus: cleanStatus,
                updated_at: updateTimestamp,
                notes: notes ? notes.trim() : ''
            }
        });

        res.json({ success: true, case: existingCase });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
}

// Archive / Restore Case API (HEAD only)
async function toggleArchiveApi(req, res) {
    try {
        const rawReg = (req.params.reg_no || '').trim();
        const safePattern = new RegExp(`^${rawReg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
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
        res.status(500).json({ success: false, error: err.message });
    }
}

module.exports = {
    createCase,
    updateCase,
    lookupCase,
    getCasesApi,
    getCaseDetailsApi,
    updateStatusApi,
    toggleArchiveApi
};
