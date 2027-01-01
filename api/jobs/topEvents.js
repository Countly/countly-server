'use strict';
/*
 * api:topEvents runs as an IPCJob, in a forked executor process. Run inline, it kept the
 * master event loop busy for minutes, and the master also accepts every API connection.
 */
const job = require("../parts/jobs/job.js"),
    res = require("../parts/jobs/resource.js");
const crypto = require("crypto");
const fetch = require("../parts/data/fetch.js");
const countlyModel = require("../lib/countly.model.js");
const countlyCommon = require("../lib/countly.common.js");
const common = require('../utils/common.js');
const log = require('../utils/log.js')('job:topEvents');

const METRICS = ["c", "s", "dur"];

// Only the daily totals are needed: no hours, no segment values
const DAILY_TOTALS = {m: 1};
for (let day = 1; day <= 31; day++) {
    for (const metric of METRICS) {
        DAILY_TOTALS[`d.${day}.${metric}`] = 1;
    }
}

/** Minimal lifecycle resource, lets the executor exit once the job is done **/
class TopEventsResource extends res.Resource {
    /**
     * Open the resource
     * @returns {Promise} promise
     */
    open() {
        this.opened();
        return Promise.resolve();
    }

    /**
     * Close the resource
     * @returns {Promise} promise
     */
    close() {
        this.closed();
        return Promise.resolve();
    }

    /**
     * Keep the resource only while it is used
     * @returns {Promise} promise
     */
    checkActive() {
        return Promise.resolve(this.isBusy);
    }
}

/** Class for job of top events widget **/
class TopEventsJob extends job.IPCJob {
    /**
     * Resource type name
     * @returns {string} name
     */
    resourceName() {
        return 'api:topEvents';
    }

    /**
     * Create resource
     * @param {string} _id - resource id
     * @param {string} name - resource name
     * @returns {TopEventsResource} resource
     */
    createResource(_id, name) {
        return new TopEventsResource(_id, name);
    }

    /**
     * Release resource
     * @param {object} resource - resource to release
     * @returns {Promise} promise
     */
    releaseResource(resource) {
        return resource.close();
    }

    /**
     * One run at a time
     * @returns {number} concurrency
     */
    getConcurrency() {
        return 1;
    }

    /**
     * Name of the collection with the event's aggregated data
     * @param {string} event - event key
     * @param {string} appId - app id
     * @returns {string} collection name
     */
    eventCollection(event, appId) {
        return "events" + crypto.createHash("sha1").update(`${event}${appId}`).digest("hex");
    }

    /**
     * Read the daily totals of one event, adding up split documents
     * @param {string} collection - event collection
     * @param {string[]} ids - month document ids
     * @returns {Promise<object>} totals as {year: {month: {day: {c, s, dur}}}}
     */
    async getDailyTotals(collection, ids) {
        // A failed read must reject: treating it as "no data" would overwrite good totals with zeros
        const docs = await new Promise((resolve, reject) => common.db.collection(collection).find({_id: {$in: ids}}, DAILY_TOTALS).toArray((err, result) => err ? reject(err) : resolve(result || [])));
        const totals = {};
        for (const doc of docs) {
            if (!doc || !doc.m || !doc.d) {
                continue;
            }
            const [year, month] = doc.m.split(":");
            totals[year] = totals[year] || {};
            const days = totals[year][month] = totals[year][month] || {};
            for (let day = 1; day <= 31; day++) {
                const values = doc.d[day];
                if (values) {
                    days[day] = days[day] || {};
                    for (const metric of METRICS) {
                        if (values[metric]) {
                            days[day][metric] = (days[day][metric] || 0) + values[metric];
                        }
                    }
                }
            }
        }
        return totals;
    }

