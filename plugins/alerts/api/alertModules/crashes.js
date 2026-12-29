/**
 * @typedef {import('../parts/common-lib.js').App} App
 */

const log = require('../../../../api/utils/log.js')('alert:crashes');
const moment = require('moment-timezone');
const common = require('../../../../api/utils/common.js');
const commonLib = require("../parts/common-lib.js");

const METRIC_TO_PROPERTY_MAP = {
    "non-fatal crashes/errors per session": "crnf",
    "fatal crashes/errors per session": "crf",
};

const TOTAL_CRASHES_METRIC = "# of crashes/errors";

module.exports.triggerByEvent = triggerByEvent;
/**
 * Checks if given payload is a crash data and triggers the alerts.
 * @param {object} payload querystring from the request
 */
async function triggerByEvent(payload) {
    const crashObject = payload?.crash;
    const app = payload?.app;

    if (!crashObject || typeof crashObject !== "object" || !app) {
        return;
    }

    //read batcher reads from db and cashes data for some time
    const alerts = await common.readBatcher.getMany("alerts", {
        selectedApps: app._id.toString(),
        alertDataType: "crashes",
        alertDataSubType: commonLib.TRIGGERED_BY_EVENT.crashes,
    });

    if (!alerts || !alerts.length) {
        return;
    }

    // trigger all alerts
    await Promise.all(alerts.map(alert => commonLib.trigger({
        alert,
        app,
        date: new Date,
        extra: crashObject
    }, log)));
}


module.exports.check = async function({ alert, app, done, scheduledTo: date }) {
    let { alertDataSubType, period, compareType, compareValue, filterValue } = alert;
    compareValue = Number(compareValue);

    const metricValue = await calculateMetricByDate(app, alertDataSubType, date, period, filterValue) || 0;
    log.d(alert._id, "value on", date, "is", metricValue);

    if (compareType === commonLib.COMPARE_TYPE_ENUM.MORE_THAN) {
        if (metricValue > compareValue) {
            log.d(alert._id, "triggered because", metricValue, "is more than", compareValue);
            await commonLib.trigger({ alert, app, metricValue, date }, log);
        }
    }
    else {
        const before = moment(date).subtract(1, commonLib.PERIOD_TO_DATE_COMPONENT_MAP[period]).toDate();
        const metricValueBefore = await calculateMetricByDate(app, alertDataSubType, before, period, filterValue);
        log.d(alert._id, "value on", before, "is", metricValueBefore);
        if (!metricValueBefore) {
            return done();
        }

        const change = (metricValue / metricValueBefore - 1) * 100;
        const shouldTrigger = compareType === commonLib.COMPARE_TYPE_ENUM.INCREASED_BY
            ? change >= compareValue
            : change <= -compareValue;

        if (shouldTrigger) {
            log.d(alert._id, "triggered because", compareType, String(change) + "%");
            await commonLib.trigger({ alert, app, date, metricValue, metricValueBefore }, log);
        }
    }

    done();
};

/**
 * Abstraction on top of getCrashDataByDate to calculate composite metrics.
 * Possible metricStrings:
 *   - non-fatal crashes/errors per session
 *   - fatal crashes/errors per session
 *   - # of crashes/errors
 * @param   {App}                       app          - app document
 * @param   {string}                    metricString - check above function description
 * @param   {Date}                      date         - date of the value you're looking for
 * @param   {string}                    period       - hourly|daily|monthly
 * @param   {string[]|undefined}        versions     - app versions as array of strings
 * @returns {Promise<number|undefined>}              - a promise resolves to metric value or undefined
 */
async function calculateMetricByDate(app, metricString, date, period, versions) {
    if (Object.keys(METRIC_TO_PROPERTY_MAP).includes(metricString)) {
        // same as Crashes / Sessions in the crashes section. There is no value without a session.
        const sessions = await getCrashDataByDate(app, "cr_s", date, period, versions);
        const crashes = await getCrashDataByDate(app, METRIC_TO_PROPERTY_MAP[metricString], date, period, versions) || 0;
        return sessions ? crashes / sessions : undefined;
    }
    // # of crashes/errors
    else if (metricString === TOTAL_CRASHES_METRIC) {
        const crf = await getCrashDataByDate(app, "crf", date, period, versions) || 0;
        const crnf = await getCrashDataByDate(app, "crnf", date, period, versions) || 0;
        return crf + crnf;
    }
}

/**
 * Returns the total crash metric on the given date. A month is the sum of its days, which is
 * right for crashes and sessions, not for the user metrics. Available metrics:
 *   cr_u    - simply users but tracked for crash plugin (can't use users from core
 *             aggregated data, because it needs more segmentation, like by app version, etc)
 *   cr_s    - simply sessions but tracked for crash plugin (can't use users from core
 *             aggregated data, because it needs more segmentation, like by app version, etc)
 *   crfses  - crash fatal free sessions (how many sessions had no fatal crash in selected period)
 *   crauf   - crash fatal free users (how many users experienced any fatal crash in selected period)
 *   crnfses - crash non fatal free sessions (how many sessions had no non fatal crash in selected period)
 *   craunf  - crash non fatal free users (how many users experienced any non fatal crash in selected period)
 *   cruf    - unique fatal crashes (on per crash group) per period
 *   crunf   - unique non fatal crashes (one per crash group) per period
 *   crf     - crash fatal (simply fatal crash count)
 *   crnf    - non fatal crashes (simply non fatal crash count)
 * @param   {App}                       app      - app document
 * @param   {string}                    metric   - cr_u, cr_s, crfses, crauf, crnfses, craunf, cruf, crunf, crf, crnf
 * @param   {Date}                      date     - date of the value you're looking for
 * @param   {string}                    period   - hourly|daily|monthly
 * @param   {string[]|undefined}        versions - app versions as array of strings
 * @returns {Promise<number|undefined>}          - a promise resolves to metric value or undefined
 */
async function getCrashDataByDate(app, metric, date, period, versions) {
    const dateComponents = commonLib.getDateComponents(date, app.timezone);
    // building ids with given args. example: if there are filters:
    //   any**3:12:2**65c1f875a12e98a328d5eb9e_2024:2
    // if there are no filters:
    //   65c1f875a12e98a328d5eb9e_2024:2
    // The year's document (2024:0) has only the unique user metrics, no crashes or sessions.
    let recordIds = [];
    if (Array.isArray(versions)) {
        recordIds = versions.map(version => "any**" + version + "**");
    }
    else {
        recordIds = [""];
    }
    recordIds = recordIds.map(id => id + app._id.toString() + "_" + dateComponents.years + ":" + dateComponents.months);

    const records = await common.db.collection("crashdata").find({ _id: { $in: recordIds } }).toArray();
    let number;
    for (let record of records) {
        let contexts;
        if (period === "monthly") {
            contexts = Object.values(record?.d || {});
        }
        else if (period === "daily") {
            contexts = [record?.d?.[dateComponents.days]];
        }
        else {
            contexts = [record?.d?.[dateComponents.days]?.[dateComponents.hours]];
        }

        for (const context of contexts) {
            const value = context?.[metric];
            if (typeof value === "number") {
                number = (number || 0) + value;
            }
        }
    }
    return number;
}
