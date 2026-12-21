const Case = require('../models/Case');
const { parseContributionAmount, formatCurrencyINR } = require('../services/contributionService');
const { sanitizeString, cleanInput } = require('../middleware/security');

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Returns comprehensive, real-time database metrics for the Dashboard
 * with dynamic filtering support (date range, species, animal classification).
 */
async function getDashboardStatsApi(req, res) {
    try {
        const from_date = cleanInput(req.query.from_date, 10);
        const to_date = cleanInput(req.query.to_date, 10);
        const animal_type = cleanInput(req.query.animal_type, 20);
        const species = cleanInput(req.query.species, 60);

        // Build active query filter
        const matchActive = { is_archived: false };

        if (animal_type && ['Domestic', 'Wild'].includes(animal_type)) {
            matchActive.animal_type = animal_type;
        }

        if (species) {
            matchActive.species = new RegExp(`^${sanitizeString(species)}$`, 'i');
        }

        if ((from_date && ISO_DATE_REGEX.test(from_date)) || (to_date && ISO_DATE_REGEX.test(to_date))) {
            matchActive.post_time = {};
            if (from_date && ISO_DATE_REGEX.test(from_date)) {
                matchActive.post_time.$gte = from_date;
            }
            if (to_date && ISO_DATE_REGEX.test(to_date)) {
                const nextDay = new Date(new Date(to_date).getTime() + 86400000).toISOString().slice(0, 10);
                matchActive.post_time.$lt = nextDay;
            }
        }

        const [
            statusAggregation,
            typeAggregation,
            totalActiveCases,
            totalArchivedCases,
            recentCases,
            availableSpecies
        ] = await Promise.all([
            // Status breakdown
            Case.aggregate([
                { $match: matchActive },
                { $group: { _id: '$status', count: { $sum: 1 } } }
            ]),
            // Animal classification breakdown (Domestic vs Wild)
            Case.aggregate([
                { $match: matchActive },
                { $group: { _id: '$animal_type', count: { $sum: 1 } } }
            ]),
            Case.countDocuments(matchActive),
            Case.countDocuments({ is_archived: true }),
            Case.find(matchActive)
                .sort({ post_time: -1, _id: -1 })
                .limit(10)
                .select('reg_no caller_name contact_no animal_type species status post_time')
                .lean(),
            Case.distinct('species', { is_archived: false })
        ]);

        // Map status counts
        const stats = {
            total: totalActiveCases,
            archived: totalArchivedCases,
            under_treatment: 0,
            site_treatment: 0,
            jvd_treatment: 0,
            released: 0,
            adopt: 0,
            death: 0,
            run_away: 0,
            domestic: 0,
            wild: 0
        };

        statusAggregation.forEach(item => {
            const st = (item._id || '').trim();
            if (st === 'Under Treatment') stats.under_treatment = item.count;
            else if (st === 'Site Treatment') stats.site_treatment = item.count;
            else if (st === 'JVD Treatment') stats.jvd_treatment = item.count;
            else if (st === 'Release') stats.released = item.count;
            else if (st === 'Adopt') stats.adopt = item.count;
            else if (st === 'Death') stats.death = item.count;
            else if (st === 'Run Away' || st === 'Runaway') stats.run_away = (stats.run_away || 0) + item.count;
        });

        // Combined overall active treatment (Under + Site + JVD)
        stats.total_in_treatment = stats.under_treatment + stats.site_treatment + stats.jvd_treatment;

        typeAggregation.forEach(item => {
            const t = (item._id || '').trim();
            if (t === 'Domestic') stats.domestic = item.count;
            else if (t === 'Wild') stats.wild = item.count;
        });

        const isHead = req.user && req.user.role === 'head';
        if (isHead) {
            const casesForContributions = await Case.find(matchActive).select('contribution').lean();
            let totalContribution = 0;
            let contributionCount = 0;
            casesForContributions.forEach(c => {
                const amt = parseContributionAmount(c.contribution);
                if (amt > 0) {
                    totalContribution += amt;
                    contributionCount++;
                }
            });
            stats.total_contribution = totalContribution;
            stats.total_contribution_formatted = formatCurrencyINR(totalContribution);
            stats.contribution_cases_count = contributionCount;
        }

        res.json({
            success: true,
            stats,
            recentCases,
            availableSpecies: (availableSpecies || []).filter(Boolean).sort(),
            filters: {
                from_date: from_date || '',
                to_date: to_date || '',
                animal_type: animal_type || '',
                species: species || ''
            }
        });
    } catch (err) {
        console.error('[Dashboard Stats Error]:', process.env.NODE_ENV === 'production' ? err.message : err);
        res.status(500).json({ success: false, error: 'Failed to calculate dashboard statistics.' });
    }
}

module.exports = {
    getDashboardStatsApi
};