    /**
     * Get total sessions and users of the app
     * @param {object} app - app document
     * @param {string} period - period
     * @returns {Promise<object>} totals
     */
    getSessionCount(app, period) {
        const ob = {app_id: app._id, appTimezone: app.timezone, qstring: {period}};
        return new Promise((resolve, reject) => {
            // getTimeObj hides read errors and returns empty data, so reject on them here
            const db = {
                collection: (name) => ({
                    find: (query, projection) => ({
                        toArray: (callback) => common.db.collection(name).find(query, projection).toArray((err, docs) => err ? reject(err) : callback(null, docs))
                    })
                })
            };
            fetch.getTimeObj("users", ob, {db}, (doc) => {
                try {
                    const model = countlyModel.load("event");
                    model.setDb(doc || {});
                    const sessions = model.getNumber("t", true);
                    const users = model.getNumber("u", true);
                    resolve({
                        prevSessionCount: sessions["prev-total"],
                        totalSessionCount: sessions.total,
                        prevUsersCount: users["prev-total"],
                        totalUsersCount: users.total
                    });
                }
                catch (error) {
                    reject(error);
                }
            });
        });
    }

    /**
     * Calculate and save top events of one app
     * @param {object} app - app document
     */
    async processApp(app) {
        const events = await new Promise((resolve, reject) => common.db.collection("events").findOne({_id: app._id}, (err, result) => err ? reject(err) : resolve(result)));
        if (!events || !Array.isArray(events.list)) {
            return;
        }
        const ids = new Set();
        const periods = TopEventsJob.PERIODS.map((period) => {
            const periodObj = countlyCommon.getPeriodObj({appTimezone: app.timezone, qstring: {period}}, period);
            for (const month of periodObj.reqMonthDbDateIds) {
                ids.add("no-segment_" + month);
                common.base64.forEach((postfix) => ids.add("no-segment_" + month + "_" + postfix));
            }
            return {
                period,
                periodObj,
                data: {},
                totals: {totalCount: 0, prevTotalCount: 0, totalSum: 0, prevTotalSum: 0, totalDuration: 0, prevTotalDuration: 0}
            };
        });
        const monthIds = [...ids];

        for (const event of events.list) {
            if (event.includes('[CLY]')) {
                continue;
            }
            const daily = await this.getDailyTotals(this.eventCollection(event, app._id), monthIds);
            for (const {periodObj, data, totals} of periods) {
                const numbers = countlyCommon.getDashboardData(daily, METRICS, ["u"], {}, {}, periodObj);
                data[countlyCommon.encode(event)] = {data: {count: numbers.c, sum: numbers.s, duration: numbers.dur}};
                totals.totalCount += numbers.c.total;
                totals.prevTotalCount += numbers.c["prev-total"];
                totals.totalSum += numbers.s.total;
                totals.prevTotalSum += numbers.s["prev-total"];
                totals.totalDuration += numbers.dur.total;
                totals.prevTotalDuration += numbers.dur["prev-total"];
            }
        }

        for (const {period, data, totals} of periods) {
            const sessions = await this.getSessionCount(app, period);
            const key = {app_id: app._id, period: period === "yesterday" ? "today" : period};
            await new Promise((resolve, reject) => common.db.collection(TopEventsJob.COLLECTION_NAME).findOneAndReplace(
                key,
                {...key, ts: Math.round(Date.now() / 1000), data, ...totals, ...sessions},
                {upsert: true},
                (err, result) => err ? reject(err) : resolve(result)
            ));
        }
    }

    /**
     * Run the job. Apps go one by one: getSessionCount reads the period from shared module state
     */
    async run() {
        const apps = await new Promise((resolve, reject) => common.db.collection("apps").find({}, {_id: 1, timezone: 1}).toArray((err, result) => err ? reject(err) : resolve(result)));
        let failed = 0;
        for (const app of apps) {
            try {
                await this.processApp(app);
            }
            catch (error) {
                failed++;
                log.e("Top events failed for app %s, keeping its previous totals", app._id, error);
            }
        }
        if (failed) {
            throw new Error(`Top events failed for ${failed} of ${apps.length} apps`);
        }
    }
}

TopEventsJob.COLLECTION_NAME = "top_events";
TopEventsJob.PERIODS = ["30days", "yesterday"];

module.exports = TopEventsJob;
