/**
 * The api:topEvents job saves the totals behind the events overview. These tests run it
 * the way the server does (job manager, forked executor) and read the result through
 * /o?method=top_events.
 *
 * Locked in:
 * - the job does not run inside the API master, which accepts every API connection;
 * - apps with different dates at the same moment each get totals for their own dates;
 * - split month documents are added up and internal events are left out;
 * - an app whose data cannot be read keeps its previous totals, the other apps are updated;
 * - the job record shows when the run finished, and its error only until the next good run.
 *
 * Fixtures: two apps 25 hours apart (so "yesterday" always differs) with daily event
 * totals written the way the API stores them, all removed afterwards.
 */

const crypto = require('crypto');
const moment = require('moment-timezone');
const should = require('should');
const supertest = require('supertest');

const testUtils = require('../testUtils');
const job = require('../../api/parts/jobs/job.js');
const TopEventsJob = require('../../api/jobs/topEvents.js');

const request = supertest(testUtils.url);

const JOB_NAME = 'api:topEvents';
const DAYS = 70;
const TIMEZONES = ['Pacific/Kiritimati', 'Pacific/Pago_Pago'];

describe('Top events job', () => {
    let API_KEY_ADMIN = '';
    const apps = [];
    const collections = [];

    /**
     * Value recorded for a day, different on every day
     * @param {object} day - moment of the day
     * @returns {number} value
     */
    const valueOf = (day) => day.date() + day.month() * 40 + 1;

    /**
     * Name of the collection that holds an event
     * @param {string} event - event key
     * @param {string} appId - app id
     * @returns {string} collection name
     */
    const eventCollection = (event, appId) => 'events' + crypto.createHash('sha1').update(event + appId).digest('hex');

    /**
     * Sum of the recorded values over a range of days
     * @param {number} at - timestamp the days are counted from
     * @param {string} timezone - app timezone
     * @param {number} from - first day, in days ago
     * @param {number} to - last day, in days ago
     * @returns {number} sum
     */
    function sumOf(at, timezone, from, to) {
        let sum = 0;
        for (let ago = from; ago >= to; ago--) {
            sum += valueOf(moment.tz(at, timezone).subtract(ago, 'days'));
        }
        return sum;
    }

    /**
     * Month documents with the same totals on every recorded day
     * @param {string} timezone - app timezone
     * @param {string} prefix - document id prefix
     * @param {string} suffix - document id suffix
     * @param {function} dayData - gets the value of a day, returns what to store for it
     * @returns {object[]} documents
     */
    function monthDocuments(timezone, prefix, suffix, dayData) {
        const documents = {};
        for (let ago = DAYS; ago >= 0; ago--) {
            const day = moment.tz(timezone).subtract(ago, 'days');
            const month = day.format('YYYY:M');
            documents[month] = documents[month] || { _id: prefix + month + suffix, m: month, d: {} };
            documents[month].d[day.date()] = dayData(valueOf(day));
        }
        return Object.values(documents);
    }

    /**
     * Saved totals as the events overview reads them
     * @param {string} appId - app id
     * @param {string} period - 30days or today
     * @returns {Promise<object>} response body
     */
    async function readTopEvents(appId, period) {
        const res = await request.get('/o').query({ api_key: API_KEY_ADMIN, app_id: appId, method: 'top_events', period, limit: 10 });
        res.status.should.equal(200, res.text);
        return res.body;
    }

    /**
     * Saved totals as stored, without the parts that differ between runs
     * @param {string} appId - app id
     * @returns {Promise<object[]>} documents, 30days first
     */
    async function storedTotals(appId) {
        return testUtils.db.collection('top_events').find({ app_id: testUtils.db.ObjectID(appId) }).sort({ period: 1 }).toArray();
    }

    /**
     * Make the scheduled job due now and wait until it has finished
     * @returns {Promise<object>} job document
     */
    async function runJob() {
        const since = Date.now();
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        while (Date.now() - since < 60000 * testUtils.testScalingFactor) {
            const finished = await testUtils.db.collection('jobs').findOne({ name: JOB_NAME, started: { $gte: since }, finished: { $gte: since } });
            if (finished) {
                return finished;
            }
            // Asked until it starts: a server that is still starting schedules the job anew.
            // Not after that: a running job is already stored as scheduled for its next run.
            await testUtils.db.collection('jobs').updateOne({ name: JOB_NAME, status: job.STATUS.SCHEDULED, started: { $not: { $gte: since } } }, { $set: { next: since - 1000 } });
            await wait(250);
        }
        throw new Error(JOB_NAME + ' did not finish in time');
    }

    before(async() => {
        API_KEY_ADMIN = testUtils.get('API_KEY_ADMIN');
        for (const timezone of TIMEZONES) {
            const res = await request.get('/i/apps/create').query({ api_key: API_KEY_ADMIN, args: JSON.stringify({ name: 'top_events_' + timezone + '_' + Date.now(), timezone }) });
            res.status.should.equal(200, res.text);
            apps.push({ _id: res.body._id, timezone });
        }
        for (const { _id, timezone } of apps) {
            await testUtils.db.collection('events').insertOne({ _id: testUtils.db.ObjectID(_id), list: ['plain', 'split.$event', '[CLY]_internal'] });
            const events = {
                'plain': monthDocuments(timezone, 'no-segment_', '', (value) => ({ c: value, s: value * 2, dur: value * 3, 5: { c: value } })),
                'split.$event': [
                    ...monthDocuments(timezone, 'no-segment_', '', (value) => ({ c: value })),
                    ...monthDocuments(timezone, 'no-segment_', '_a', (value) => ({ c: value * 9 }))
                ],
                '[CLY]_internal': monthDocuments(timezone, 'no-segment_', '', (value) => ({ c: value * 1000 }))
            };
            for (const event in events) {
                const collection = eventCollection(event, _id);
                collections.push(collection);
                await testUtils.db.collection(collection).insertMany(events[event]);
            }
            await testUtils.db.collection('users').insertMany(monthDocuments(timezone, _id + '_', '', (value) => ({ t: value * 4, n: 1, u: value })));
        }
    });

    after(async() => {
        for (const { _id } of apps) {
            await request.get('/i/apps/delete').query({ api_key: API_KEY_ADMIN, args: JSON.stringify({ app_id: _id }) });
            await testUtils.db.collection('users').deleteMany({ _id: { $regex: '^' + _id } });
        }
        for (const collection of collections) {
            await testUtils.db.collection(collection).drop().catch(() => {});
        }
    });

    it('runs in a forked process, not in the API master', () => {
        (TopEventsJob.prototype instanceof job.IPCJob).should.equal(true);
    });

    it('has nothing for a new app', async() => {
        for (const { _id } of apps) {
            (await readTopEvents(_id, '30days')).should.equal(false);
            (await readTopEvents(_id, 'today')).should.equal(false);
        }
    });

    it('saves each app the totals of its own dates', async() => {
        const finished = await runJob();
        should(finished.error).not.be.ok();

        for (const { _id, timezone } of apps) {
            // the saved "today" holds yesterday against the day before
            const total = (from, to) => sumOf(finished.started, timezone, from, to);
            const ranges = { '30days': [total(29, 0), total(59, 30)], 'today': [total(1, 1), total(2, 2)] };
            const stored = await storedTotals(_id);
            stored.map((doc) => doc.period).should.eql(['30days', 'today']);
            for (const doc of stored) {
                const [now, previous] = ranges[doc.period];
                Object.keys(doc.data).sort().should.eql(['plain', 'split&#46;$event']);
                const { count, sum, duration } = doc.data.plain.data;
                [count.total, count['prev-total'], sum.total, sum['prev-total'], duration.total, duration['prev-total']].should.eql([now, previous, now * 2, previous * 2, now * 3, previous * 3]);
                const split = doc.data['split&#46;$event'].data.count;
                [split.total, split['prev-total']].should.eql([now * 10, previous * 10]);
                [doc.totalCount, doc.prevTotalCount, doc.totalSum, doc.prevTotalSum, doc.totalDuration, doc.prevTotalDuration].should.eql([now * 11, previous * 11, now * 2, previous * 2, now * 3, previous * 3]);
                [doc.totalSessionCount, doc.prevSessionCount].should.eql([now * 4, previous * 4]);
            }
            const [now, previous] = ranges.today;
            [stored[1].totalUsersCount, stored[1].prevUsersCount].should.eql([now, previous]);

            const overview = await readTopEvents(_id, 'today');
            overview.totalCount.should.equal(now * 11);
            overview.data.map(({ name, count }) => [name, count]).should.eql([['split.$event', now * 10], ['plain', now]]);
        }
    }).timeout(100000);

    it('keeps the totals of an app it cannot read and updates the others', async() => {
        const [broken, healthy] = apps;
        const before = await storedTotals(broken._id);
        before.length.should.equal(2);
        // reading this view fails: an ObjectID cannot be converted to a number
        const collection = eventCollection('plain', broken._id);
        await testUtils.db.collection(collection).drop();
        await testUtils.db.createCollection(collection, { viewOn: 'apps', pipeline: [{ $project: { _id: { $toInt: '$_id' } } }] });
        await testUtils.db.collection(eventCollection('plain', healthy._id)).updateMany({}, { $rename: { d: 'removed' } });

        const finished = await runJob();
        finished.error.should.match(/^Top events failed for 1 of \d+ apps$/);

        (await storedTotals(broken._id)).should.eql(before);
        for (const doc of await storedTotals(healthy._id)) {
            doc.data.plain.data.count.total.should.equal(0);
            doc.totalCount.should.equal(doc.data['split&#46;$event'].data.count.total);
            doc.totalCount.should.be.above(0);
        }
    }).timeout(100000);

    it('recovers on the next run and no longer reports the error', async() => {
        const [broken] = apps;
        const collection = eventCollection('plain', broken._id);
        await testUtils.db.collection(collection).drop();
        await testUtils.db.collection(collection).insertMany(monthDocuments(broken.timezone, 'no-segment_', '', () => ({ c: 1 })));

        const finished = await runJob();
        should(finished.error).equal(null);
        finished.next.should.be.above(finished.finished);

        const [month, yesterday] = await storedTotals(broken._id);
        month.data.plain.data.count.total.should.equal(30);
        yesterday.data.plain.data.count.total.should.equal(1);
    }).timeout(100000);

    it('is cleared when the app is deleted', async() => {
        const { _id } = apps[1];
        const res = await request.get('/i/apps/delete').query({ api_key: API_KEY_ADMIN, args: JSON.stringify({ app_id: _id }) });
        res.status.should.equal(200, res.text);
        for (let i = 0; i < 40 && (await storedTotals(_id)).length; i++) {
            await new Promise((resolve) => setTimeout(resolve, 250));
        }
        (await storedTotals(_id)).should.eql([]);
    }).timeout(20000);
});
